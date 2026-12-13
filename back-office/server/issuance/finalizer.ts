import { randomBytes } from 'node:crypto';
import { secretDigest } from './protection.ts';
import type { FinalizerOptions, FinalizationInput, PreparedFinalization } from './types.ts';
import { ebsiSchemaIds } from '../schemas/ebsi-schemas.ts';
import { dayStart, defaultYears, issueDateOf, yearsLater } from './validity.ts';

const reserved = new Set(['id', 'licenceNumber', '_metadata', '_sd', '_sd_alg', '...']);
const schemaType = 'FullJsonSchemaValidator2021';
const epoch = (date: Date) => Math.floor(date.getTime() / 1000);
const iso = (timestamp: number) => new Date(timestamp * 1000).toISOString();

/**
 * Create a selective-disclosure credential signer with ledger references.
 *
 * @param options - Signing, ledger, protection, schema/accreditation adapters and optional test clock.
 * @returns An async finalizer accepting licence, claims, holder subject and optional
 * transaction client; it returns the signed credential with disclosures.
 * @throws Error if the governance ledger configuration is invalid.
 * @remarks Finalization rejects expired validity, invalid signatures or signing identifiers and
 * propagates trust, schema and signing errors. The separate background worker records
 * the licence on the ledger after collection commits.
 */
export function licenceFinalizer(options: FinalizerOptions) {
  const {
    signingKey,
    ledger,
    schemaAddress,
    ledgerStatusSchema,
    accreditationAddress,
    ensureAccredited = undefined,
    now = () => new Date(),
  } = options;

  const chainId = ledger.chainId;
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new Error('A configured licence registry is required.');
  }

  /**
   * Find what finalizing a licence needs from outside the caller's transaction: the
   * licence registry of its TI's TAO, and the confirmation of the TI's accreditation. Each
   * lookup takes a connection of its own; a caller holding one in a transaction finds these first,
   * since waiting for a second one there lets concurrent collections take every connection of the
   * pool and wait on each other.
   * @param licence - The licence to be finalized.
   * @returns The registry and what the accreditation was confirmed for.
   * @throws Error for a TI without a registry; trust errors when it is not accredited.
   */
  async function prepareLicence(
    licence: FinalizationInput['licence'],
  ): Promise<PreparedFinalization> {
    const issuer = licence.issuer_did;
    // The licence registry of the TI's TAO keeps the record.
    const contract = (await ledger.contractFor(issuer, licence.issuer_id)).toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(contract))
      throw new Error('The TI has no licence registry to record its licences in.');
    const schemaId = schemaAddress(licence.tsr_id);
    if (ensureAccredited) {
      await ensureAccredited(issuer, licence.credential_type, {
        attribute: licence.tir_attribute_id,
        schemaId,
      });
    }
    return {
      issuer,
      type: licence.credential_type,
      attribute: licence.tir_attribute_id,
      schemaId,
      contract,
    };
  }

  /**
   * Whether what was prepared is about this licence's issuance still.
   * @param prepared - What prepareLicence found.
   * @param licence - The licence as the transaction reads it.
   * @returns True when its TI, type, accreditation and schema are the ones prepared for.
   */
  const sameIssuance = (prepared: PreparedFinalization, licence: FinalizationInput['licence']) =>
    prepared.issuer === licence.issuer_did &&
    prepared.type === licence.credential_type &&
    prepared.attribute === licence.tir_attribute_id &&
    prepared.schemaId === schemaAddress(licence.tsr_id);

  /**
   * Sign a holder-bound credential for collection and subsequent ledger delivery.
   *
   * @param input - Licence row, normalized claims, holder DID and optional transaction
   * connection.
   * @returns The compact credential with selective disclosures, if present.
   * @throws Error for expired validity, invalid key or signature; trust, signing, encryption and
   * schema errors.
   * @remarks A retry generates fresh selective disclosures; the record key follows from the
   * credential's id.
   */
  async function finalizeLicence(input: FinalizationInput) {
    const { licence, claims, subject, client = undefined } = input;
    const issuer = licence.issuer_did;
    // Found before the caller's transaction when it could be, and still about this licence.
    const { contract, schemaId } =
      input.prepared && sameIssuance(input.prepared, licence)
        ? input.prepared
        : await prepareLicence(licence);
    const number = licence.licence_number;
    const id = licence.credential_id;
    const issuedAt = now();
    // Validity is in whole seconds, as the JWT's nbf and exp are. A licence is valid from its date
    // of issue: the schema makes `issueDate` the UTC date of validFrom and issuanceDate
    // (validity.ts). Anything else starts no earlier than its signing.
    const issueDate = issueDateOf(claims);
    const validFrom = licence.valid_from
      ? epoch(licence.valid_from)
      : issueDate
        ? dayStart(issueDate)
        : epoch(issuedAt);
    if (issueDate && iso(validFrom).slice(0, 10) !== issueDate)
      throw new Error("The licence's validity does not start on its date of issue.");
    if (!issueDate && licence.valid_from && +licence.valid_from < +issuedAt)
      throw new Error('"validFrom" can not be before "issuanceDate"');
    const start = iso(validFrom);
    const validUntil = licence.valid_until
      ? epoch(licence.valid_until)
      : yearsLater(issueDate ? validFrom : epoch(issuedAt), defaultYears);
    if (validUntil <= validFrom || validUntil <= epoch(now())) {
      throw new Error('Licence validity ended before finalization.');
    }

    const disclosures = Object.entries(claims)
      .filter(([key]) => !reserved.has(key))
      .map(([key, value]) =>
        Buffer.from(JSON.stringify([randomBytes(16).toString('base64url'), key, value])).toString(
          'base64url',
        ),
      );
    const subjectClaims = {
      id: subject,
      licenceNumber: number,
      ...(disclosures.length
        ? { _sd: disclosures.map((value) => secretDigest(value).toString('base64url')).sort() }
        : {}),
    };

    const vc = {
      '@context': ['https://www.w3.org/2018/credentials/v1'],
      id,
      issuer,
      type: ['VerifiableCredential', 'VerifiableAttestation', licence.credential_type],
      // EBSI's rules for a credential: `issued` is the signing instant (the JWT's iat), and
      // `issuanceDate` is the same as `validFrom` (the JWT's nbf). `issued` keeps the
      // milliseconds a verifier needs to find the issuer's key at that instant.
      issued: issuedAt.toISOString(),
      issuanceDate: start,
      validFrom: start,
      expirationDate: iso(validUntil),
      credentialSubject: subjectClaims,
      credentialSchema: [
        { type: schemaType, id: schemaId },
        { type: schemaType, id: ledgerStatusSchema },
        // Its termsOfUse is an IssuanceCertificate: EBSI's type extension for it.
        { type: schemaType, id: schemaAddress(ebsiSchemaIds.issuanceTerms) },
      ],
      termsOfUse: [
        {
          type: 'IssuanceCertificate',
          id: accreditationAddress(issuer, licence.tir_attribute_id),
        },
      ],
      // The licence registry keeps the record. Its key is computed from the issuer and
      // this credential's id by whoever checks it, so the credential does not carry it.
      credentialStatus: [
        {
          id: `eip155:${chainId}:${contract}`,
          type: 'PlrLedgerStatusEntry',
          chainId,
          contract,
        },
      ],
    };

    const { sign, kid } = await signingKey(issuer, licence.issuer_id, client);
    if (
      typeof kid !== 'string' ||
      !kid.startsWith(issuer + '#') ||
      kid.length === issuer.length + 1
    ) {
      throw new Error('The signing key does not identify a verification method of the issuer.');
    }
    // Issuance is the signing instant, not the earlier offer registration.
    // A key published after registration must be resolvable at issuance.
    if (!Number.isFinite(+issuedAt) || validUntil <= epoch(issuedAt))
      throw new Error('Licence validity ended before signing.');
    // Validate the exact timestamp and full subject that the signature covers,
    // before replacing private attributes with selective-disclosure digests.
    await options.validateCredential?.(
      {
        ...vc,
        credentialSubject: {
          ...Object.fromEntries(Object.entries(claims).filter(([key]) => !reserved.has(key))),
          id: subject,
          licenceNumber: number,
        },
      },
      vc.credentialSchema,
    );
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const header = encode({ alg: 'ES256', typ: 'JWT', kid });
    const payload = encode({
      iss: issuer,
      sub: subject,
      jti: id,
      iat: epoch(issuedAt),
      nbf: validFrom,
      exp: validUntil,
      vc,
      ...(disclosures.length ? { _sd_alg: 'sha-256' } : {}),
    });
    const signingInput = Buffer.from(`${header}.${payload}`, 'ascii');
    const signature = Buffer.from(await sign(signingInput));
    if (signature.length !== 64) throw new Error('The issuer returned an invalid ES256 signature.');
    const jwt = signingInput.toString('ascii') + '.' + signature.toString('base64url');

    // Collection commits before the background ledger worker
    // registers this tuple. A provider outage must not withhold a signed VC.
    return disclosures.length ? [jwt, ...disclosures, ''].join('~') : jwt;
  }
  return Object.assign(finalizeLicence, { prepare: prepareLicence });
}

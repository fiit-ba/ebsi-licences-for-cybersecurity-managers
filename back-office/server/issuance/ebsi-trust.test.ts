import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { ebsiIssuerTrust } from './ebsi-trust.ts';

test('issuance requires an in-force, signed EBSI chain for the exact schema version', async () => {
  const tir = 'https://example.test/tir/v5';
  const didRegistry = 'https://example.test/didr/v5/identifiers';
  const [ti, tao, root, anchor] = [
    'did:ebsi:zTi',
    'did:ebsi:zTao',
    'did:ebsi:zRoot',
    'did:ebsi:zAnchor',
  ];
  const schemaId = 'https://example.test/tsr/v3/schemas/ProfessionalLicenseV1';
  const types = ['VerifiableCredential', 'VerifiableAttestation', 'ProfessionalLicense'];
  const records = new Map();
  const signers = new Map();
  for (const did of [tao, root, anchor]) {
    const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true });
    const kid = did + '#assertion';
    signers.set(did, { privateKey, kid });
    records.set(didRegistry + '/' + did, {
      id: did,
      assertionMethod: [kid],
      verificationMethod: [
        {
          id: kid,
          type: 'JsonWebKey2020',
          controller: did,
          publicKeyJwk: await exportJWK(publicKey),
        },
      ],
    });
  }
  const trust = ebsiIssuerTrust({
    tirUrl: tir,
    didRegistryUrl: didRegistry,
    trustedRoots: [anchor],
    async fetchRegistry(url) {
      assert.ok(url.startsWith('https://example.test/'));
      return records.has(url)
        ? Response.json(records.get(url))
        : new Response(null, { status: 404 });
    },
  });
  const attribute = (did) => trust.accreditationAddress(did, 'accreditation');
  async function put(subject, signer, role, parent?: string, overrides = {}) {
    const { kid, privateKey } = signers.get(signer);
    const body = await new SignJWT({
      vc: {
        issuer: signer,
        type: ['VerifiableCredential', role],
        credentialSubject: { id: subject, accreditedFor: [{ schemaId, types }] },
        termsOfUse: parent ? [{ id: attribute(parent) }] : [],
        ...overrides,
      },
    })
      .setProtectedHeader({ alg: 'ES256', kid })
      .setIssuer(signer)
      .setSubject(subject)
      .sign(privateKey);
    records.set(attribute(subject), { did: subject, attribute: { body, issuerType: 'active' } });
  }
  await put(ti, tao, 'VerifiableAccreditationToAttest', tao);
  await put(tao, root, 'VerifiableAccreditationToAccredit', root);
  await put(root, anchor, 'VerifiableAuthorisationForTrustChain');
  const check = (id = schemaId) =>
    trust.ensureAccredited(ti, 'ProfessionalLicense', { attribute: 'accreditation', schemaId: id });
  await check();
  await assert.rejects(check(schemaId + '-different'), /does not cover/);

  const parent = records.get(attribute(tao));
  parent.attribute.issuerType = 'Revoked';
  await assert.rejects(check(), /missing or revoked/);
  parent.attribute.issuerType = 'active';

  const document = records.get(didRegistry + '/' + root);
  const methods = document.assertionMethod;
  document.assertionMethod = [];
  await assert.rejects(check(), /authorize this assertion key/);
  document.assertionMethod = methods;

  await put(ti, tao, 'VerifiableAccreditationToAttest', tao, {
    termsOfUse: { id: 'https://other.test/attribute' },
  });
  await assert.rejects(check(), /does not identify its parent/);
  await put(ti, tao, 'VerifiableAccreditationToAttest', tao, {
    expirationDate: '2020-01-01T00:00:00Z',
  });
  await assert.rejects(check(), /outside its validity/);
});

/**
 * A chain of accreditations signed with secp256k1 keys (ES256K), as EBSI's own accreditors sign,
 * on registries a test can make fail.
 * @returns The trust check, the registries' records and switches, and a way to sign anew.
 */
function es256kChain() {
  const tir = 'https://example.test/tir/v5';
  const didRegistry = 'https://example.test/didr/v5/identifiers';
  const [ti, tao, root] = ['did:ebsi:zTi', 'did:ebsi:zTao', 'did:ebsi:zRoot'];
  const schemaId = 'https://example.test/tsr/v3/schemas/ProfessionalLicenseV1';
  const types = ['VerifiableCredential', 'VerifiableAttestation', 'ProfessionalLicense'];
  const records = new Map<string, unknown>();
  const keys = new Map<string, ReturnType<typeof generateKeyPairSync>['privateKey']>();
  const state = { tirDown: false, didrDown: false };
  for (const did of [tao, root]) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
    keys.set(did, privateKey);
    records.set(didRegistry + '/' + did, {
      id: did,
      assertionMethod: [did + '#k1'],
      verificationMethod: [
        {
          id: did + '#k1',
          type: 'JsonWebKey2020',
          controller: did,
          publicKeyJwk: publicKey.export({ format: 'jwk' }),
        },
      ],
    });
  }
  const trust = ebsiIssuerTrust({
    tirUrl: tir,
    didRegistryUrl: didRegistry,
    trustedRoots: [root],
    async fetchRegistry(input) {
      const url = String(input).split('?')[0];
      if (state.tirDown && url.startsWith(tir)) throw new Error('offline');
      if (state.didrDown && url.startsWith(didRegistry)) return new Response(null, { status: 503 });
      return records.has(url)
        ? Response.json(records.get(url))
        : new Response(null, { status: 404 });
    },
  });
  const attribute = (did: string) => trust.accreditationAddress(did, 'accreditation');
  /**
   * Store an accreditation signed with the signer's secp256k1 key.
   * @param subject - The accredited DID.
   * @param signer - The accreditor.
   * @param role - The accreditation's type.
   * @param parent - The accreditor's own accreditation, if it has one.
   * @param tamper - Whether to break the signature.
   * @returns Nothing; the TIR holds it.
   */
  function put(subject: string, signer: string, role: string, parent?: string, tamper = false) {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const input = `${encode({ alg: 'ES256K', kid: signer + '#k1' })}.${encode({
      iss: signer,
      sub: subject,
      vc: {
        issuer: signer,
        type: ['VerifiableCredential', role],
        credentialSubject: { id: subject, accreditedFor: [{ schemaId, types }] },
        termsOfUse: parent ? [{ id: attribute(parent) }] : [],
      },
    })}`;
    const signature = sign('sha256', Buffer.from(input), {
      key: keys.get(signer)!,
      dsaEncoding: 'ieee-p1363',
    });
    if (tamper) signature[0] ^= 1;
    records.set(attribute(subject), {
      did: subject,
      attribute: { body: `${input}.${signature.toString('base64url')}`, issuerType: 'active' },
    });
  }
  put(ti, tao, 'VerifiableAccreditationToAttest', tao);
  put(tao, root, 'VerifiableAuthorisationForTrustChain');
  return { trust, state, put, ti, tao, root, tir, schemaId, attribute };
}

test('an ES256K chain is trusted, and a credential names its accreditation on the TIR', async () => {
  const chain = es256kChain();
  await chain.trust.ensureAccredited(chain.ti, 'ProfessionalLicense', {
    attribute: 'accreditation',
    schemaId: chain.schemaId,
  });
  await chain.trust.checkAccreditation(chain.ti, 'ProfessionalLicense', {
    reference: chain.attribute(chain.ti),
    schemaId: chain.schemaId,
  });
  await assert.rejects(
    chain.trust.checkAccreditation(chain.ti, 'ProfessionalLicense', {
      reference: chain.attribute(chain.tao),
      schemaId: chain.schemaId,
    }),
    /references a different issuer or TIR/,
  );
  // A tampered signature breaks the chain.
  chain.put(chain.ti, chain.tao, 'VerifiableAccreditationToAttest', chain.tao, true);
  await assert.rejects(
    chain.trust.ensureAccredited(chain.ti, 'ProfessionalLicense', {
      attribute: 'accreditation',
      schemaId: chain.schemaId,
    }),
    /signature or validity is invalid/,
  );
});

test('registries that cannot be read leave the accreditation unconfirmed, not refused', async () => {
  const chain = es256kChain();
  const check = () =>
    chain.trust.ensureAccredited(chain.ti, 'ProfessionalLicense', {
      attribute: 'accreditation',
      schemaId: chain.schemaId,
    });
  chain.state.tirDown = true;
  await assert.rejects(check(), (error: Error & { status?: number; body?: { reason: string } }) => {
    assert.equal(error.status, 503);
    assert.equal(error.body?.reason, 'AccreditationUnavailable');
    assert.match(error.message, /could not confirm accreditation/);
    return true;
  });
  chain.state.tirDown = false;
  chain.state.didrDown = true;
  await assert.rejects(check(), /could not confirm the issuer key/);
  assert.throws(
    () =>
      ebsiIssuerTrust({
        tirUrl: 'ftp://example.test/tir',
        didRegistryUrl: 'https://example.test/didr',
        trustedRoots: [chain.root],
      }),
    /Expected a configured HTTP\(S\) registry URL/,
  );
});

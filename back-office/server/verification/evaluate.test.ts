// The credential evaluator, condition by condition, against a registry and a ledger that answer
// what each case needs: every way a licence stops short of VALID, and the one fresh recheck.
// verification.test.ts runs the same evaluator end to end on the development EBSI service.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { credentialEvaluator } from './evaluate.ts';
import { VerificationRegistryError } from './registry.ts';
import { VerificationStop } from './outcomes.ts';
import { UntrustedRegistry } from './registry-trust.ts';
import { credentialHash, licenceStatusKey } from '../issuance/protection.ts';

const TSR = 'https://tsr.example/v1/schemas';
const ISSUER = 'did:ebsi:zTi';
const TAO = 'did:ebsi:zTao';
const HOLDER = 'did:key:zHolder';
const CONTRACT = '0x' + 'cc'.repeat(20);
const NOW = new Date('2026-12-01T12:00:00Z');
const seconds = (iso: string) => Date.parse(iso) / 1000;

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (payload: object, header: object = { alg: 'ES256', kid: ISSUER + '#k' }) =>
  `${encode(header)}.${encode(payload)}.c2ln`;

/** A licence's VC, as its issuer signed it. */
const licence = (overrides: Record<string, unknown> = {}) => ({
  id: 'urn:uuid:1',
  type: ['VerifiableCredential', 'VerifiableAttestation', 'CybersecurityManagerLicence'],
  issuer: ISSUER,
  issued: '2026-01-01T00:00:00Z',
  validFrom: '2026-01-01T00:00:00Z',
  validUntil: '2027-01-01T00:00:00Z',
  credentialSubject: { id: HOLDER, holderName: 'Ján Novák' },
  credentialSchema: { id: `${TSR}/zLicence`, type: 'FullJsonSchemaValidator2021' },
  credentialStatus: {
    id: `eip155:1337:${CONTRACT}`,
    type: 'PlrLedgerStatusEntry',
    chainId: 1337,
    contract: CONTRACT,
  },
  ...overrides,
});

type World = {
  vc: Record<string, any>;
  token: string;
  signed: (token: string, fresh: boolean) => Promise<any>;
  trust: (...args: any[]) => Promise<void>;
  schema: (url: string, fresh: boolean) => Promise<any>;
  ledgerTrust: (contract: string, tao: string) => Promise<void>;
  status: (contract: string, key: string) => Promise<any>;
  calls: { signed: boolean[]; status: string[] };
};

/** A registry and ledger that find the licence valid; each case changes what it needs. */
const world = (vcOverrides: Record<string, unknown> = {}): World => {
  const vc = licence(vcOverrides);
  const token = jwt({ vc, iat: seconds('2026-01-01T00:00:00Z') });
  const calls = { signed: [] as boolean[], status: [] as string[] };
  const w: World = {
    vc,
    token,
    calls,
    signed: async (_token, fresh) => {
      calls.signed.push(fresh);
      return { issuer: ISSUER, payload: { vc } };
    },
    trust: async (_issuer, _terms, _schema, _types, _now, chain: any[]) => {
      chain.push({ did: ISSUER, role: 'TI', accredited_by: TAO });
    },
    schema: async () => ({ type: 'object', required: ['credentialSubject'] }),
    ledgerTrust: async () => undefined,
    status: async (_contract, key) => {
      calls.status.push(key);
      return {
        standing: 1n,
        issuerDid: ISSUER,
        credentialHash: '0x' + credentialHash(token).toString('hex'),
        validFrom: BigInt(seconds(vc.validFrom as string)),
        validUntil: BigInt(seconds(vc.validUntil as string)),
        registeredAt: 1767225600n,
        changedAt: 0n,
        accreditation: 'accredited',
        valid: true,
      };
    },
  };
  return w;
};

const evaluate = (
  w: World,
  constraints: Record<string, unknown> = {},
  { ledger = true, certificationBody }: { ledger?: boolean; certificationBody?: any } = {},
) =>
  credentialEvaluator({
    registry: {
      signed: (token: string, fresh: boolean) => w.signed(token, fresh),
      trust: (...args: any[]) => w.trust(...args),
      schema: (url: string, fresh = false) => w.schema(url, fresh),
      tsr: TSR,
    } as any,
    ledger: ledger
      ? {
          chainId: 1337,
          trust: (contract, tao) => w.ledgerTrust(contract, tao),
          status: (contract, key) => w.status(contract, key),
        }
      : undefined,
    certificationBody,
  })(w.token, { now: NOW, ...constraints });

test('a valid licence is VALID, with its evidence', async () => {
  const w = world();
  const outcome = await evaluate(w);
  assert.equal(outcome.state, 'VALID');
  assert.equal(outcome.scope, 'credential');
  assert.match(outcome.reason, /Nothing here establishes who presents it/);
  assert.equal(outcome.issuer, ISSUER);
  assert.equal(outcome.key_id, ISSUER + '#k');
  assert.equal(outcome.resolved_at, '2026-01-01T00:00:00Z');
  assert.deepEqual(outcome.attributes, { holderName: 'Ján Novák' });
  assert.deepEqual(outcome.schemas, [`${TSR}/zLicence`]);
  assert.deepEqual(outcome.ledger, {
    contract: CONTRACT,
    standing: 'valid',
    registered_at: '2026-01-01T00:00:00Z',
    changed_at: null,
    issuer_accreditation: 'accredited',
  });
  // The record is read under the key computed from the issuer and the licence's id.
  assert.deepEqual(w.calls.status, ['0x' + licenceStatusKey(ISSUER, 'urn:uuid:1').toString('hex')]);
  assert.ok(Object.values(outcome.checks).every((check) => check !== false));
});

test('a presentation that did not verify stops at once', async () => {
  const outcome = await evaluate(world(), { presentationVerified: false });
  assert.equal(outcome.state, 'INDETERMINATE');
  assert.equal(outcome.scope, 'presentation');
  assert.equal(outcome.checks.presentation_valid, false);
});

test('a licence bound to its presenter is checked as theirs', async () => {
  const outcome = await evaluate(world(), { holder: HOLDER, presentationVerified: true });
  assert.equal(outcome.state, 'VALID');
  assert.equal(outcome.checks.holder_bound, true);
  assert.equal(outcome.reason, '');
  const other = await evaluate(world(), { holder: 'did:key:zOther', presentationVerified: true });
  assert.equal(other.state, 'INDETERMINATE');
  assert.equal(other.checks.holder_bound, false);
});

test('what is not a compact JWS, or carries a key-binding JWT, has no valid signature', async () => {
  for (const token of [42, 'x'.repeat(256 * 1024 + 1)]) {
    const w = world();
    w.token = token as any;
    const outcome = await evaluate(w);
    assert.equal(outcome.state, 'INVALID_SIGNATURE');
    assert.equal(outcome.checks.signature_valid, false);
  }
  const w = world();
  w.token = `${w.token}~disclosure~kb.jwt.here`;
  const outcome = await evaluate(w);
  assert.equal(outcome.state, 'INVALID_SIGNATURE');
  assert.equal(outcome.checks.disclosures_valid, false);
});

test('a licence outside its dates is not yet valid, or expired', async () => {
  const early = await evaluate(world({ validFrom: '2027-01-01T00:00:00Z', issued: undefined }));
  assert.equal(early.state, 'NOT_YET_VALID');
  assert.equal(early.checks.time_valid, false);
  const late = await evaluate(world({ validUntil: '2026-06-01T00:00:00Z' }));
  assert.equal(late.state, 'EXPIRED');
});

test('the time a licence was signed is read from what it states, or the JWT', async () => {
  const w = world({ issued: undefined, issuanceDate: undefined, validFrom: undefined });
  w.token = jwt({ vc: w.vc, iat: seconds('2026-02-01T00:00:00Z') }, { alg: 'ES256' });
  const outcome = await evaluate(w);
  assert.equal(outcome.resolved_at, '2026-02-01T00:00:00Z');
  assert.equal(outcome.key_id, null);
  const none = world({ issued: undefined, validFrom: undefined, type: 'NotAList' });
  none.token = jwt({ vc: none.vc });
  const unknown = await evaluate(none);
  assert.equal(unknown.resolved_at, null);
  assert.deepEqual(unknown.types, []);
});

test('a trust chain that cannot be read leaves the issuer undetermined', async () => {
  const w = world();
  w.trust = async () => {
    throw new VerificationRegistryError('The TIR is down', false);
  };
  const outcome = await evaluate(w);
  assert.equal(outcome.state, 'INDETERMINATE');
  assert.equal(outcome.checks.issuer_accredited, false);
  const distrusted = world();
  distrusted.trust = async () => {
    throw new VerificationStop('UNTRUSTED_ISSUER', 'No accreditation', 'issuer_accredited');
  };
  assert.equal((await evaluate(distrusted)).state, 'UNTRUSTED_ISSUER');
});

test('anything unexpected leaves the verification incomplete', async () => {
  const w = world();
  w.signed = async () => {
    throw new TypeError('boom');
  };
  const outcome = await evaluate(w);
  assert.equal(outcome.state, 'INDETERMINATE');
  assert.equal(outcome.reason, 'Verification could not be completed');
});

test('the certification body must have been accredited when it issued, and not revoked since', async () => {
  const revoked = await evaluate(
    world(),
    {},
    {
      certificationBody: async () => ({ revoked_at: '2026-06-01', revoked_organization: 'STU' }),
    },
  );
  assert.equal(revoked.state, 'REVOKED');
  assert.match(revoked.reason, /STU was revoked on 2026-06-01/);
  const unaccredited = await evaluate(
    world(),
    {},
    {
      certificationBody: async () => ({ name: 'STU', accredited_at_issuance: false }),
    },
  );
  assert.equal(unaccredited.state, 'UNTRUSTED_ISSUER');
  const accredited = await evaluate(
    world(),
    {},
    {
      certificationBody: async () => ({ name: 'STU', accredited_at_issuance: true }),
    },
  );
  assert.equal(accredited.state, 'VALID');
  assert.deepEqual(accredited.certification_body, { name: 'STU', accredited_at_issuance: true });
  const unrecorded = await evaluate(world(), {}, { certificationBody: async () => null });
  assert.equal(unrecorded.state, 'VALID');
});

test('a licence must name schemas the Trusted Schemas Registry holds, and meet them', async () => {
  const schemasValid = async (w: World) => {
    const outcome = await evaluate(w);
    return [outcome.state, outcome.checks.schemas_valid, outcome.reason];
  };
  assert.deepEqual(
    (await schemasValid(world({ credentialSchema: undefined })))[0],
    'INDETERMINATE',
  );
  assert.match(String((await schemasValid(world({ credentialSchema: [] })))[2]), /names no schema/);
  assert.match(
    String((await schemasValid(world({ credentialSchema: { id: `${TSR}/z`, type: 'Other' } })))[2]),
    /Unsupported schema validator Other/,
  );
  assert.match(
    String(
      (
        await schemasValid(
          world({
            credentialSchema: [
              { id: 'https://elsewhere.example/z', type: 'FullJsonSchemaValidator2021' },
            ],
          }),
        )
      )[2],
    ),
    /is not in the Trusted Schemas Registry/,
  );
  const unloadable = world();
  unloadable.schema = async () => {
    throw new Error('404');
  };
  assert.match(String((await schemasValid(unloadable))[2]), /could not be loaded/);
  const refused = world();
  refused.schema = async () => ({ type: 'object', required: ['missing'] });
  assert.equal((await schemasValid(refused))[1], false);
  const includes = world();
  includes.schema = async (url) =>
    url.endsWith('zLicence') ? { allOf: [{ $ref: `${TSR}/zStatus` }] } : { type: 'object' };
  assert.match(
    String((await schemasValid(includes))[2]),
    /does not name the schemas its own includes/,
  );
  const dates = world({
    credentialSubject: { id: HOLDER, issueDate: '2001-01-01' },
  });
  assert.match(String((await schemasValid(dates))[2]), /dates do not agree/);
});

test('a licence must name its record on the EBSI ledger', async () => {
  const unavailable = async (w: World, options: { ledger?: boolean } = {}) => {
    const outcome = await evaluate(w, {}, options);
    assert.equal(outcome.checks.status_available, false, outcome.reason);
    return outcome;
  };
  assert.equal((await unavailable(world({ credentialStatus: undefined }))).state, 'INDETERMINATE');
  assert.equal(
    (
      await unavailable(
        world({ credentialStatus: [{ type: 'PlrLedgerStatusEntry', contract: 'x' }] }),
      )
    ).state,
    'INDETERMINATE',
  );
  assert.equal((await unavailable(world({ id: undefined }))).state, 'INDETERMINATE');
  const misnamed = await unavailable(
    world({
      credentialStatus: [
        { id: 'eip155:1:0x00', type: 'PlrLedgerStatusEntry', chainId: 1337, contract: CONTRACT },
      ],
    }),
  );
  assert.match(misnamed.reason, /does not name its own chain and contract/);
  assert.equal((await unavailable(world(), { ledger: false })).state, 'STATUS_UNAVAILABLE');
  const otherChain = await unavailable(
    world({
      credentialStatus: {
        id: `eip155:1:${CONTRACT}`,
        type: 'PlrLedgerStatusEntry',
        chainId: 1,
        contract: CONTRACT,
      },
    }),
  );
  assert.match(otherChain.reason, /on chain 1, not on the EBSI ledger \(1337\)/);
});

test('the licence registry must be its TAO’s, and readable', async () => {
  const unavailable = async (w: World) => {
    const outcome = await evaluate(w);
    assert.equal(outcome.state, 'STATUS_UNAVAILABLE');
    return outcome.reason;
  };
  const noTao = world();
  noTao.trust = async () => undefined;
  assert.match(await unavailable(noTao), /has no accrediting TAO/);
  const notTheTaos = world();
  notTheTaos.ledgerTrust = async () => {
    throw new UntrustedRegistry('another TAO’s');
  };
  assert.match(await unavailable(notTheTaos), /that is not its TAO's: another TAO’s/);
  const down = world();
  down.ledgerTrust = async () => {
    throw new Error('RPC down');
  };
  assert.equal(await unavailable(down), 'The licence registry could not be read');
  const unread = world();
  unread.status = async () => {
    throw new Error('RPC down');
  };
  assert.equal(await unavailable(unread), 'The licence registry could not be read');
  const unrecorded = world();
  unrecorded.status = async () => ({ standing: 0n });
  assert.match(await unavailable(unrecorded), /no record of the licence yet/);
});

test('the record must be this licence’s', async () => {
  for (const change of [
    { issuerDid: 'did:ebsi:zOther' },
    { credentialHash: '0x' + '00'.repeat(32) },
    { validFrom: 0n },
    { validUntil: 0n },
  ]) {
    const w = world();
    const original = w.status;
    w.status = async (contract, key) => ({ ...(await original(contract, key)), ...change });
    const outcome = await evaluate(w);
    assert.equal(outcome.state, 'INDETERMINATE');
    assert.equal(outcome.checks.record_matches, false);
  }
});

test('the record decides the licence’s standing, and its governance the TI’s', async () => {
  const withRecord = async (change: Record<string, unknown>) => {
    const w = world();
    const original = w.status;
    w.status = async (contract, key) => ({ ...(await original(contract, key)), ...change });
    return evaluate(w);
  };
  const suspended = await withRecord({ standing: 2n, valid: false });
  assert.equal(suspended.state, 'SUSPENDED');
  assert.equal(suspended.statusPurpose, 'suspension');
  const revoked = await withRecord({ standing: 3n, valid: false });
  assert.equal(revoked.state, 'REVOKED');
  assert.equal(revoked.statusPurpose, 'revocation');
  assert.equal((await withRecord({ accreditation: 'not_accredited' })).state, 'UNTRUSTED_ISSUER');
  assert.equal((await withRecord({ accreditation: 'unknown' })).state, 'STATUS_UNAVAILABLE');
  const invalid = await withRecord({ valid: false });
  assert.equal(invalid.state, 'INDETERMINATE');
  assert.equal(invalid.checks.standing_valid, false);
  const unannounced = await withRecord({ registeredAt: 0n, accreditation: undefined });
  assert.equal(unannounced.state, 'STATUS_UNAVAILABLE');
  assert.equal(unannounced.ledger?.registered_at, null);
  assert.equal(unannounced.ledger?.issuer_accreditation, null);
});

test('a refusal that a cache could explain is checked once more, freshly', async () => {
  const w = world();
  w.signed = async (_token, fresh) => {
    w.calls.signed.push(fresh);
    if (!fresh) throw new VerificationStop('INVALID_SIGNATURE', 'Old key', 'signature_valid');
    return { issuer: ISSUER, payload: { vc: w.vc } };
  };
  assert.equal((await evaluate(w)).state, 'VALID');
  assert.deepEqual(w.calls.signed, [false, true]);
  // A fresh check is not checked again, and other refusals stand.
  const fresh = world();
  fresh.signed = async (_token, isFresh) => {
    fresh.calls.signed.push(isFresh);
    throw new VerificationStop('INVALID_SIGNATURE', 'Bad', 'signature_valid');
  };
  assert.equal((await evaluate(fresh, { fresh: true })).state, 'INVALID_SIGNATURE');
  assert.deepEqual(fresh.calls.signed, [true]);
  const expired = world({ validUntil: '2026-06-01T00:00:00Z' });
  await evaluate(expired);
  assert.deepEqual(expired.calls.signed, [false]);
});

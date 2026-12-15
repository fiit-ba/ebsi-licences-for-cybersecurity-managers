// The EBSI credentials the back-office issues: the authorisation to invoke a pair of contracts
// through the Ledger API, and what a stored accreditation covers.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, test } from 'node:test';
import type { JwsSigner } from '../keys/kms-jws.ts';
import { accreditationCoverage, coverageText, invokeAuthorisation } from './credentials.ts';

const TAO = 'did:ebsi:zTao';
const TI = 'did:ebsi:zTi';
const GOVERNANCE = '0x' + '66'.repeat(20);
const REGISTRY = '0x' + '77'.repeat(20);
const SCHEMA = 'https://api.ebsi.test/v1/schemas-registry/schemas/0xinvoke';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const signer: JwsSigner = {
  alg: 'ES256',
  kid: `${TAO}#key-1`,
  publicJwk: publicKey.export({ format: 'jwk' }) as JwsSigner['publicJwk'],
  sign: async (input) => sign('sha256', input, { key: privateKey, dsaEncoding: 'ieee-p1363' }),
};

/**
 * A JWT's payload.
 * @param jwt - The compact JWT.
 * @returns The payload, decoded.
 */
const payload = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());

const inAYear = () => new Date(Date.now() + 365 * 86400_000);

describe('an authorisation to invoke contracts', () => {
  test('names the pair of contracts, its holder, and the issuer’s own accreditation', async () => {
    const jwt = await invokeAuthorisation({
      signer,
      issuer: TAO,
      subject: TI,
      contracts: [GOVERNANCE, REGISTRY],
      termsOfUse: 'https://api.ebsi.test/v1/issuers-registry/issuers/zTao/attributes/0x1',
      schema: SCHEMA,
      validUntil: inAYear(),
    });
    const { iss, sub, exp, nbf, vc } = payload(jwt);
    assert.deepEqual([iss, sub], [TAO, TI]);
    assert.ok(exp > nbf);
    assert.deepEqual(vc.type, [
      'VerifiableCredential',
      'VerifiableAttestation',
      'VerifiableAuthorisationToInvoke',
    ]);
    assert.deepEqual(vc.credentialSubject, { id: TI, contractAddress: [GOVERNANCE, REGISTRY] });
    assert.equal(vc.termsOfUse.type, 'IssuanceCertificate');
    assert.deepEqual(vc.credentialSchema, { id: SCHEMA, type: 'JsonSchema' });
    assert.match(vc.expirationDate, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  test('for one contract names it alone, and without accreditation has no terms of use', async () => {
    const { vc } = payload(
      await invokeAuthorisation({
        signer,
        issuer: TAO,
        subject: TI,
        contracts: [GOVERNANCE],
        schema: SCHEMA,
        validUntil: inAYear(),
      }),
    );
    assert.equal(vc.credentialSubject.contractAddress, GOVERNANCE);
    assert.equal(vc.termsOfUse, undefined);
  });

  test('is refused without contracts named by address, or with an end in the past', async () => {
    const options = { signer, issuer: TAO, subject: TI, schema: SCHEMA, validUntil: inAYear() };
    for (const contracts of [[], ['registry']])
      await assert.rejects(
        invokeAuthorisation({ ...options, contracts }),
        /Name the contracts by their addresses/,
      );
    await assert.rejects(
      invokeAuthorisation({
        ...options,
        contracts: [GOVERNANCE],
        validUntil: new Date(Date.now() - 1000),
      }),
      /The authorisation must end in the future/,
    );
  });
});

describe('what an accreditation covers', () => {
  test('is read in a stable order, comparable with what is asked for', () => {
    const scopes = [
      { schemaId: 'z', types: ['B', 'A'] },
      { schemaId: 'a', types: ['C'] },
    ];
    const credential = [
      'h',
      Buffer.from(
        JSON.stringify({ vc: { credentialSubject: { accreditedFor: scopes } } }),
      ).toString('base64url'),
      's',
    ].join('.');
    assert.equal(accreditationCoverage(credential), coverageText([...scopes].reverse()));
    assert.equal(
      coverageText(scopes),
      '[{"schemaId":"a","types":["C"]},{"schemaId":"z","types":["A","B"]}]',
    );
  });

  test('is unknown for a credential without scopes, or one that cannot be read', () => {
    const empty = ['h', Buffer.from(JSON.stringify({ vc: {} })).toString('base64url'), 's'].join(
      '.',
    );
    assert.equal(accreditationCoverage(empty), undefined);
    assert.equal(accreditationCoverage('not a jwt'), undefined);
  });
});

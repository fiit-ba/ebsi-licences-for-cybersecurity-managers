// EBSI's Authorisation API from the back-office's side: an access token for a scope, obtained with
// a presentation of the scope's credential (Core API v1: OpenID4VP with DCQL; the pilot:
// Authorisation API v4 with a presentation definition), cached until shortly before it expires.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, test } from 'node:test';
import type { JwsSigner } from '../keys/kms-jws.ts';
import { EbsiAuthorisationError, ebsiAuthorisation, scopeText } from './authorisation.ts';

const ORIGIN = 'https://api.ebsi.test';
const HOLDER = 'did:ebsi:zHolder';
const CONTRACT = '0x' + 'ab'.repeat(20);

/**
 * A local key as a JWS signer.
 * @param alg - ES256 for a P-256 key, ES256K for a secp256k1 key.
 * @returns The signer.
 */
function signer(alg: 'ES256' | 'ES256K' = 'ES256'): JwsSigner {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: alg === 'ES256' ? 'P-256' : 'secp256k1',
  });
  return {
    alg,
    kid: `${HOLDER}#${alg}`,
    publicJwk: publicKey.export({ format: 'jwk' }) as JwsSigner['publicJwk'],
    sign: async (input) => sign('sha256', input, { key: privateKey, dsaEncoding: 'ieee-p1363' }),
  };
}

/**
 * A JWT's header and payload.
 * @param jwt - The compact JWT.
 * @returns Both, decoded.
 */
function decode(jwt: string) {
  const [header, payload] = jwt
    .split('.')
    .slice(0, 2)
    .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()));
  return { header, payload };
}

/** A request the client sent. */
type Sent = { url: string; method: string; form?: URLSearchParams };

/**
 * EBSI's APIs as a test answers them: each answer a JSON body with a status, or a transport failure.
 * @param answers - The answer to each request, by its path (without the query).
 * @returns The fetch function, and the requests it received.
 */
function ebsi(
  answers: Record<string, (sent: Sent) => { status?: number; body?: unknown } | Error>,
) {
  const sent: Sent[] = [];
  const fetchApi = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const one: Sent = {
      url,
      method: init.method ?? 'GET',
      form: init.body ? new URLSearchParams(String(init.body)) : undefined,
    };
    sent.push(one);
    const answer = answers[new URL(url).pathname]?.(one) ?? {
      status: 404,
      body: { detail: 'Not here.' },
    };
    if (answer instanceof Error) throw answer;
    return new Response(answer.body === undefined ? 'not json' : JSON.stringify(answer.body), {
      status: answer.status ?? 200,
    });
  }) as typeof fetch;
  return { fetchApi, sent };
}

/**
 * Whether a promise is refused by EBSI with a code.
 * @param promise - The token request.
 * @param code - The OAuth error code, or `unavailable`.
 * @param message - What the refusal says.
 * @returns Nothing; the assertion fails otherwise.
 */
async function refused(promise: Promise<unknown>, code: string, message: RegExp) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof EbsiAuthorisationError);
    assert.equal(error.code, code);
    assert.match(error.message, message);
    return true;
  });
}

describe('a scope', () => {
  test('names the contract a ledger:invoke token is for', () => {
    assert.equal(scopeText('timestamp:write'), 'timestamp:write');
    assert.equal(scopeText('ledger:invoke', CONTRACT), `ledger:invoke:${CONTRACT}`);
    assert.throws(
      () => scopeText('timestamp:write', CONTRACT),
      /timestamp:write names no contract/,
    );
    assert.throws(() => scopeText('ledger:invoke', '0x12'), /The contract is not an address/);
  });
});

describe('the client', () => {
  test('takes only a plain API origin', () => {
    for (const baseUrl of [
      'https://user:secret@api.ebsi.test',
      'https://api.ebsi.test/?a=1',
      'https://api.ebsi.test/#x',
    ])
      assert.throws(
        () => ebsiAuthorisation({ baseUrl }),
        /Configure a plain EBSI Core API base URL/,
      );
  });
});

describe('a Core API v1 token', () => {
  const selfAttested = {
    dcql_query: {
      credentials: [
        {
          id: 'self',
          meta: {
            type_values: [['VerifiableCredential', 'VerifiableAttestation', 'SelfAttestation']],
          },
        },
      ],
    },
  };

  test('is obtained with a self-attestation, for the audience the API names, and cached', async () => {
    const key = signer();
    const api = ebsi({
      '/v1/auth/.well-known/openid-configuration': () => ({ body: { issuer: `${ORIGIN}/v1` } }),
      '/v1/auth/dcql-queries': () => ({ body: selfAttested }),
      '/v1/auth/token': () => ({ body: { access_token: 'token-1', expires_in: 900 } }),
    });
    const client = ebsiAuthorisation({ baseUrl: ORIGIN + '/', fetchApi: api.fetchApi });
    assert.equal(
      await client.token({ scope: 'timestamp:write', holder: HOLDER, signer: key }),
      'token-1',
    );
    assert.equal(
      await client.token({ scope: 'timestamp:write', holder: HOLDER, signer: key }),
      'token-1',
    );
    assert.equal(api.sent.filter((one) => one.url.endsWith('/token')).length, 1);

    const query = new URL(api.sent.find((one) => one.url.includes('dcql-queries'))!.url);
    assert.equal(query.searchParams.get('scope'), 'openid timestamp:write');
    const form = api.sent.find((one) => one.url.endsWith('/token'))!.form!;
    assert.equal(form.get('grant_type'), 'vp_token');
    assert.equal(form.get('scope'), 'openid timestamp:write');
    const vp = decode(JSON.parse(form.get('vp_token')!).self[0]);
    assert.equal(vp.payload.aud, `${ORIGIN}/v1`);
    assert.equal(vp.header.kid, key.kid);
    assert.equal(vp.header.jwk, undefined);
    const attestation = decode(vp.payload.vp.verifiableCredential[0]);
    assert.deepEqual(attestation.payload.vc.type, [
      'VerifiableCredential',
      'VerifiableAttestation',
      'SelfAttestation',
    ]);
    assert.equal(
      attestation.payload.vc.credentialSchema.id,
      `${ORIGIN}/v1/schemas-registry/schemas/zSelfAttestation`,
    );

    // Refused by the Ledger API: the next call obtains a fresh one.
    client.forget(HOLDER, 'timestamp:write');
    await client.token({ scope: 'timestamp:write', holder: HOLDER, signer: key });
    assert.equal(api.sent.filter((one) => one.url.endsWith('/token')).length, 2);
  });

  test('presents the credential the scope asks for, for the contract it names', async () => {
    const api = ebsi({
      '/v1/auth/.well-known/openid-configuration': () => new Error('offline'),
      '/v1/auth/dcql-queries': () => ({
        body: {
          dcql_query: {
            credentials: [
              { id: 'invoke', meta: { type_values: [['VerifiableAuthorisationToInvoke']] } },
            ],
          },
        },
      }),
      '/v1/auth/token': () => ({ body: { access_token: 'token-2', expires_in: 60 } }),
    });
    const client = ebsiAuthorisation({
      baseUrl: ORIGIN,
      version: 'core-v1',
      fetchApi: api.fetchApi,
    });
    const request = {
      scope: 'ledger:invoke' as const,
      holder: HOLDER,
      signer: signer(),
      credential: 'credential.jwt',
      contract: CONTRACT,
    };
    assert.equal(await client.token(request), 'token-2');
    const form = api.sent.find((one) => one.url.endsWith('/token'))!.form!;
    assert.equal(form.get('scope'), `openid ledger:invoke:${CONTRACT}`);
    const vp = decode(JSON.parse(form.get('vp_token')!).invoke[0]);
    // Without the metadata, the audience is the Authorisation API itself.
    assert.equal(vp.payload.aud, `${ORIGIN}/v1/auth`);
    assert.deepEqual(vp.payload.vp.verifiableCredential, ['credential.jwt']);
    // A token that expires within two minutes is not kept; the metadata is asked for again.
    await client.token(request);
    assert.equal(api.sent.filter((one) => one.url.endsWith('/token')).length, 2);
    assert.equal(api.sent.filter((one) => one.url.includes('openid-configuration')).length, 2);
    client.forget(HOLDER, 'ledger:invoke', CONTRACT);
  });

  test('to register a DID carries its key, and is never kept', async () => {
    const key = signer();
    const api = ebsi({
      '/v1/auth/.well-known/openid-configuration': () => ({ status: 500, body: {} }),
      '/v1/auth/dcql-queries': () => ({
        body: { dcql_query: { credentials: [{ id: 'invite' }] } },
      }),
      '/v1/auth/token': () => ({ body: { access_token: 'invite-token', expires_in: 900 } }),
    });
    const client = ebsiAuthorisation({ baseUrl: ORIGIN, fetchApi: api.fetchApi });
    const request = {
      scope: 'did-registry:invite' as const,
      holder: HOLDER,
      signer: key,
      credential: 'onboard.jwt',
    };
    await client.token(request);
    await client.token(request);
    assert.equal(api.sent.filter((one) => one.url.endsWith('/token')).length, 2);
    const vp = decode(JSON.parse(api.sent.at(-1)!.form!.get('vp_token')!).invite[0]);
    assert.deepEqual(vp.header.jwk, key.publicJwk);
  });

  test('says which credential a scope needs when none is given', async () => {
    const api = ebsi({
      '/v1/auth/dcql-queries': () => ({
        body: {
          dcql_query: {
            credentials: [
              { id: 'onboard', meta: { type_values: [['VerifiableAuthorisationToOnboard']] } },
            ],
          },
        },
      }),
    });
    const client = ebsiAuthorisation({ baseUrl: ORIGIN, fetchApi: api.fetchApi });
    await refused(
      client.token({ scope: 'did-registry:write', holder: HOLDER, signer: signer() }),
      'invalid_request',
      /did-registry:write needs a VerifiableAuthorisationToOnboard credential/,
    );
  });

  test('is refused with EBSI’s reason, or as unavailable', async () => {
    const request = { scope: 'timestamp:write' as const, holder: HOLDER, signer: signer() };
    const failing = (answers: Parameters<typeof ebsi>[0]) =>
      ebsiAuthorisation({ baseUrl: ORIGIN, fetchApi: ebsi(answers).fetchApi }).token(request);
    await refused(
      failing({ '/v1/auth/dcql-queries': () => new Error('offline') }),
      'unavailable',
      /is unavailable/,
    );
    await refused(
      failing({
        '/v1/auth/dcql-queries': () => ({
          status: 400,
          body: { error: 'invalid_scope', error_description: 'Unknown scope.' },
        }),
      }),
      'invalid_scope',
      /Unknown scope/,
    );
    await refused(
      failing({ '/v1/auth/dcql-queries': () => ({ status: 502 }) }),
      'unavailable',
      /EBSI answered HTTP 502 for timestamp:write/,
    );
    const withQuery = { '/v1/auth/dcql-queries': () => ({ body: selfAttested }) };
    await refused(
      failing({ ...withQuery, '/v1/auth/token': () => new Error('offline') }),
      'unavailable',
      /is unavailable/,
    );
    await refused(
      failing({
        ...withQuery,
        '/v1/auth/token': () => ({
          status: 400,
          body: { error: 'invalid_grant', error_description: 'Expired.' },
        }),
      }),
      'invalid_grant',
      /Expired/,
    );
    await refused(
      failing({ ...withQuery, '/v1/auth/token': () => ({ status: 503 }) }),
      'unavailable',
      /EBSI answered HTTP 503\./,
    );
  });
});

describe('a pilot token', () => {
  const definition = (extra: Record<string, unknown> = {}) => ({
    id: 'didr_write_presentation',
    input_descriptors: [{ id: 'onboarding' }],
    format: { jwt_vp: { alg: ['ES256'] } },
    ...extra,
  });

  test('is presented with the key the definition accepts, with a submission for the credential', async () => {
    const ledgerKey = signer('ES256K');
    const authKey = signer('ES256');
    const api = ebsi({
      '/authorisation/v4/presentation-definitions': () => ({ body: definition() }),
      '/authorisation/v4/token': () => ({ body: { access_token: 'pilot-token', expires_in: 900 } }),
    });
    const client = ebsiAuthorisation({ baseUrl: ORIGIN, version: 'pilot', fetchApi: api.fetchApi });
    const request = {
      scope: 'did-registry:write' as const,
      holder: HOLDER,
      signer: ledgerKey,
      alternate: authKey,
      credential: 'onboard.jwt',
      contract: CONTRACT,
    };
    assert.equal(await client.token(request), 'pilot-token');
    assert.equal(await client.token(request), 'pilot-token');
    assert.equal(api.sent.filter((one) => one.url.endsWith('/token')).length, 1);
    const form = api.sent.at(-1)!.form!;
    assert.equal(form.get('scope'), 'openid didr_write');
    const vp = decode(form.get('vp_token')!);
    assert.equal(vp.header.alg, 'ES256');
    assert.equal(vp.payload.aud, `${ORIGIN}/authorisation/v4`);
    assert.deepEqual(vp.payload.vp.verifiableCredential, ['onboard.jwt']);
    const submission = JSON.parse(form.get('presentation_submission')!);
    assert.equal(submission.definition_id, 'didr_write_presentation');
    assert.equal(submission.descriptor_map[0].path_nested.path, '$.vp.verifiableCredential[0]');
    client.forget(HOLDER, 'did-registry:write');
    await client.token(request);
    assert.equal(api.sent.filter((one) => one.url.endsWith('/token')).length, 2);
  });

  test('to register a DID carries its key and no credential the definition does not ask for', async () => {
    const key = signer('ES256');
    const api = ebsi({
      '/authorisation/v4/presentation-definitions': () => ({
        body: { id: 'didr_invite', input_descriptors: [] },
      }),
      '/authorisation/v4/token': () => ({ body: { access_token: 'invite', expires_in: 'never' } }),
    });
    const client = ebsiAuthorisation({ baseUrl: ORIGIN, version: 'pilot', fetchApi: api.fetchApi });
    await client.token({ scope: 'did-registry:invite', holder: HOLDER, signer: key });
    const form = api.sent.at(-1)!.form!;
    const vp = decode(form.get('vp_token')!);
    assert.deepEqual(vp.header.jwk, key.publicJwk);
    assert.deepEqual(vp.payload.vp.verifiableCredential, []);
    assert.deepEqual(JSON.parse(form.get('presentation_submission')!).descriptor_map, []);
  });

  test('is refused without a key or credential the definition takes', async () => {
    const api = ebsi({
      '/authorisation/v4/presentation-definitions': () => ({ body: definition() }),
    });
    const client = ebsiAuthorisation({ baseUrl: ORIGIN, version: 'pilot', fetchApi: api.fetchApi });
    await refused(
      client.token({ scope: 'did-registry:write', holder: HOLDER, signer: signer('ES256K') }),
      'invalid_request',
      /didr_write takes a presentation signed with ES256/,
    );
    await refused(
      client.token({ scope: 'did-registry:write', holder: HOLDER, signer: signer('ES256') }),
      'invalid_request',
      /didr_write needs a credential/,
    );
  });

  test('is refused with EBSI’s reason, or as unavailable', async () => {
    const request = {
      scope: 'timestamp:write' as const,
      holder: HOLDER,
      signer: signer(),
      credential: 'c.jwt',
    };
    const failing = (answers: Parameters<typeof ebsi>[0]) =>
      ebsiAuthorisation({
        baseUrl: ORIGIN,
        version: 'pilot',
        fetchApi: ebsi(answers).fetchApi,
      }).token(request);
    const definitions = '/authorisation/v4/presentation-definitions';
    await refused(
      failing({ [definitions]: () => new Error('offline') }),
      'unavailable',
      /is unavailable/,
    );
    await refused(
      failing({ [definitions]: () => ({ status: 400, body: { detail: 'No such scope.' } }) }),
      'unavailable',
      /No such scope/,
    );
    await refused(
      failing({ [definitions]: () => ({ status: 502 }) }),
      'unavailable',
      /EBSI answered HTTP 502 for/,
    );
    const withDefinition = { [definitions]: () => ({ body: definition({ format: undefined }) }) };
    await refused(
      failing({ ...withDefinition, '/authorisation/v4/token': () => new Error('offline') }),
      'unavailable',
      /is unavailable/,
    );
    await refused(
      failing({
        ...withDefinition,
        '/authorisation/v4/token': () => ({
          status: 400,
          body: { error: 'invalid_request', detail: 'Bad VP.' },
        }),
      }),
      'invalid_request',
      /Bad VP/,
    );
    await refused(
      failing({ ...withDefinition, '/authorisation/v4/token': () => ({ status: 500 }) }),
      'unavailable',
      /EBSI answered HTTP 500\./,
    );
  });
});

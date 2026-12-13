import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exchangeRelayHttp, relayPrefix, type ExchangeRelayOptions } from './http.ts';

const id = 'exchange-id-0123456789';
const holderSecret = 'h'.repeat(43);
const holder = { authorization: `Bearer ${holderSecret}` };
const verifierToken = { authorization: `Bearer ${'t'.repeat(43)}` };

/**
 * A relay on a real HTTP server of its own, as the back-office mounts it.
 * @param options - Limits to override; the public origin and the address are given.
 * @returns The relay's base URL, its clock, and how to stop it.
 */
async function relayApi(options: Partial<ExchangeRelayOptions> = {}) {
  let clock = Date.parse('2026-12-13T12:00:00Z');
  let from = '192.0.2.1';
  const handle = exchangeRelayHttp({
    publicOrigin: 'https://relay.example',
    address: () => from,
    now: () => clock,
    ...options,
  });
  const server = createServer((request, response) => {
    void handle(request, response, request.url!.split('?')[0]).then((owned) => {
      if (!owned) {
        response.writeHead(418);
        response.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}${relayPrefix}`;
  return {
    base,
    advance: (ms: number) => (clock += ms),
    from: (address: string) => (from = address),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * One JSON request to the relay.
 * @param url - Where.
 * @param method - HTTP method.
 * @param headers - Request headers.
 * @param body - JSON text, if any.
 * @returns Status and parsed body (null when empty).
 */
async function call(
  url: string,
  method: string,
  headers: Record<string, string> = {},
  body?: string,
) {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
    body,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

test('a verifier request reaches the holder through the relay and its answer comes back', async (t) => {
  const api = await relayApi();
  t.after(() => api.close());
  const opened = await call(api.base + id, 'PUT', holder);
  assert.equal(opened.status, 201);
  assert.equal(opened.body.url, `https://relay.example${relayPrefix}${id}`);
  assert.equal((await call(api.base + id, 'PUT', holder)).status, 409, 'an id is opened once');

  // The verifier asks first; the holder's poll picks the request up.
  const asked = call(api.base + id, 'POST', verifierToken, '{"envelope":{"iv":"x","data":"y"}}');
  const next = await call(`${api.base}${id}/requests`, 'GET', holder);
  assert.equal(next.status, 200);
  assert.equal(next.body.method, 'POST');
  assert.equal(
    next.body.authorization,
    verifierToken.authorization,
    'the token goes to the holder',
  );
  assert.equal(next.body.body, '{"envelope":{"iv":"x","data":"y"}}', 'the body is passed as sent');
  const answered = await call(
    `${api.base}${id}/requests/${next.body.request_id}`,
    'POST',
    holder,
    JSON.stringify({ status: 202, body: { status: 'pending' } }),
  );
  assert.equal(answered.status, 204);
  assert.deepEqual(await asked, { status: 202, body: { status: 'pending' } });
  assert.equal(
    (
      await call(
        `${api.base}${id}/requests/${next.body.request_id}`,
        'POST',
        holder,
        JSON.stringify({ status: 200, body: {} }),
      )
    ).status,
    404,
    'a request is answered once',
  );

  // The holder polls first; the verifier's poll is handed over at once.
  const waiting = call(`${api.base}${id}/requests`, 'GET', holder);
  const polled = call(api.base + id, 'GET', verifierToken);
  const forwarded = await waiting;
  assert.equal(forwarded.body.method, 'GET');
  await call(
    `${api.base}${id}/requests/${forwarded.body.request_id}`,
    'POST',
    holder,
    JSON.stringify({ status: 200, body: { envelope: { iv: 'a', data: 'b' } } }),
  );
  assert.deepEqual(await polled, { status: 200, body: { envelope: { iv: 'a', data: 'b' } } });
});

test('only the holder that opened the exchange polls, answers or closes it', async (t) => {
  const api = await relayApi();
  t.after(() => api.close());
  assert.equal((await call(api.base + id, 'PUT')).status, 401, 'opening needs a secret');
  assert.equal((await call(api.base + id, 'PUT', { authorization: 'Bearer short' })).status, 401);
  await call(api.base + id, 'PUT', holder);
  const other = { authorization: `Bearer ${'o'.repeat(43)}` };
  assert.equal((await call(`${api.base}${id}/requests`, 'GET', other)).status, 401);
  assert.equal((await call(api.base + id, 'DELETE', other)).status, 401);
  assert.equal(
    (await call(`${api.base}unknown-id-0123456789/requests`, 'GET', holder)).status,
    404,
  );
  assert.equal(
    (await call(`${api.base}${id}/requests/${'r'.repeat(22)}`, 'POST', other, '{}')).status,
    401,
  );
});

test('nobody waits for ever: the holder is let go, the verifier told the holder is away', async (t) => {
  const api = await relayApi({ holderWaitMs: 50, verifierWaitMs: 80 });
  t.after(() => api.close());
  await call(api.base + id, 'PUT', holder);
  assert.equal((await call(`${api.base}${id}/requests`, 'GET', holder)).status, 204);
  assert.deepEqual(await call(api.base + id, 'GET', verifierToken), {
    status: 504,
    body: { error: 'holder_unreachable' },
  });
  // The request that timed out is not delivered later.
  assert.equal((await call(`${api.base}${id}/requests`, 'GET', holder)).status, 204);
});

test('a closed or expired exchange is gone, and whoever waits on it is told', async (t) => {
  const api = await relayApi();
  t.after(() => api.close());
  await call(api.base + id, 'PUT', holder);
  const asked = call(api.base + id, 'GET', verifierToken);
  // Let the request arrive before the holder closes.
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await call(api.base + id, 'DELETE', holder)).status, 204);
  assert.deepEqual(await asked, { status: 410, body: { error: 'closed' } });
  assert.equal((await call(api.base + id, 'GET', verifierToken)).status, 404);

  await call(api.base + id, 'PUT', holder);
  api.advance(8 * 60 * 1000);
  assert.equal((await call(api.base + id, 'GET', verifierToken)).status, 404, 'expired');
  assert.equal((await call(api.base + id, 'PUT', holder)).status, 201, 'and its id is free again');
});

test('the relay is bounded: exchanges, addresses, queue, sizes and answers', async (t) => {
  const api = await relayApi({
    maxExchanges: 3,
    maxExchangesPerAddress: 2,
    maxQueued: 1,
    maxBodyBytes: 64,
  });
  t.after(() => api.close());
  assert.equal((await call(`${api.base}first-exchange-0001`, 'PUT', holder)).status, 201);
  assert.equal((await call(`${api.base}second-exchange-001`, 'PUT', holder)).status, 201);
  assert.equal(
    (await call(`${api.base}third-exchange-0001`, 'PUT', holder)).status,
    503,
    'per address',
  );
  api.from('192.0.2.2');
  assert.equal((await call(`${api.base}third-exchange-0001`, 'PUT', holder)).status, 201);
  api.from('192.0.2.3');
  assert.equal((await call(`${api.base}fourth-exchange-001`, 'PUT', holder)).status, 503, 'in all');

  const base = `${api.base}first-exchange-0001`;
  assert.equal(
    (await call(base, 'POST', verifierToken, JSON.stringify({ x: 'y'.repeat(80) }))).status,
    413,
  );
  assert.equal(
    (
      await fetch(base, {
        method: 'POST',
        headers: { 'content-type': 'text/plain', ...verifierToken },
        body: 'x',
      })
    ).status,
    415,
  );
  const first = call(base, 'GET', verifierToken);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal((await call(base, 'GET', verifierToken)).status, 429, 'one request waits at a time');
  const next = await call(`${base}/requests`, 'GET', holder);
  for (const answer of [{ status: 99, body: {} }, { status: 200, body: [] }, { status: 200 }])
    assert.equal(
      (
        await call(
          `${base}/requests/${next.body.request_id}`,
          'POST',
          holder,
          JSON.stringify(answer),
        )
      ).status,
      400,
    );
  await call(
    `${base}/requests/${next.body.request_id}`,
    'POST',
    holder,
    '{"status":403,"body":{}}',
  );
  assert.equal((await first).status, 403);

  assert.equal((await call(`${api.base}bad`, 'GET')).status, 404, 'not an exchange id');
  assert.equal((await call(`${base}/other`, 'GET', holder)).status, 404);
  assert.equal((await call(base, 'PATCH', holder)).status, 405);
});

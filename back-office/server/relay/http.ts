import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { send } from '../http/response.ts';

/** Where holders open exchanges and verifiers reach them: `<prefix>/<exchange id>`. */
export const relayPrefix = '/exchange-relay/v1/exchanges/';

const exchangeId = /^[A-Za-z0-9_-]{16,64}$/;
const bearer = /^Bearer ([A-Za-z0-9_-]{32,128})$/;
const requestId = /^[A-Za-z0-9_-]{22}$/;

/** Limits of the relay; the defaults follow the wallet's exchange (two minutes for the QR code,
 * five for the holder's decision). */
export interface ExchangeRelayOptions {
  /** The origin verifiers reach this back-office at, as the holder's QR code will carry it. */
  publicOrigin: string;
  /** The client address a request comes from, for the per-address limit. */
  address: (request: IncomingMessage) => string;
  /** Exchanges open at once, in all. */
  maxExchanges?: number;
  /** Exchanges open at once from one address. */
  maxExchangesPerAddress?: number;
  /** How long an exchange lives at most, in milliseconds. */
  exchangeTtlMs?: number;
  /** How long a verifier's request waits for the holder's answer. */
  verifierWaitMs?: number;
  /** How long the holder's wallet waits for a verifier's request before it asks again. */
  holderWaitMs?: number;
  /** The largest body either side may send, in bytes. */
  maxBodyBytes?: number;
  /** Verifier requests waiting for one exchange's holder at once. */
  maxQueued?: number;
  /** Clock, for tests. */
  now?: () => number;
}

/** A verifier's request on its way to the holder's wallet and back. */
interface Forwarded {
  id: string;
  method: 'GET' | 'POST';
  authorization: string;
  body: string;
  delivered: boolean;
  answer: (status: number, body: unknown) => void;
}

/** One holder's exchange: who may answer for it, and what waits on either side. */
interface Exchange {
  secret: Buffer;
  address: string;
  expiresAt: number;
  queue: Forwarded[];
  open: Map<string, Forwarded>;
  holderWaiting?: (next: Forwarded | null) => void;
}

/**
 * Whether a response can no longer be written: answered already, or its client went away.
 * @param response - Outgoing response.
 * @returns True when nothing more can be sent on it.
 */
function gone(response: ServerResponse) {
  return response.writableEnded || response.destroyed;
}

/**
 * Digest of a holder's bearer secret, so the relay keeps no secret itself.
 * @param secret - The secret the holder's wallet registered the exchange with.
 * @returns Its SHA-256.
 */
function digest(secret: string) {
  return createHash('sha256').update(secret).digest();
}

/**
 * Read a bounded request body as text, without parsing it.
 * @param request - Incoming request.
 * @param maxBytes - Largest body accepted.
 * @returns The body, or null when it is larger than allowed.
 * @throws Request stream errors.
 */
async function bodyText(request: IncomingMessage, maxBytes: number) {
  if (Number(request.headers['content-length'] ?? 0) > maxBytes) {
    request.resume();
    return null;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The exchange relay (design decisions D33): when a verifier's phone cannot reach the holder's
 * phone on a shared Wi-Fi, the holder's wallet opens its exchange here and answers, through a
 * long poll, what the verifier sends to the exchange's public URL. Both directions are encrypted
 * end to end between the two phones (ECDH, AES-GCM): the relay passes the envelopes and the
 * exchange's bearer token on without reading them, stores nothing and forgets an exchange when
 * the holder closes it or its time runs out. The verifier still checks the licence itself,
 * against EBSI's registries and the ledger.
 *
 * Holder (bearer: the secret it registered with):
 * - `PUT    <prefix><id>`                    open the exchange; answers its public URL
 * - `GET    <prefix><id>/requests`           next verifier request (200), or none yet (204)
 * - `POST   <prefix><id>/requests/<request>` the answer to it: `{ status, body }`
 * - `DELETE <prefix><id>`                    close the exchange
 *
 * Verifier (bearer: the exchange's token from the QR code, checked by the holder's wallet):
 * - `POST <prefix><id>` and `GET <prefix><id>`, as on the holder's phone itself.
 *
 * @param options - Public origin, client address and limits.
 * @returns Handler reporting whether it owned the route after sending its response.
 * @throws Request stream errors for the shared HTTP failure boundary.
 * @remarks No body, token or exchange id is logged.
 */
export function exchangeRelayHttp(options: ExchangeRelayOptions) {
  const {
    publicOrigin,
    address,
    maxExchanges = 100,
    maxExchangesPerAddress = 10,
    exchangeTtlMs = 8 * 60 * 1000,
    verifierWaitMs = 25_000,
    holderWaitMs = 20_000,
    maxBodyBytes = 64 * 1024,
    maxQueued = 4,
    now = Date.now,
  } = options;
  const origin = new URL(publicOrigin).origin;
  const exchanges = new Map<string, Exchange>();

  /**
   * End an exchange: every verifier request still waiting is told it is closed.
   * @param id - The exchange's id.
   * @returns No return value.
   */
  function close(id: string) {
    const exchange = exchanges.get(id);
    if (!exchange) return;
    exchanges.delete(id);
    exchange.holderWaiting?.(null);
    for (const forwarded of exchange.open.values()) forwarded.answer(410, { error: 'closed' });
  }

  /**
   * Forget the exchanges whose time ran out.
   * @returns No return value.
   */
  function sweep() {
    const at = now();
    for (const [id, exchange] of exchanges) if (exchange.expiresAt <= at) close(id);
  }

  /**
   * The exchange a holder's request names, if its bearer secret is the one it was opened with.
   * @param request - The holder's request.
   * @param id - The exchange's id.
   * @returns The exchange, or the HTTP refusal.
   */
  function holderExchange(
    request: IncomingMessage,
    id: string,
  ): { status: number; body: { error: string } } | { exchange: Exchange } {
    const exchange = exchanges.get(id);
    if (!exchange) return { status: 404, body: { error: 'not_found' } };
    const secret = bearer.exec(request.headers.authorization ?? '')?.[1];
    if (!secret || !timingSafeEqual(digest(secret), exchange.secret))
      return { status: 401, body: { error: 'unauthorized' } };
    return { exchange };
  }

  /**
   * Open an exchange for a holder's wallet.
   * @param request - The holder's PUT.
   * @param response - Response receiving the exchange's public URL.
   * @param id - The exchange's id, chosen by the holder's wallet.
   * @returns Completion once answered.
   */
  function openExchange(request: IncomingMessage, response: ServerResponse, id: string) {
    request.resume();
    const secret = bearer.exec(request.headers.authorization ?? '')?.[1];
    if (!secret) return send(response, 401, { error: 'unauthorized' });
    if (exchanges.has(id)) return send(response, 409, { error: 'exists' });
    const from = address(request);
    const fromThere = [...exchanges.values()].filter((e) => e.address === from).length;
    if (exchanges.size >= maxExchanges || fromThere >= maxExchangesPerAddress)
      return send(response, 503, { error: 'busy' });
    const expiresAt = now() + exchangeTtlMs;
    exchanges.set(id, {
      secret: digest(secret),
      address: from,
      expiresAt,
      queue: [],
      open: new Map(),
    });
    send(response, 201, {
      url: `${origin}${relayPrefix}${id}`,
      expires_at: new Date(expiresAt).toISOString(),
    });
  }

  /**
   * Hand the holder's wallet the next verifier request, waiting for one a while if none is there.
   * @param response - Response receiving the request, or 204.
   * @param exchange - The holder's exchange.
   * @returns Completion once answered.
   */
  function nextRequest(response: ServerResponse, exchange: Exchange) {
    const deliver = (next: Forwarded | null) => {
      if (gone(response)) return;
      if (!next) return send(response, 204, undefined);
      next.delivered = true;
      send(response, 200, {
        request_id: next.id,
        method: next.method,
        authorization: next.authorization,
        body: next.body,
      });
    };
    const queued = exchange.queue.shift();
    if (queued) return deliver(queued);
    // One waiting poll per exchange: an older one is let go.
    exchange.holderWaiting?.(null);
    const timer = setTimeout(() => {
      if (exchange.holderWaiting === waiting) exchange.holderWaiting = undefined;
      deliver(null);
    }, holderWaitMs);
    const waiting = (next: Forwarded | null) => {
      clearTimeout(timer);
      if (exchange.holderWaiting === waiting) exchange.holderWaiting = undefined;
      // The wallet went away meanwhile: the request goes back to the front of the queue.
      if (next && gone(response)) exchange.queue.unshift(next);
      else deliver(next);
    };
    exchange.holderWaiting = waiting;
    response.on('close', () => {
      if (exchange.holderWaiting === waiting) {
        clearTimeout(timer);
        exchange.holderWaiting = undefined;
      }
    });
  }

  /**
   * Pass the holder's answer back to the verifier request it is for.
   * @param request - The holder's POST with `{ status, body }`.
   * @param response - Response for the holder.
   * @param exchange - The holder's exchange.
   * @param forwardedId - Which request it answers.
   * @returns Completion once answered.
   * @throws Request stream errors.
   */
  async function answer(
    request: IncomingMessage,
    response: ServerResponse,
    exchange: Exchange,
    forwardedId: string,
  ) {
    const text = await bodyText(request, maxBodyBytes);
    if (text === null) return send(response, 413, { error: 'too_large' });
    const forwarded = exchange.open.get(forwardedId);
    if (!forwarded?.delivered) return send(response, 404, { error: 'not_found' });
    let value: { status?: unknown; body?: unknown };
    try {
      value = JSON.parse(text);
    } catch {
      return send(response, 400, { error: 'invalid_answer' });
    }
    const status = value?.status;
    if (
      !Number.isInteger(status) ||
      (status as number) < 200 ||
      (status as number) > 599 ||
      !value.body ||
      typeof value.body !== 'object' ||
      Array.isArray(value.body)
    )
      return send(response, 400, { error: 'invalid_answer' });
    forwarded.answer(status as number, value.body);
    send(response, 204, undefined);
  }

  /**
   * Forward a verifier's request to the holder's wallet and give back its answer.
   * @param request - The verifier's POST or GET, with the exchange's bearer token.
   * @param response - Response receiving the holder's answer.
   * @param id - The exchange's id.
   * @returns Completion once answered or timed out.
   * @throws Request stream errors.
   */
  async function forward(request: IncomingMessage, response: ServerResponse, id: string) {
    const method = request.method === 'POST' ? 'POST' : 'GET';
    let body = '';
    if (method === 'POST') {
      if (
        request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json'
      ) {
        request.resume();
        return send(response, 415, { error: 'unsupported_media_type' });
      }
      const text = await bodyText(request, maxBodyBytes);
      if (text === null) return send(response, 413, { error: 'too_large' });
      body = text;
    } else request.resume();
    const exchange = exchanges.get(id);
    if (!exchange) return send(response, 404, { error: 'not_found' });
    if (exchange.open.size >= maxQueued) return send(response, 429, { error: 'busy' });
    const authorization = String(request.headers.authorization ?? '').slice(0, 512);
    await new Promise<void>((done) => {
      const forwarded: Forwarded = {
        id: randomBytes(16).toString('base64url'),
        method,
        authorization,
        body,
        delivered: false,
        /**
         * Give the verifier the holder's answer (or the relay's own refusal) and forget the request.
         * @param status - HTTP status for the verifier.
         * @param answerBody - JSON body for the verifier.
         * @returns No return value.
         */
        answer: (status, answerBody) => {
          clearTimeout(timer);
          exchange.open.delete(forwarded.id);
          const queued = exchange.queue.indexOf(forwarded);
          if (queued >= 0) exchange.queue.splice(queued, 1);
          if (!gone(response)) send(response, status, answerBody);
          done();
        },
      };
      const timer = setTimeout(
        () => forwarded.answer(504, { error: 'holder_unreachable' }),
        verifierWaitMs,
      );
      response.on('close', () => {
        if (exchange.open.has(forwarded.id)) forwarded.answer(499, { error: 'gone' });
      });
      exchange.open.set(forwarded.id, forwarded);
      if (exchange.holderWaiting) exchange.holderWaiting(forwarded);
      else exchange.queue.push(forwarded);
    });
  }

  /**
   * Dispatch one relay route before operator authentication.
   * @param request - Incoming request of a holder's or a verifier's wallet.
   * @param response - Response receiving JSON.
   * @param path - Request pathname without query parameters.
   * @returns Whether the request was on the relay's route.
   * @throws Request stream errors for the outer HTTP failure boundary.
   */
  async function handle(
    request: IncomingMessage,
    response: ServerResponse,
    path: string,
  ): Promise<boolean> {
    if (!path.startsWith(relayPrefix)) return false;
    sweep();
    const [id, sub, forwardedId, ...rest] = path.slice(relayPrefix.length).split('/');
    if (!exchangeId.test(id ?? '') || rest.length) {
      request.resume();
      send(response, 404, { error: 'not_found' });
      return true;
    }
    if (sub === undefined) {
      if (request.method === 'PUT') openExchange(request, response, id);
      else if (request.method === 'DELETE') {
        request.resume();
        const found = holderExchange(request, id);
        if ('status' in found) send(response, found.status, found.body);
        else {
          close(id);
          send(response, 204, undefined);
        }
      } else if (request.method === 'POST' || request.method === 'GET')
        await forward(request, response, id);
      else {
        request.resume();
        send(response, 405, { error: 'method_not_allowed' });
      }
      return true;
    }
    if (sub !== 'requests' || (forwardedId !== undefined && !requestId.test(forwardedId))) {
      request.resume();
      send(response, 404, { error: 'not_found' });
      return true;
    }
    const found = holderExchange(request, id);
    if ('status' in found) {
      request.resume();
      send(response, found.status, found.body);
    } else if (forwardedId === undefined && request.method === 'GET') {
      request.resume();
      nextRequest(response, found.exchange);
    } else if (forwardedId !== undefined && request.method === 'POST')
      await answer(request, response, found.exchange, forwardedId);
    else {
      request.resume();
      send(response, 405, { error: 'method_not_allowed' });
    }
    return true;
  }

  return handle;
}

// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The back-office API and the ledger as the console's unit tests see them: `fetch` answers
// /api-backend with the public shapes tests/api-fixture.ts serves the browser tests, and ethers'
// JSON-RPC requests to /api-ledger with what a test's ledger answers (by default, that the ledger
// cannot be reached). A test changes any answer with `on`.
import { vi } from 'vitest';
import { FetchRequest } from 'ethers';

/** A JSON row as the API returns it. */
export type Row = Record<string, any>;
/** One request the console sent. */
export type Call = {
  path: string;
  method: string;
  body: Row;
  query: URLSearchParams;
  authorization: string;
};
/** An answer other than 200 with JSON. */
export type Reply = { status: number; json?: unknown; text?: string };
/** What a route answers: a value (200, as JSON), a Reply, or a function of the request. */
export type Route = unknown | ((call: Call) => unknown);
/** Thrown by a test's ledger: the node answers with an HTTP error instead of JSON-RPC. */
export class LedgerDown {
  /**
   * A node that answers every request with an HTTP error.
   * @param status - The HTTP status it answers with; 502 by default.
   */
  constructor(readonly status = 502) {}
}
/** A JSON-RPC answer: a result, or an error. */
export type Rpc = (method: string, params: any[]) => unknown;

export const credentialId = 'urn:uuid:11111111-1111-4111-8111-111111111111';
export const proposalId = '22222222-2222-4222-8222-222222222222';
export const fields = [
  {
    key: 'licenceNumber',
    kind: 'text',
    label: { sk: 'Číslo licencie', en: 'Licence number' },
    hint: {},
    required: true,
    default: '',
  },
  {
    key: 'holderName',
    kind: 'text',
    label: { sk: 'Meno a priezvisko', en: 'Full name' },
    hint: {},
    required: true,
    default: '',
  },
  {
    key: 'certificationBody',
    kind: 'text',
    label: { sk: 'Vydavateľ licencie', en: 'Certification body' },
    hint: {},
    required: true,
    default: 'Odborná akadémia',
  },
  {
    key: 'role',
    kind: 'text',
    label: { sk: 'Rola', en: 'Role' },
    hint: {},
    required: true,
    default: 'Cybersecurity Manager',
    fixed: true,
  },
];

/**
 * A reply with a status of its own.
 * @param status - The HTTP status.
 * @param json - The body, as JSON; none when omitted.
 * @returns The reply, for a route to answer with.
 */
export const reply = (status: number, json?: unknown): Reply => ({ status, json });

/**
 * Answer the console's requests, signed in as an operator of a TI unless told otherwise.
 * @param options - The operator's roles, whether a session is open, and routes to answer otherwise.
 * @returns The API's state, the requests received, and `on` to change an answer.
 */
export function backend(
  options: { roles?: string[]; authenticated?: boolean; routes?: Record<string, Route> } = {},
) {
  const state = {
    profile: {
      username: 'alice',
      roles: options.roles ?? ['plr_issuer', 'plr_status_manager', 'plr_verifier', 'plr_auditor'],
      governance_roles: ['A', 'B'],
      organization: 'Odborná akadémia',
      organization_kind: 'ti',
      emergency_suspension_scope: 'own',
      governance_contract: '',
    } as Row,
    licences: [
      {
        credential_id: credentialId,
        holder_reference: 'HOLDER-0142',
        reference: 'AT-2026-0142',
        issuer: 'Odborná akadémia',
        state: 'active',
        effective_state: 'active',
        collected: true,
        issued_at: '2026-10-03T10:00:00Z',
        valid_until: '2030-10-03T10:00:00Z',
        allowed_actions: ['suspend', 'revoke'],
        has_open_proposal: false,
        can_emergency_suspend: true,
      },
    ] as Row[],
    proposals: [] as Row[],
  };
  const calls: Call[] = [];
  const routes: Record<string, Route> = {
    '/api/api-token-auth': {
      access: 'test-access-token',
      refresh: 'ignored-refresh',
      user_id: 1,
      username: 'alice',
      email: '',
    },
    '/registry/me': () => state.profile,
    '/registry/notifications': { items: [], total: 0, waiting: 0 },
    '/registry/alerts': { items: [], open: 0 },
    '/registry/supervisor-requests': { results: [] },
    '/registry/licence-scheme': () => ({
      schemas: [
        {
          credential_type: 'TrainingLicence',
          name: { sk: 'Školenie', en: 'Training' },
          version: 1,
          fields,
        },
      ],
      organization: state.profile.organization,
      accreditation_ended: false,
    }),
    '/registry/licences': () => ({
      results: state.licences,
      total: state.licences.length,
      next: null,
      unreadable: 0,
      summary: {
        all: state.licences.length,
        valid: state.licences.filter((row) => row.state === 'active' && row.collected).length,
        suspended: state.licences.filter((row) => row.state === 'suspended').length,
        revoked: state.licences.filter((row) => row.state === 'revoked').length,
      },
    }),
    '/registry/proposals': () => ({ results: state.proposals, total: state.proposals.length }),
    '/registry/audit': {
      results: [],
      chain: {
        intact: true,
        verified: 0,
        entries: 0,
        altered: [],
        missing_predecessor: [],
        forks: [],
      },
    },
    '/registry/anchors': { anchors: [] },
    '/registry/governance/roles': {
      enabled: false,
      roles: [],
      addresses: {},
      console_roles: ['A', 'B'],
    },
    ...options.routes,
  };
  let rpc: Rpc = () => {
    throw { code: -32000, message: 'Isolated ledger unavailable' };
  };

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input), window.location.origin);
    const path = url.pathname.replace(/^\/api-backend/, '').replace(/\/$/, '');
    const method = init.method ?? 'GET';
    let body: Row = {};
    try {
      body = init.body ? JSON.parse(String(init.body)) : {};
    } catch {
      body = {};
    }
    const headers = (init.headers ?? {}) as Record<string, string>;
    const call: Call = {
      path,
      method,
      body,
      query: url.searchParams,
      authorization: headers.Authorization ?? '',
    };
    calls.push(call);
    if (!Object.hasOwn(routes, path))
      return new Response(JSON.stringify({ detail: 'Unexpected test API path: ' + path }), {
        status: 404,
      });
    const route = routes[path];
    let value =
      typeof route === 'function' ? await (route as (call: Call) => unknown)(call) : route;
    if (value instanceof Error) throw value;
    const answer =
      value &&
      typeof value === 'object' &&
      'status' in value &&
      typeof (value as Reply).status === 'number'
        ? (value as Reply)
        : { status: 200, json: value };
    const text = answer.text ?? (answer.json === undefined ? '' : JSON.stringify(answer.json));
    return new Response(text, {
      status: answer.status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);

  // ethers' own requests, to the ledger's JSON-RPC endpoint.
  FetchRequest.registerGetUrl(async (request) => {
    const payload = JSON.parse(Buffer.from(request.body ?? new Uint8Array()).toString('utf8'));
    let status = 200;
    const answer = (one: { id: number; method: string; params: any[] }) => {
      // The chain is always known, so ethers never retries finding it out.
      if (one.method === 'eth_chainId') return { jsonrpc: '2.0', id: one.id, result: '0x7a69' };
      try {
        return { jsonrpc: '2.0', id: one.id, result: rpc(one.method, one.params ?? []) };
      } catch (error) {
        // A node that does not answer at all: the HTTP status of the whole request.
        if (error instanceof LedgerDown) status = error.status;
        return { jsonrpc: '2.0', id: one.id, error };
      }
    };
    const result = Array.isArray(payload) ? payload.map(answer) : answer(payload);
    if (status !== 200)
      return {
        statusCode: status,
        statusMessage: 'Bad Gateway',
        headers: {},
        body: new Uint8Array(),
      };
    return {
      statusCode: 200,
      statusMessage: 'OK',
      headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(JSON.stringify(result)),
    };
  });

  if (options.authenticated !== false) {
    sessionStorage.setItem('plr.token', 'test-access-token');
    sessionStorage.setItem('plr.user', 'alice');
  }

  return {
    state,
    calls,
    fetch: fetchMock,
    /**
     * Answer a path with a value, a Reply or a function of the request.
     * @param path - The API path, without /api-backend and the trailing slash.
     * @param route - What the path answers from now on.
     * @returns Nothing; the next request to the path gets the new answer.
     */
    on(path: string, route: Route) {
      routes[path] = route;
    },
    /**
     * Answer the ledger's JSON-RPC requests.
     * @param next - The ledger: a JSON-RPC result for each method and its parameters.
     * @returns Nothing; ethers' next request goes to it.
     */
    ledger(next: Rpc) {
      rpc = next;
    },
    /**
     * The requests to a path, oldest first.
     * @param path - The API path, without /api-backend and the trailing slash.
     * @param method - Only requests with this HTTP method; any when omitted.
     * @returns The requests, with their bodies and queries.
     */
    to(path: string, method?: string) {
      return calls.filter((call) => call.path === path && (!method || call.method === method));
    },
  };
}

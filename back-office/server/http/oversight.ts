import type { IncomingMessage } from 'node:http';
import type { postgresAlerts } from '../lifecycle/alerts.ts';
import type { postgresCosigners } from '../lifecycle/cosigners.ts';
import type { postgresLedgerRevocation } from '../lifecycle/reopen.ts';
import type { postgresSupervisorRequests } from '../lifecycle/supervisor-requests.ts';
import { jsonBody } from './body.ts';

/** The governance oversight services the console reaches; each is optional but alerts. */
export interface OversightServices {
  alerts: ReturnType<typeof postgresAlerts>;
  cosigners?: ReturnType<typeof postgresCosigners>;
  requests?: ReturnType<typeof postgresSupervisorRequests>;
  ledgerRevocation?: ReturnType<typeof postgresLedgerRevocation>;
}

/**
 * The console's governance oversight routes: alerts, a TAO's cosigner change, the supervisory
 * authority's requests to a TI, and reopening a stopped ledger revocation. Every route needs a
 * signed-in operator; the services check each operator's authority.
 * @param services - The services.
 * @returns Which requests the routes answer, and how.
 */
export function oversightRoutes(services: OversightServices) {
  const routes: Record<string, (() => unknown) | undefined> = {
    'GET /registry/alerts/': () => services.alerts,
    'POST /registry/alerts/acknowledge/': () => services.alerts,
    'GET /registry/cosigners/': () => services.cosigners,
    'POST /registry/cosigners/': () => services.cosigners,
    'GET /registry/supervisor-requests/': () => services.requests,
    'POST /registry/supervisor-requests/': () => services.requests,
    'POST /registry/supervisor-requests/open/': () => services.requests,
    'POST /registry/supervisor-requests/decline/': () => services.requests,
    'POST /registry/ledger-revocation/': () => services.ledgerRevocation,
  };
  return {
    /**
     * Whether a request is one of these routes, with its service configured.
     * @param method - HTTP method.
     * @param path - Request path.
     * @returns Whether to authenticate and answer it here.
     */
    owns(method: string | undefined, path: string) {
      return Boolean(routes[`${method} ${path}`]?.());
    },
    /**
     * Answer an authenticated request.
     * @param actor - The signed-in operator.
     * @param request - The request.
     * @param path - Its path.
     * @returns HTTP status and JSON body.
     * @throws Domain refusals for the HTTP boundary; database and ledger errors.
     */
    async handle(
      actor: number,
      request: IncomingMessage,
      path: string,
    ): Promise<{ status: number; body: unknown }> {
      const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
      if (request.method === 'GET') {
        if (path === '/registry/alerts/')
          return {
            status: 200,
            body: await services.alerts.list(actor, {
              all: query.get('all') === '1',
              limit: Number(query.get('limit') ?? 50) || 50,
            }),
          };
        if (path === '/registry/cosigners/')
          return { status: 200, body: await services.cosigners!.preview(actor, query) };
        return { status: 200, body: await services.requests!.list(actor) };
      }
      const input = await jsonBody(request);
      if (input.status) return { status: input.status, body: input.body };
      const body = input.body as Record<string, unknown>;
      switch (path) {
        case '/registry/alerts/acknowledge/':
          return { status: 200, body: await services.alerts.acknowledge(actor, body) };
        case '/registry/cosigners/':
          return { status: 200, body: await services.cosigners!.change(actor, body) };
        case '/registry/supervisor-requests/':
          return { status: 201, body: await services.requests!.create(actor, body) };
        case '/registry/supervisor-requests/open/':
          return { status: 201, body: await services.requests!.open(actor, body) };
        case '/registry/supervisor-requests/decline/':
          return { status: 200, body: await services.requests!.decline(actor, body) };
        default:
          return { status: 201, body: await services.ledgerRevocation!.reopen(actor, body) };
      }
    },
  };
}

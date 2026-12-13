import type { Pool, PoolClient } from 'pg';
import { transaction } from '../adapters/transaction.ts';
import { IssuanceError } from '../issuance/claims.ts';
import type {
  GovernanceAlert,
  GovernanceAlertAudience,
  GovernanceAlertKind,
} from '../../shared/notifications.ts';

/** One alert to raise: what happened, about which TI, for whom, and its public facts. */
export interface AlertInput {
  kind: GovernanceAlertKind;
  /** Makes the alert once: the same subject of the same kind raises nothing again. */
  subject: string;
  /** The TI the alert is about (its organization), when there is one. */
  organizationId?: string | null;
  audience: GovernanceAlertAudience[];
  /** Public chain facts only: ids, DIDs, addresses, roles, times. */
  detail?: Record<string, unknown>;
}

/**
 * Raise an alert once. The same kind and subject raised again changes nothing.
 * @param client - The caller's connection or transaction.
 * @param alert - The alert.
 * @returns Whether it was raised now.
 * @throws Database errors.
 */
export async function raiseAlert(client: Pick<PoolClient, 'query'>, alert: AlertInput) {
  const { rowCount } = await client.query(
    `INSERT INTO governance_alerts (kind, subject, organization_id, audience, detail)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (kind, subject) DO NOTHING`,
    [
      alert.kind,
      alert.subject.slice(0, 400),
      alert.organizationId ?? null,
      [...new Set(alert.audience)],
      JSON.stringify(alert.detail ?? {}),
    ],
  );
  return rowCount === 1;
}

/**
 * The TI organization a governance contract knows by its id, if it is one of this installation's.
 * @param client - Connection.
 * @param tiDid - The TI's DID, as the contract stores it.
 * @returns Its organization UUID, or null.
 * @throws Database errors.
 */
export async function organizationOfDid(client: Pick<PoolClient, 'query'>, tiDid: string) {
  const {
    rows: [row],
  } = await client.query<{ id: string }>(
    "SELECT id FROM accredited_organizations WHERE did=$1 AND kind='ti' ORDER BY revoked_at NULLS FIRST LIMIT 1",
    [tiDid],
  );
  return row?.id ?? null;
}

// Which alerts an operator sees: an account without an organization and the RootTAO's see every
// one; a TAO's, those of its TIs meant for the TAO; a TI's, its own meant for the TI; a revoked
// organization's, none. $1: actor.
const visible = `
  LEFT JOIN accredited_organizations owner ON owner.account_id = $1
  LEFT JOIN accredited_organizations subject ON subject.id = g.organization_id
  WHERE owner.revoked_at IS NULL AND (owner.id IS NULL OR owner.kind = 'rtao'
    OR (owner.kind = 'tao' AND 'tao' = ANY(g.audience)
      AND (subject.parent_id = owner.id OR subject.id = owner.id))
    OR (owner.kind = 'ti' AND 'ti' = ANY(g.audience) AND subject.id = owner.id))
`;

/**
 * Read and acknowledge alerts, each operator within its organization's scope.
 * @param database - PostgreSQL pool.
 * @returns List and acknowledge operations.
 */
export function postgresAlerts(database: Pool) {
  /**
   * Require an active account.
   * @param client - Connection.
   * @param actor - Account ID.
   * @returns Completion.
   * @throws IssuanceError for an inactive account.
   */
  async function active(client: Pick<PoolClient, 'query'>, actor: number) {
    const { rowCount } = await client.query(
      'SELECT 1 FROM operator_accounts WHERE id=$1 AND active',
      [actor],
    );
    if (!rowCount)
      throw new IssuanceError(401, 'InactiveAccount', 'An active operator account is required.');
  }
  return {
    /**
     * The operator's alerts, newest first.
     * @param actor - Current operator account ID.
     * @param options - Whether to include acknowledged ones, and how many.
     * @returns The alerts and how many are unacknowledged.
     * @throws IssuanceError for an inactive account; database errors.
     */
    async list(
      actor: number,
      options: { all?: boolean; limit?: number } = {},
    ): Promise<{ items: GovernanceAlert[]; open: number }> {
      return transaction(database, async (client) => {
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await active(client, actor);
        const {
          rows: [{ open }],
        } = await client.query<{ open: number }>(
          `SELECT count(*)::integer AS open FROM governance_alerts g ${visible} AND g.acknowledged_at IS NULL`,
          [actor],
        );
        const { rows } = await client.query(
          `SELECT g.id::text, g.kind, g.organization_id, subject.name AS organization, g.audience,
             g.detail, g.raised_at, g.acknowledged_at, ack.username AS acknowledged_by,
             licence.licence_number
           FROM governance_alerts g LEFT JOIN operator_accounts ack ON ack.id = g.acknowledged_by
           -- The licence an alert is about, by the number operators know it by.
           LEFT JOIN LATERAL (
             SELECT c.licence_number FROM registered_licences c
             WHERE g.detail ? 'credential_id' AND (c.credential_id = g.detail->>'credential_id'
               OR c.registered_id = g.detail->>'credential_id')
             LIMIT 1
           ) licence ON true
           ${visible} AND ($2 OR g.acknowledged_at IS NULL)
           ORDER BY g.raised_at DESC, g.id DESC LIMIT $3`,
          [actor, Boolean(options.all), Math.min(200, Math.max(1, options.limit ?? 50))],
        );
        return {
          items: rows.map(({ licence_number, ...row }) => ({
            ...row,
            detail: licence_number ? { ...row.detail, licence_number } : row.detail,
            organization: row.organization ?? '',
            raised_at: row.raised_at.toISOString(),
            acknowledged_at: row.acknowledged_at?.toISOString() ?? null,
          })),
          open,
        };
      });
    },
    /**
     * Mark alerts the operator sees as read.
     * @param actor - Current operator account ID.
     * @param input - `ids`: the alerts.
     * @returns How many were acknowledged now.
     * @throws IssuanceError for invalid ids or an inactive account; database errors.
     */
    async acknowledge(actor: number, input: Record<string, unknown>) {
      const ids = input.ids;
      if (
        !Array.isArray(ids) ||
        ids.length < 1 ||
        ids.length > 200 ||
        ids.some((id) => typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id))
      )
        throw new IssuanceError(400, 'InvalidFields', 'Name the alerts to acknowledge (ids).');
      return transaction(database, async (client) => {
        await active(client, actor);
        const { rowCount } = await client.query(
          `UPDATE governance_alerts SET acknowledged_at = clock_timestamp(), acknowledged_by = $1
           WHERE acknowledged_at IS NULL AND id = ANY($2::bigint[]) AND id IN (
             SELECT g.id FROM governance_alerts g ${visible})`,
          [actor, ids],
        );
        return { acknowledged: rowCount ?? 0 };
      });
    },
  };
}

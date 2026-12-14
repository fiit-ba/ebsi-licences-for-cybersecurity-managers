import type { Pool, PoolClient } from 'pg';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';
import { OperatorManagementError } from '../identity/administration/management-error.ts';
import { operatorCredentials } from '../identity/administration/operator-credentials.ts';
import { hashPassword } from '../identity/auth/passwords.ts';
import { IssuanceError } from '../issuance/claims.ts';

/** The TI's own roles on its governance contract, each a key of its DID. */
const bodyRoles = ['A', 'B'] as const;
/** A body role, or none. */
type BodyRole = (typeof bodyRoles)[number] | null;

/** One of a TI's people as its own account sees them. */
export interface TiPerson {
  account_id: number;
  username: string;
  email: string;
  active: boolean;
  /** The account the TI registered with, which manages the others. */
  manager: boolean;
  /** Its role on the TI's contract: A, B or none. */
  role: BodyRole;
}

/**
 * The TI whose own account the operator is, locked for the change: only that account manages the
 * TI's people and its keys.
 * @param client - Connection, or the caller's transaction.
 * @param actor - Current authenticated account ID.
 * @param lock - Whether to keep the organization stable until the transaction ends.
 * @returns The TI's organization id, DID and name.
 * @throws IssuanceError when the operator is no TI's own account or its TI lost its accreditation;
 * DB errors.
 */
export async function managedTi(client: Pick<PoolClient, 'query'>, actor: number, lock = false) {
  const {
    rows: [ti],
  } = await client.query<{ id: string; did: string | null; name: string }>(
    `SELECT o.id,o.did,o.name FROM accredited_organizations o
     JOIN operator_accounts a ON a.id=o.account_id AND a.active
     JOIN accredited_organizations p ON p.id=o.parent_id
     LEFT JOIN accredited_organizations root ON root.id=p.parent_id
     WHERE o.account_id=$1 AND o.kind='ti'
       AND (LEAST(o.revoked_at,p.revoked_at,root.revoked_at) IS NULL
         OR LEAST(o.revoked_at,p.revoked_at,root.revoked_at)>statement_timestamp())
     ORDER BY o.selected_at DESC LIMIT 1 ${lock ? 'FOR SHARE OF o' : ''}`,
    [actor],
  );
  if (!ti)
    throw new IssuanceError(
      403,
      'NotTiManager',
      "Only the account a TI registered with manages the TI's people and keys.",
    );
  return ti;
}

/**
 * Validate a body role from the console.
 * @param value - Untrusted role: "A", "B", or empty for none.
 * @returns The role, or null for none.
 * @throws IssuanceError for anything else.
 */
function bodyRole(value: unknown): BodyRole {
  if (value === null || value === undefined || value === '') return null;
  const role = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!bodyRoles.includes(role as 'A' | 'B'))
    throw new IssuanceError(400, 'InvalidFields', 'Give role A, B or none.');
  return role as 'A' | 'B';
}

/**
 * Give an account one body role or none, through the same groups an administrator uses
 * (plr_governance_a, plr_governance_b), so the administration shows what the TI decided.
 * @param client - Caller's transaction.
 * @param account - Account ID.
 * @param role - The role, or null for none.
 * @returns Completion after the account's body role follows its groups.
 * @throws Database errors.
 */
async function giveBodyRole(client: PoolClient, account: number, role: BodyRole) {
  for (const candidate of bodyRoles) {
    const name = 'plr_governance_' + candidate.toLowerCase();
    if (candidate === role) {
      const group = (
        await client.query<{ id: number }>(
          `INSERT INTO operator_groups(name) VALUES ($1)
           ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
          [name],
        )
      ).rows[0];
      await client.query(
        'INSERT INTO operator_account_groups(account_id,group_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [account, group.id],
      );
    } else
      await client.query(
        `DELETE FROM operator_account_groups m USING operator_groups g
         WHERE g.id=m.group_id AND m.account_id=$1 AND g.name=$2`,
        [account, name],
      );
  }
  // Only the body roles follow: the account's other roles, however given, stay as they are.
  await client.query(
    "DELETE FROM operator_governance_roles WHERE account_id=$1 AND role IN ('A','B')",
    [account],
  );
  if (role)
    await client.query('INSERT INTO operator_governance_roles VALUES ($1,$2)', [account, role]);
}

/**
 * A TI's people: the account it registered with, and the accounts that account created for the
 * TI's people. Each person votes in at most one of the TI's roles, A or B, so that the contract's
 * two roles stay two people; the role counts for this TI only.
 * @param database - PostgreSQL pool.
 * @returns List, create and update operations, each for the operator's own TI.
 */
export function tiPeople(database: Pool) {
  /**
   * The TI's people.
   * @param client - Connection or transaction.
   * @param tiId - The TI's organization.
   * @returns Its registering account first, then its members by name.
   * @throws Database errors.
   */
  async function people(client: Pick<PoolClient, 'query'>, tiId: string): Promise<TiPerson[]> {
    const { rows } = await client.query(
      `SELECT a.id AS account_id,a.username,a.email,a.active,a.id=o.account_id AS manager,
         (SELECT min(g.role) FROM operator_governance_roles g
          WHERE g.account_id=a.id AND g.role IN ('A','B')) AS role
       FROM accredited_organizations o JOIN operator_accounts a
         ON a.id=o.account_id OR a.id IN (SELECT account_id FROM organization_members WHERE organization_id=o.id)
       WHERE o.id=$1 ORDER BY a.id=o.account_id DESC, lower(a.username)`,
      [tiId],
    );
    return rows;
  }

  /**
   * Lock one of the TI's people for a change.
   * @param client - Caller's transaction.
   * @param tiId - The TI's organization.
   * @param account - The person's account ID.
   * @returns The person.
   * @throws IssuanceError for an account that is not the TI's; DB errors.
   */
  async function person(client: PoolClient, tiId: string, account: unknown) {
    if (!Number.isSafeInteger(account) || (account as number) < 1)
      throw new IssuanceError(400, 'InvalidFields', 'Name the account (account_id).');
    const {
      rows: [row],
    } = await client.query<{ id: number; manager: boolean }>(
      `SELECT a.id,a.id=o.account_id AS manager FROM operator_accounts a
       JOIN accredited_organizations o ON o.id=$1
       WHERE a.id=$2 AND (a.id=o.account_id OR EXISTS (
         SELECT 1 FROM organization_members m WHERE m.account_id=a.id AND m.organization_id=o.id))
       FOR UPDATE OF a`,
      [tiId, account],
    );
    if (!row) throw new IssuanceError(404, 'UnknownPerson', 'This account is not one of the TI.');
    return row;
  }

  return {
    /**
     * The operator's TI and its people.
     * @param actor - The TI's own account.
     * @returns The TI and its people.
     * @throws IssuanceError for an operator that is not a TI's own account; DB errors.
     */
    async list(actor: number) {
      const ti = await managedTi(database, actor);
      return { ti: { did: ti.did, name: ti.name }, people: await people(database, ti.id) };
    },
    /**
     * Create an account for one of the TI's people, with role A, B or none.
     * @param actor - The TI's own account.
     * @param input - username, email, password (its first, which the person changes) and role.
     * @returns The TI's people, the new one among them.
     * @throws IssuanceError for invalid fields, a weak password or a taken username; DB errors.
     */
    async create(actor: number, input: Record<string, unknown>) {
      let credentials;
      try {
        credentials = operatorCredentials(input, true);
      } catch (error) {
        if (error instanceof OperatorManagementError)
          throw new IssuanceError(error.status, error.body.reason, error.body.detail);
        throw error;
      }
      const role = bodyRole(input.role);
      const hash = await hashPassword(credentials.password!);
      return transaction(database, async (client) => {
        const ti = await managedTi(client, actor, true);
        const {
          rows: [account],
        } = await client.query<{ id: number }>(
          `INSERT INTO operator_accounts(username,email,password_hash) VALUES ($1,$2,$3)
           ON CONFLICT DO NOTHING RETURNING id`,
          [credentials.username, credentials.email, hash],
        );
        if (!account)
          throw new IssuanceError(409, 'UsernameTaken', 'This username is already taken.');
        await client.query(
          'INSERT INTO organization_members(account_id,organization_id,added_by) VALUES ($1,$2,$3)',
          [account.id, ti.id, actor],
        );
        await giveBodyRole(client, account.id, role);
        await appendAudit(client, {
          event: 'organization.member_added',
          actor,
          organizationId: ti.id,
          detail: { account_id: account.id, role },
        });
        return { ti: { did: ti.did, name: ti.name }, people: await people(client, ti.id) };
      });
    },
    /**
     * Change one person's role, or deactivate or reactivate a member's account. The TI's own
     * account can change its own role, but stays active.
     * @param actor - The TI's own account.
     * @param input - account_id, and role and/or active.
     * @returns The TI's people.
     * @throws IssuanceError for another TI's account, deactivating the TI's own account or invalid
     * fields; DB errors.
     */
    async update(actor: number, input: Record<string, unknown>) {
      const changesRole = Object.hasOwn(input, 'role');
      const role = changesRole ? bodyRole(input.role) : null;
      if (input.active !== undefined && typeof input.active !== 'boolean')
        throw new IssuanceError(400, 'InvalidFields', 'Give active as true or false.');
      if (!changesRole && input.active === undefined)
        throw new IssuanceError(400, 'InvalidFields', 'Give a role or the active state.');
      return transaction(database, async (client) => {
        const ti = await managedTi(client, actor, true);
        const target = await person(client, ti.id, input.account_id);
        if (input.active === false && target.manager)
          throw new IssuanceError(
            409,
            'ManagerStaysActive',
            'The account the TI registered with stays active; an administrator deactivates it.',
          );
        if (changesRole) await giveBodyRole(client, target.id, role);
        if (typeof input.active === 'boolean')
          // A deactivated account's sessions end with it.
          await client.query(
            'UPDATE operator_accounts SET active=$2,auth_version=auth_version+1 WHERE id=$1 AND active<>$2',
            [target.id, input.active],
          );
        await appendAudit(client, {
          event: 'organization.member_updated',
          actor,
          organizationId: ti.id,
          detail: {
            account_id: target.id,
            ...(changesRole ? { role } : {}),
            ...(typeof input.active === 'boolean' ? { active: input.active } : {}),
          },
        });
        return { ti: { did: ti.did, name: ti.name }, people: await people(client, ti.id) };
      });
    },
  };
}

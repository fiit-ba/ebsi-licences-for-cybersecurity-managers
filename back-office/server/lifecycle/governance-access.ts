import type { PoolClient } from 'pg';
import { IssuanceError } from '../issuance/claims.ts';

/**
 * Lock the operator's organizations, root first, as organization revocation does, and keep them
 * stable until the signature transaction ends, rather than checking only a stale snapshot.
 * @param client - Caller-owned transaction connection.
 * @param actor - Current authenticated account ID.
 * @returns Completion once every organization on the operator's path is locked.
 * @throws Database errors.
 */
async function lockHierarchy(client: PoolClient, actor: number) {
  const hierarchy = (
    await client.query<{ id: string }>(
      `
    WITH RECURSIVE path AS (
      SELECT id,parent_id,0 AS depth FROM accredited_organizations WHERE account_id=$1
      UNION ALL SELECT parent.id,parent.parent_id,path.depth+1 FROM accredited_organizations parent
      JOIN path ON parent.id=path.parent_id
    ) SELECT id FROM path ORDER BY depth DESC,id`,
      [actor],
    )
  ).rows;
  for (const organization of hierarchy)
    await client.query('SELECT id FROM accredited_organizations WHERE id=$1 FOR SHARE', [
      organization.id,
    ]);
}

/**
 * Revalidate an explicit signer membership independently of business/operator roles.
 * @param client - Caller-owned transaction connection.
 * @param actor - Current authenticated account ID.
 * @param role - Requested role letter.
 * @param permitted - Deployment console role allowlist, restricted to held body keys.
 * @returns Completion after locking the live account and exact signer membership.
 * @throws IssuanceError for absent/deactivated/revoked authority or a disallowed role; DB errors.
 */
export async function authorizeGovernance(
  client: PoolClient,
  actor: number,
  role: string,
  permitted: readonly string[],
) {
  if (!permitted.includes(role))
    throw new IssuanceError(
      403,
      'RoleNotPermitted',
      `Role ${role} cannot be used from this console.`,
    );
  await lockHierarchy(client, actor);
  const { rowCount } = await client.query(
    `SELECT a.id FROM operator_accounts a JOIN operator_governance_roles r ON r.account_id=a.id
    WHERE a.id=$1 AND a.active AND r.role=$2 AND NOT EXISTS (
      SELECT 1 FROM accredited_organizations o LEFT JOIN accredited_organizations p ON p.id=o.parent_id
      LEFT JOIN accredited_organizations root ON root.id=p.parent_id WHERE o.account_id=a.id
      AND LEAST(o.revoked_at,p.revoked_at,root.revoked_at)<=statement_timestamp()) FOR SHARE OF a,r`,
    [actor, role],
  );
  if (!rowCount)
    throw new IssuanceError(
      403,
      'RoleNotAssigned',
      `You have not been assigned role ${role} (group plr_governance_${role.toLowerCase()}).`,
    );
}

/**
 * The DIDs of the operator's own TAO and root organizations that are accredited now, with those
 * above them: a cosigner role of a TI belongs to the account of the organization whose DID the
 * contract names in it.
 * @param client - Connection, or the caller's transaction.
 * @param actor - Current authenticated account ID.
 * @returns The DIDs.
 * @throws Database errors.
 */
export async function ownCosignerDids(client: Pick<PoolClient, 'query'>, actor: number) {
  const { rows } = await client.query<{ did: string }>(
    `SELECT o.did FROM accredited_organizations o JOIN operator_accounts a ON a.id=o.account_id
     LEFT JOIN accredited_organizations p ON p.id=o.parent_id
     WHERE o.account_id=$1 AND a.active AND o.kind IN ('tao','rtao') AND o.did IS NOT NULL
       AND (LEAST(o.revoked_at,p.revoked_at) IS NULL OR LEAST(o.revoked_at,p.revoked_at)>statement_timestamp())`,
    [actor],
  );
  return rows.map((row) => row.did);
}

/**
 * Revalidate that the operator acts for a TI's cosigner: the account of a TAO or of the root
 * whose DID the contract names in the role. The back-office holds that organization's ledger key,
 * which its DID lists, and signs with it.
 * @param client - Caller-owned transaction connection.
 * @param actor - Current authenticated account ID.
 * @param role - Requested cosigner role letter.
 * @param cosigners - The TI's cosigners, as the contract has them now.
 * @returns The cosigner's DID.
 * @throws IssuanceError when the operator's organization is not that cosigner or lost its
 * accreditation; DB errors.
 */
export async function authorizeCosigner(
  client: PoolClient,
  actor: number,
  role: string,
  cosigners: readonly { did: string; role: string }[],
) {
  await lockHierarchy(client, actor);
  const own = new Set(await ownCosignerDids(client, actor));
  const cosigner = cosigners.find((item) => item.role === role && own.has(item.did));
  if (!cosigner)
    throw new IssuanceError(
      403,
      'RoleNotAssigned',
      `Your organization is not the TI's cosigner in role ${role}.`,
    );
  return cosigner.did;
}

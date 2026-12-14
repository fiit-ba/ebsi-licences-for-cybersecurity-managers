import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';
import { jwkAddress } from '../ebsi/runtime.ts';
import { IssuanceError } from '../issuance/claims.ts';
import type { ConsoleLedger } from '../lifecycle/console-ledger.ts';
import { ownOrganizations } from '../lifecycle/governance-access.ts';
import { managedTi } from '../lifecycle/ti-people.ts';
import type { KeyCeremonyProvider } from './kms-provider.ts';

/** A TI's A and B keys, by role. */
const purposes = { A: 'governance_role_a', B: 'governance_role_b' } as const;
/** The purpose of a TI's A or B key. */
export type GovernancePurpose = (typeof purposes)[keyof typeof purposes];

/** One of a TI's A or B keys, as its people see it. */
export interface TiGovernanceKey {
  kid: string;
  role: 'A' | 'B';
  /** active: the one that signs; pending: made, not yet the contract's; retired: no longer used. */
  state: 'active' | 'pending' | 'retired';
  address: string;
  public_jwk: unknown;
  /** Whether the TI's DID lists it for capabilityInvocation, as the contract requires; null unread. */
  listed: boolean | null;
  /** The role the contract gives it now, or '' for none; null when the contract was not read. */
  contract_role: string | null;
  created_at: Date | null;
  activated_at: Date | null;
  retired_at: Date | null;
}

/**
 * Make the TI's pending key that the contract has made a signer in its role the key that signs: a
 * key change the TI proposed and executed on the contract. The one it replaced is retired here, as
 * the contract retired it.
 * @param database - PostgreSQL pool.
 * @param options - The TI's organization, the key purpose and whether an address holds the role
 * on the contract now.
 * @returns The key id made active, or undefined when no pending key holds the role.
 * @throws Database or contract-read errors.
 */
export async function promoteGovernanceKey(
  database: Pool,
  options: {
    organizationId: string;
    purpose: GovernancePurpose;
    holdsRole(address: string): Promise<boolean>;
  },
) {
  const { rows } = await database.query<{ kid: string; public_jwk: unknown }>(
    `SELECT kid,public_jwk FROM issuer_signing_keys
     WHERE organization_id=$1 AND purpose=$2 AND NOT active AND retired_at IS NULL
     ORDER BY created_at DESC NULLS LAST`,
    [options.organizationId, options.purpose],
  );
  for (const row of rows) {
    if (!(await options.holdsRole(jwkAddress(row.public_jwk)))) continue;
    return transaction(database, async (client) => {
      const {
        rows: [target],
      } = await client.query(
        `SELECT kid FROM issuer_signing_keys WHERE organization_id=$1 AND kid=$2
           AND NOT active AND retired_at IS NULL FOR UPDATE`,
        [options.organizationId, row.kid],
      );
      if (!target) return undefined;
      const {
        rows: [previous],
      } = await client.query<{ kid: string }>(
        'SELECT kid FROM issuer_signing_keys WHERE organization_id=$1 AND purpose=$2 AND active FOR UPDATE',
        [options.organizationId, options.purpose],
      );
      const { at } = (await client.query<{ at: Date }>('SELECT clock_timestamp() AS at')).rows[0];
      if (previous)
        await client.query(
          'UPDATE issuer_signing_keys SET active=false,retired_at=$3 WHERE organization_id=$1 AND kid=$2',
          [options.organizationId, previous.kid, at],
        );
      await client.query(
        'UPDATE issuer_signing_keys SET active=true,activated_at=$3 WHERE organization_id=$1 AND kid=$2',
        [options.organizationId, row.kid, at],
      );
      await appendAudit(client, {
        event: 'key.activated',
        organizationId: options.organizationId,
        detail: { kid: row.kid, purpose: options.purpose, previous_kid: previous?.kid ?? null },
      });
      return row.kid;
    });
  }
  return undefined;
}

/**
 * A TI's A and B keys, managed by the TI's own account: it makes a new key in KMS, lists it in its
 * DID document with its own wallet, and proposes on the contract that the key replace the one in
 * its role. Once the contract executes the change, the new key signs and the old one is retired.
 * No private key leaves KMS, and none is brought in.
 * @param database - PostgreSQL pool.
 * @param options - The key ceremony (KMS key creation) and the TI's governance contract.
 * @returns List, create and discard operations, each for the operator's own TI.
 */
export function tiGovernanceKeys(
  database: Pool,
  options: {
    ceremony?: KeyCeremonyProvider<GovernancePurpose>;
    ledgerOf?(organizationId: string): Promise<ConsoleLedger>;
  },
) {
  /**
   * The TI the operator acts for: the one it registered, or the one whose member it is.
   * @param actor - Current authenticated account ID.
   * @returns The TI's organization id, DID and name, and whether the operator manages it.
   * @throws IssuanceError for an operator of no TI; DB errors.
   */
  async function ownTi(actor: number) {
    const {
      rows: [ti],
    } = await database.query<{ id: string; did: string | null; name: string; manager: boolean }>(
      `SELECT o.id,o.did,o.name,o.account_id=$1 AS manager FROM accredited_organizations o
       WHERE o.kind='ti' AND o.id IN (${ownOrganizations})
         AND (o.revoked_at IS NULL OR o.revoked_at>statement_timestamp())
       ORDER BY o.account_id=$1 DESC, o.selected_at DESC LIMIT 1`,
      [actor],
    );
    if (!ti)
      throw new IssuanceError(403, 'NotTiManager', "Only a TI's own people see its A and B keys.");
    return ti;
  }

  /**
   * The TI's A and B keys from the database, newest first within each role.
   * @param organizationId - The TI's organization.
   * @returns Stored keys.
   * @throws Database errors.
   */
  async function stored(organizationId: string) {
    const { rows } = await database.query(
      `SELECT kid,purpose,public_jwk,active,created_at,activated_at,retired_at
       FROM issuer_signing_keys WHERE organization_id=$1 AND purpose=ANY($2::text[])
       ORDER BY purpose, active DESC, retired_at IS NOT NULL, created_at DESC NULLS LAST`,
      [organizationId, Object.values(purposes)],
    );
    return rows;
  }

  /**
   * The TI's A and B keys: which signs, which waits to replace it, and what the TI's DID document
   * and the contract say of each. A key the contract has made the TI's signer is made the one that
   * signs here first.
   * @param actor - One of the TI's people.
   * @returns The TI, whether the operator manages it, its keys and the contract read.
   * @throws IssuanceError for an operator of no TI; DB errors. Contract outages are reported.
   */
  async function list(actor: number) {
    const ti = await ownTi(actor);
    let ledger: ConsoleLedger | undefined;
    let contractError = '';
    let signers: { address: string; role: string; live?: boolean }[] | undefined;
    try {
      ledger = ti.did ? await options.ledgerOf?.(ti.id) : undefined;
      if (ledger) signers = (await ledger.configuration(ti.did!)).signers;
    } catch (error) {
      contractError = error instanceof Error ? error.message : String(error);
    }
    const roleOn = (address: string) =>
      signers?.find(
        (signer) => signer.live !== false && signer.address.toLowerCase() === address.toLowerCase(),
      )?.role ?? '';
    if (signers)
      for (const [role, purpose] of Object.entries(purposes))
        await promoteGovernanceKey(database, {
          organizationId: ti.id,
          purpose,
          holdsRole: async (address) => roleOn(address) === role,
        });
    const keys: TiGovernanceKey[] = [];
    for (const row of await stored(ti.id)) {
      const address = jwkAddress(row.public_jwk);
      let listed: boolean | null = null;
      if (ledger && ti.did && !row.retired_at)
        listed = await ledger.controls(ti.did, address).catch(() => null);
      keys.push({
        kid: row.kid,
        role: row.purpose === purposes.A ? 'A' : 'B',
        state: row.active ? 'active' : row.retired_at ? 'retired' : 'pending',
        address,
        public_jwk: row.public_jwk,
        listed,
        contract_role: signers ? roleOn(address) : null,
        created_at: row.created_at,
        activated_at: row.activated_at,
        retired_at: row.retired_at,
      });
    }
    return {
      ti: { did: ti.did, name: ti.name },
      manager: ti.manager,
      contract: ledger?.contract ?? '',
      contract_error: contractError,
      can_create: Boolean(options.ceremony),
      keys,
    };
  }

  return {
    list,
    /**
     * Make a new A or B key for the TI in KMS, waiting to replace the one in its role. A key of the
     * role that still waits is returned instead of a second one.
     * @param actor - The TI's own account.
     * @param input - role: A or B.
     * @returns The new (or waiting) key, with its address and public key for the DID document.
     * @throws IssuanceError without KMS, for an invalid role, a TI without a DID or a creation
     * whose result is unknown; KMS and DB errors.
     */
    async create(actor: number, input: Record<string, unknown>) {
      const role = typeof input.role === 'string' ? input.role.trim().toUpperCase() : '';
      if (role !== 'A' && role !== 'B')
        throw new IssuanceError(400, 'InvalidFields', 'Give role A or B.');
      const purpose = purposes[role];
      const ceremony = options.ceremony;
      if (!ceremony)
        throw new IssuanceError(
          503,
          'KmsUnavailable',
          'This installation has no KMS to make keys in.',
        );
      // Plan the creation, or find the one already made or under way.
      const intent = await transaction(database, async (client: PoolClient) => {
        const ti = await managedTi(client, actor, true);
        if (!ti.did)
          throw new IssuanceError(409, 'IdentityRequired', 'The TI has no DID bound yet.');
        await client.query('SELECT pg_advisory_xact_lock(780264157,hashtext($1))', [
          ti.id + purpose,
        ]);
        const waiting = (
          await client.query(
            `SELECT kid FROM issuer_signing_keys WHERE organization_id=$1 AND purpose=$2
             AND NOT active AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1`,
            [ti.id, purpose],
          )
        ).rows[0];
        if (waiting) return { ti, kid: waiting.kid as string };
        // One the console started: onboarding's own requests are recorded apart.
        const started = (
          await client.query(
            `SELECT p.request_id,p.phase,p.kms_key_id FROM signing_key_provisions p
             WHERE p.organization_id=$1 AND p.purpose=$2 AND p.phase<>'prepared'
               AND NOT EXISTS (SELECT 1 FROM organization_key_requests r WHERE r.request_id=p.request_id)
             ORDER BY p.requested_at DESC LIMIT 1 FOR UPDATE OF p`,
            [ti.id, purpose],
          )
        ).rows[0];
        if (started?.phase === 'started' && !started.kms_key_id)
          throw new IssuanceError(
            409,
            'KeyCreationUncertain',
            'An earlier key creation did not report its result. An administrator recovers it before another key is made.',
          );
        if (started)
          return { ti, request: started.request_id as string, keyId: started.kms_key_id };
        const request = randomUUID();
        await client.query(
          `INSERT INTO signing_key_provisions(request_id,organization_id,purpose,requested_by,phase,started_at)
           VALUES ($1,$2,$3,$4,'started',clock_timestamp())`,
          [request, ti.id, purpose, actor],
        );
        await appendAudit(client, {
          event: 'key.creation_started',
          actor,
          organizationId: ti.id,
          detail: { request_id: request, purpose },
        });
        return { ti, request, keyId: null as string | null };
      });
      if (!intent.kid) {
        let keyId = intent.keyId;
        if (!keyId) {
          keyId = await ceremony.create(purpose, intent.request!);
          await database.query(
            'UPDATE signing_key_provisions SET kms_key_id=$2 WHERE request_id=$1',
            [intent.request, keyId],
          );
        }
        const material = await ceremony.inspect(keyId, purpose);
        const kid = intent.ti.did + '#' + material.thumbprint;
        await transaction(database, async (client: PoolClient) => {
          const inserted = await client.query(
            `INSERT INTO issuer_signing_keys(organization_id,kid,kms_key_id,public_jwk,purpose)
             VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
            [intent.ti.id, kid, material.keyId, JSON.stringify(material.publicJwk), purpose],
          );
          if (!inserted.rowCount)
            throw new IssuanceError(
              409,
              'KeyAlreadyAssigned',
              'This KMS key already belongs to another organization or purpose.',
            );
          await client.query(
            `UPDATE signing_key_provisions SET phase='prepared',kms_key_id=$2,kid=$3,prepared_at=clock_timestamp()
             WHERE request_id=$1`,
            [intent.request, material.keyId, kid],
          );
          await appendAudit(client, {
            event: 'key.prepared',
            actor,
            organizationId: intent.ti.id,
            detail: { kid, purpose },
          });
          await appendAudit(client, {
            event: 'key.creation_completed',
            actor,
            organizationId: intent.ti.id,
            detail: { request_id: intent.request, purpose, kid },
          });
        });
      }
      return list(actor);
    },
    /**
     * Discard a key that waits and that the contract has not made the TI's: it is retired here
     * and never signs. KMS keeps it; nothing is deleted.
     * @param actor - The TI's own account.
     * @param input - kid of the waiting key.
     * @returns The TI's keys.
     * @throws IssuanceError for a key that is not waiting or already holds a role; DB errors.
     */
    async discard(actor: number, input: Record<string, unknown>) {
      const kid = typeof input.kid === 'string' ? input.kid : '';
      const listing = await list(actor);
      if (!listing.manager)
        throw new IssuanceError(
          403,
          'NotTiManager',
          "Only the account a TI registered with manages the TI's keys.",
        );
      const key = listing.keys.find((candidate) => candidate.kid === kid);
      if (!key || key.state !== 'pending')
        throw new IssuanceError(404, 'UnknownKey', 'No waiting key of the TI has this id.');
      if (key.contract_role)
        throw new IssuanceError(
          409,
          'KeyInUse',
          'The contract already gives this key a role; it is the one that signs.',
        );
      await transaction(database, async (client: PoolClient) => {
        const ti = await managedTi(client, actor, true);
        const retired = await client.query(
          `UPDATE issuer_signing_keys SET retired_at=clock_timestamp()
           WHERE organization_id=$1 AND kid=$2 AND NOT active AND retired_at IS NULL
             AND purpose=ANY($3::text[])`,
          [ti.id, kid, Object.values(purposes)],
        );
        if (!retired.rowCount)
          throw new IssuanceError(404, 'UnknownKey', 'No waiting key of the TI has this id.');
        await appendAudit(client, {
          event: 'key.retired',
          actor,
          organizationId: ti.id,
          detail: { kid, purpose: key.role === 'A' ? purposes.A : purposes.B },
        });
      });
      return list(actor);
    },
  };
}

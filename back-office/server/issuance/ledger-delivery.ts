import { GovernanceUnavailable } from '../lifecycle/governance.ts';
import { OwnSignerRefused } from '../lifecycle/own-signer.ts';
import { enqueueAfterCommit } from '../background/queue.ts';
import type { Pool, PoolClient } from 'pg';
import type { LicenceLedger, LedgerRegistration } from './types.ts';
import type { Protection } from './protection.ts';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';

/**
 * Open the revocation that brings the record of a licence revoked before it was collected to its
 * standing: the same decision, its two approvers and its reason commitment, now as a governance
 * case. It goes through the contract's quorum, timelock and veto like any other; until it
 * executes the record reads suspended.
 * @param client - The registration's transaction.
 * @param licence - The licence just registered.
 * @returns Completion; nothing when no local revocation decision is on record.
 * @throws Database errors.
 */
async function openLedgerRevocation(
  client: PoolClient,
  licence: { id: string; credential_id: string },
) {
  const {
    rows: [decision],
  } = await client.query(
    `SELECT reason_code,reason_note,reason_salt,reason_hash,proposed_by,decided_by
     FROM licence_status_proposals WHERE licence_id=$1 AND action='revoke' AND applied_at IS NOT NULL
     ORDER BY applied_at DESC LIMIT 1`,
    [licence.id],
  );
  if (!decision) {
    console.error(`No revocation decision on record for ${licence.credential_id}.`);
    return;
  }
  const {
    rows: [opened],
  } = await client.query(
    `INSERT INTO licence_status_proposals
       (licence_id,action,initial_standing,reason_code,reason_note,reason_salt,reason_hash,
        proposed_by,requires_governance,decision,decided_by,decided_at)
     VALUES ($1,'revoke','suspended',$2,$3,$4,$5,$6,true,'approved',$7,statement_timestamp())
     ON CONFLICT DO NOTHING RETURNING id`,
    [
      licence.id,
      decision.reason_code,
      decision.reason_note,
      decision.reason_salt,
      decision.reason_hash,
      decision.proposed_by,
      decision.decided_by,
    ],
  );
  if (!opened) return;
  await appendAudit(client, {
    event: 'status.change_proposed',
    credentialId: licence.credential_id,
    proposalId: opened.id,
    detail: {
      action: 'revoke',
      from_state: 'suspended',
      reason_code: decision.reason_code,
      emergency: false,
      reason_hash: decision.reason_hash.toString('hex'),
    },
  });
  enqueueAfterCommit(client, { operation: 'submit-governance-proposal', proposalId: opened.id });
}

/**
 * Deliver collected licence registrations through retryable background delivery.
 * @param database - PostgreSQL pool.
 * @param ledger - Exact-registration licence registry adapter.
 * @param protection - Field protection, unused since records carry no salted commitment.
 * @returns A bounded worker; provider failures remain pending for the next sweep.
 */
export function postgresIssuanceLedgerDelivery(
  database: Pool,
  ledger: Pick<LicenceLedger, 'ensureRegistered'>,
  protection?: Protection,
) {
  void protection;
  /**
   * Reconcile up to 48 collected registrations, serializing overlapping workers on each licence.
   * @param licenceId - Optional concrete collected licence, bypassing unrelated backlog.
   * @returns The number confirmed in this sweep.
   * @throws Database errors if reading or recording delivery cannot complete.
   * @remarks Uncollected offers never reach the ledger. A lost acknowledgement retries the same issued ID, dates and credential hash.
   */
  async function deliverRegistrations(licenceId?: string) {
    let failure: unknown;
    const { rows } = await database.query(
      `SELECT c.id FROM registered_licences c
      JOIN credential_tokens t ON t.licence_id=c.id AND t.redeemed_at IS NOT NULL
      WHERE c.registered_id IS NOT NULL AND c.ledger_registered_at IS NULL AND c.credential_hash IS NOT NULL
        AND ($1::uuid IS NULL OR c.id=$1)
      ORDER BY c.ledger_observed_at NULLS FIRST,c.id LIMIT 48`,
      [licenceId ?? null],
    );
    let confirmed = 0;
    for (const candidate of rows)
      confirmed += await transaction(database, async (client) => {
        const {
          rows: [licence],
        } = await client.query(
          `SELECT c.* FROM registered_licences c
        JOIN credential_tokens t ON t.licence_id=c.id AND t.redeemed_at IS NOT NULL
        WHERE c.id=$1 AND c.registered_id IS NOT NULL AND c.ledger_registered_at IS NULL AND c.credential_hash IS NOT NULL
        FOR UPDATE OF c SKIP LOCKED`,
          [candidate.id],
        );
        if (!licence) return 0;
        let providerAttempt = false;
        try {
          const record: LedgerRegistration = {
            id: licence.credential_id,
            issuer: licence.issuer_did,
            organizationId: licence.issuer_id,
            statusKey: '0x' + licence.status_key.toString('hex'),
            credentialHash: '0x' + licence.credential_hash.toString('hex'),
            validFrom: Math.floor(+licence.valid_from / 1000),
            validUntil: Math.floor(+licence.valid_until / 1000),
            // No record starts revoked: a licence revoked before collection starts suspended.
            standing: licence.local_standing === 'revoked' ? 'suspended' : licence.local_standing,
          };
          providerAttempt = true;
          await ledger.ensureRegistered(record);
        } catch (error) {
          failure =
            providerAttempt && !(error instanceof OwnSignerRefused)
              ? new GovernanceUnavailable()
              : error;
          await client.query(
            "UPDATE registered_licences SET ledger_standing='unknown',ledger_observed_at=clock_timestamp() WHERE id=$1",
            [licence.id],
          );
          return 0;
        }
        // A licence revoked before it was collected starts suspended on the registry: no record
        // starts revoked, and the revocation follows through the quorum (below).
        await client.query(
          `UPDATE registered_licences SET ledger_registered_at=clock_timestamp(),
            ledger_standing=CASE WHEN local_standing='revoked' THEN 'suspended' ELSE local_standing END,
            ledger_observed_at=clock_timestamp() WHERE id=$1`,
          [licence.id],
        );
        if (licence.local_standing === 'revoked') await openLedgerRevocation(client, licence);
        if (licence.local_standing === 'suspended' || licence.local_standing === 'revoked')
          await client.query(
            'UPDATE licence_emergency_suspensions SET applied_at=clock_timestamp() WHERE licence_id=$1 AND applied_at IS NULL',
            [licence.id],
          );
        await appendAudit(client, {
          event: 'licence.ledger_registered',
          credentialId: licence.credential_id,
          organizationId: licence.issuer_id,
          detail: { status_key: '0x' + licence.status_key.toString('hex') },
        });
        return 1;
      });
    if (licenceId && failure) throw failure;
    return confirmed;
  }
  return deliverRegistrations;
}

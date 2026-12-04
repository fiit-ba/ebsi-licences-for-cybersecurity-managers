import { GovernanceUnavailable } from '../lifecycle/governance.ts';
import { OwnSignerRefused } from '../lifecycle/own-signer.ts';
import { enqueueAfterCommit } from '../background/queue.ts';
import type { Pool, PoolClient } from 'pg';
import type { CertificateLedger, LedgerRegistration } from './types.ts';
import type { Protection } from './protection.ts';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';

/**
 * Open the revocation that brings the record of a licence revoked before it was collected to its
 * standing: the same decision, its two approvers and its reason commitment, now as a governance
 * case. It goes through the contract's quorum, timelock and veto like any other; until it
 * executes the record reads suspended.
 * @param client - The registration's transaction.
 * @param certificate - The licence just registered.
 * @returns Completion; nothing when no local revocation decision is on record.
 * @throws Database errors.
 */
async function openLedgerRevocation(
  client: PoolClient,
  certificate: { id: string; credential_id: string },
) {
  const {
    rows: [decision],
  } = await client.query(
    `SELECT reason_code,reason_note,reason_salt,reason_hash,proposed_by,decided_by
     FROM licence_status_proposals WHERE licence_id=$1 AND action='revoke' AND applied_at IS NOT NULL
     ORDER BY applied_at DESC LIMIT 1`,
    [certificate.id],
  );
  if (!decision) {
    console.error(`No revocation decision on record for ${certificate.credential_id}.`);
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
      certificate.id,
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
    credentialId: certificate.credential_id,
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
 * Deliver collected certificate registrations through retryable background delivery.
 * @param database - PostgreSQL pool.
 * @param ledger - Exact-registration certificate registry adapter.
 * @param protection - Field protection, unused since records carry no salted commitment.
 * @returns A bounded worker; provider failures remain pending for the next sweep.
 */
export function postgresIssuanceLedgerDelivery(
  database: Pool,
  ledger: Pick<CertificateLedger, 'ensureRegistered'>,
  protection?: Protection,
) {
  void protection;
  /**
   * Reconcile up to 48 collected registrations, serializing overlapping workers on each certificate.
   * @param certificateId - Optional concrete collected certificate, bypassing unrelated backlog.
   * @returns The number confirmed in this sweep.
   * @throws Database errors if reading or recording delivery cannot complete.
   * @remarks Uncollected offers never reach the ledger. A lost acknowledgement retries the same issued ID, dates and credential hash.
   */
  async function deliverRegistrations(certificateId?: string) {
    let failure: unknown;
    const { rows } = await database.query(
      `SELECT c.id FROM registered_licences c
      JOIN credential_tokens t ON t.licence_id=c.id AND t.redeemed_at IS NOT NULL
      WHERE c.registered_id IS NOT NULL AND c.ledger_registered_at IS NULL AND c.credential_hash IS NOT NULL
        AND ($1::uuid IS NULL OR c.id=$1)
      ORDER BY c.ledger_observed_at NULLS FIRST,c.id LIMIT 48`,
      [certificateId ?? null],
    );
    let confirmed = 0;
    for (const candidate of rows)
      confirmed += await transaction(database, async (client) => {
        const {
          rows: [certificate],
        } = await client.query(
          `SELECT c.* FROM registered_licences c
        JOIN credential_tokens t ON t.licence_id=c.id AND t.redeemed_at IS NOT NULL
        WHERE c.id=$1 AND c.registered_id IS NOT NULL AND c.ledger_registered_at IS NULL AND c.credential_hash IS NOT NULL
        FOR UPDATE OF c SKIP LOCKED`,
          [candidate.id],
        );
        if (!certificate) return 0;
        let providerAttempt = false;
        try {
          const record: LedgerRegistration = {
            id: certificate.credential_id,
            issuer: certificate.issuer_did,
            organizationId: certificate.issuer_id,
            statusKey: '0x' + certificate.status_key.toString('hex'),
            credentialHash: '0x' + certificate.credential_hash.toString('hex'),
            validFrom: Math.floor(+certificate.valid_from / 1000),
            validUntil: Math.floor(+certificate.valid_until / 1000),
            // No record starts revoked: a licence revoked before collection starts suspended.
            standing:
              certificate.local_standing === 'revoked' ? 'suspended' : certificate.local_standing,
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
            [certificate.id],
          );
          return 0;
        }
        // A licence revoked before it was collected starts suspended on the registry: no record
        // starts revoked, and the revocation follows through the quorum (below).
        await client.query(
          `UPDATE registered_licences SET ledger_registered_at=clock_timestamp(),
            ledger_standing=CASE WHEN local_standing='revoked' THEN 'suspended' ELSE local_standing END,
            ledger_observed_at=clock_timestamp() WHERE id=$1`,
          [certificate.id],
        );
        if (certificate.local_standing === 'revoked')
          await openLedgerRevocation(client, certificate);
        if (certificate.local_standing === 'suspended' || certificate.local_standing === 'revoked')
          await client.query(
            'UPDATE licence_emergency_suspensions SET applied_at=clock_timestamp() WHERE licence_id=$1 AND applied_at IS NULL',
            [certificate.id],
          );
        await appendAudit(client, {
          event: 'licence.ledger_registered',
          credentialId: certificate.credential_id,
          organizationId: certificate.issuer_id,
          detail: { status_key: '0x' + certificate.status_key.toString('hex') },
        });
        return 1;
      });
    if (certificateId && failure) throw failure;
    return confirmed;
  }
  return deliverRegistrations;
}

import type { PoolClient } from 'pg';
import { anchorDecision } from '../audit/decisions.ts';
import type { Protection } from '../issuance/protection.ts';
import type { StatusAction } from '../../shared/certificate-status.ts';
import { raiseAlert } from './alerts.ts';

/** The standing each decision gives a licence. */
export const standingAfter: Record<StatusAction, 'active' | 'suspended' | 'revoked'> = {
  suspend: 'suspended',
  revoke: 'revoked',
  reinstate: 'active',
};

/** A status case with its licence, as the delivery jobs read it (`applied_at` already recorded). */
export interface ExecutedCase {
  id: string;
  licence_id: string;
  credential_id: string;
  action: StatusAction;
  /** The licence's standing here before the decision. */
  registry_state: string;
  proposed_by: number;
  decision: 'approved' | 'rejected' | null;
  decided_by: number | null;
  reason_code: string;
  reason_hash: Buffer;
}

/**
 * Give a licence the standing a decision executed on the ledger gave it there.
 * @param client - Transaction holding the licence's and the case's locks.
 * @param record - The executed case.
 * @returns Completion.
 * @throws Database errors.
 * @remarks A later decision may already have changed the standing again, so the last observation is
 * dropped and the ledger reader takes a new one.
 */
export async function adoptExecution(client: PoolClient, record: ExecutedCase) {
  await client.query(
    `UPDATE registered_licences SET local_standing = $2, ledger_standing = NULL,
       ledger_observed_at = NULL, ledger_observation_invalidated_at = clock_timestamp() WHERE id = $1`,
    [record.licence_id, standingAfter[record.action]],
  );
  if (record.action !== 'suspend')
    await client.query(
      'UPDATE licence_emergency_suspensions SET applied_at=clock_timestamp() WHERE licence_id=$1 AND applied_at IS NULL',
      [record.licence_id],
    );
}

/**
 * Anchor the evidence of a decision executed on the ledger. One that the contract's quorum executed
 * without this back-office's second approval names no approver.
 * @param client - The same transaction.
 * @param protection - Encryption of the private snapshot.
 * @param record - The executed case.
 * @param execution - The proposal's number on the contract and the opened reason note.
 * @returns Completion.
 * @throws Encryption or database errors.
 */
export async function anchorExecution(
  client: PoolClient,
  protection: Protection,
  record: ExecutedCase,
  execution: { onchainId: string; note: string },
) {
  const approver = record.decision === 'approved' ? record.decided_by : null;
  const {
    rows: [people],
  } = await client.query(
    `SELECT applied_at, (SELECT username FROM operator_accounts WHERE id=$2) AS proposed_by,
       (SELECT username FROM operator_accounts WHERE id=$3) AS approved_by
     FROM licence_status_proposals WHERE id=$1`,
    [record.id, record.proposed_by, approver],
  );
  await anchorDecision(client, protection, {
    kind: 'status_change',
    certificate: record.licence_id,
    credentialId: record.credential_id,
    proposal: record.id,
    decision: {
      certificate: record.licence_id,
      credential_id: record.credential_id,
      proposal: record.id,
      action: record.action,
      from_state: record.registry_state,
      to_state: standingAfter[record.action],
      proposed_by: people.proposed_by,
      approved_by: people.approved_by,
      reason_code: record.reason_code,
      reason_note: execution.note,
      reason_hash: record.reason_hash.toString('hex'),
      onchain_proposal_id: execution.onchainId,
      decided_at: people.applied_at,
    },
  });
}

/**
 * Tell the TI that the contract's quorum executed a decision its own people had not approved, or
 * had stopped. The contract counts roles, so a TI key and the supervisory authority's may decide
 * together, and any signer may execute.
 * @param client - The same transaction.
 * @param execution - The case's licence and TI, and the proposal.
 * @returns Completion.
 * @throws Database errors.
 */
export async function alertExecution(
  client: PoolClient,
  execution: {
    organizationId: string;
    contract: string;
    onchainId: string;
    action: StatusAction;
    credentialId: string;
    /** Whether it was rejected or withdrawn here, too late to stop it. */
    stopped: boolean;
  },
) {
  await raiseAlert(client, {
    kind: 'case_executed',
    subject: `${execution.contract}:status:${execution.onchainId}`,
    organizationId: execution.organizationId,
    audience: ['ti'],
    detail: {
      action: execution.action,
      credential_id: execution.credentialId,
      onchain_proposal_id: execution.onchainId,
      contract: execution.contract,
      stopped: execution.stopped,
    },
  });
}

import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { enqueueAfterCommit } from '../background/queue.ts';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';
import { IssuanceError } from '../issuance/claims.ts';
import type { Protection } from '../issuance/protection.ts';
import { lockStatusManager } from './access.ts';
import { openReason, storeReason } from './reason-storage.ts';
import { lifecycleIdentifier } from './refusal.ts';

/** Why a decision is put to the governance contract again. */
export type ReopenCause = 'follow_up_expired' | 'orphan_closed' | 'reopened_by_operator';

/** The ended case a decision is taken again from. */
export interface EndedCase {
  id: string;
  licence_id: string;
  credential_id: string;
  action: string;
  initial_standing: string;
  reason_code: string;
  reason_note: string;
  reason_salt: Buffer;
  reason_hash: Buffer;
  proposed_by: number;
  decided_by: number | null;
  onchain_proposal_id?: string | null;
}

/**
 * Put a decision whose proposal ended on chain without being refused to the contract again: the
 * same action, reason, proposer and approver (a case still awaiting its second person's approval
 * stays awaiting it), as a new case that the worker proposes, signs and executes like any other,
 * through the quorum, the timelock and the veto.
 *
 * The reason gets a new salt, so a new commitment: the delivery finds a case's proposal by its
 * commitment, and would otherwise find the ended one.
 * @param client - The transaction that closed the ended case.
 * @param protection - Field protection for the reason.
 * @param ended - The ended case.
 * @param cause - Why it is taken again.
 * @param actor - The operator who asked, when one did.
 * @returns The new case's id, or undefined when the licence already has an open case.
 * @throws Error for a reason that no longer matches its commitment; database errors.
 */
export async function reopenCase(
  client: PoolClient,
  protection: Protection | undefined,
  ended: EndedCase,
  cause: ReopenCause,
  actor?: number,
) {
  const reason = await openReason(ended, protection);
  const stored = await storeReason(reason.code, reason.note, randomBytes(32), protection);
  const {
    rows: [opened],
  } = await client.query<{ id: string }>(
    `INSERT INTO licence_status_proposals
       (licence_id, action, initial_standing, reason_code, reason_note, reason_salt, reason_hash,
        proposed_by, requires_governance, decision, decided_by, decided_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,CASE WHEN $9::integer IS NOT NULL THEN 'approved' END,
       $9::integer,CASE WHEN $9::integer IS NOT NULL THEN statement_timestamp() END)
     ON CONFLICT DO NOTHING RETURNING id`,
    [
      ended.licence_id,
      ended.action,
      ended.initial_standing,
      stored.reason_code,
      stored.reason_note,
      stored.reason_salt,
      stored.reason_hash,
      ended.proposed_by,
      ended.decided_by,
    ],
  );
  if (!opened) return undefined;
  await appendAudit(client, {
    event: 'governance.reproposed',
    actor,
    credentialId: ended.credential_id,
    proposalId: opened.id,
    detail: {
      previous_proposal: ended.id,
      cause,
      action: ended.action,
      onchain_proposal_id: ended.onchain_proposal_id ?? null,
      reason_hash: stored.reason_hash.toString('hex'),
    },
  });
  enqueueAfterCommit(client, { operation: 'submit-governance-proposal', proposalId: opened.id });
  return opened.id;
}

/**
 * Let a status manager put a stopped ledger revocation to the contract again: the follow-up
 * revocation of a licence revoked before it was collected, whose proposal was vetoed (one that
 * lapsed is put again by the delivery itself). Until a revocation executes, the record on the
 * ledger stays suspended while the licence is revoked here.
 * @param database - PostgreSQL pool.
 * @param protection - Field protection for the reason.
 * @returns The reopen operation.
 */
export function postgresLedgerRevocation(database: Pool, protection?: Protection) {
  return {
    /**
     * Open the stopped revocation again, with its decision's reason.
     * @param actor - A status manager.
     * @param input - `credential_id`.
     * @returns The new case.
     * @throws IssuanceError for a licence whose ledger revocation is not stopped; database errors.
     */
    async reopen(actor: number, input: Record<string, unknown>) {
      const credentialId = lifecycleIdentifier(input.credential_id);
      return transaction(database, async (client) => {
        const {
          rows: [licence],
        } = await client.query(
          'SELECT id, issuer_id FROM registered_licences WHERE credential_id=$1 OR registered_id=$1',
          [credentialId],
        );
        if (!licence) throw new IssuanceError(404, 'UnknownCertificate', 'Unknown certificate.');
        await lockStatusManager(client, actor, licence.issuer_id);
        const {
          rows: [ended],
        } = await client.query(
          `SELECT p.*, c.credential_id FROM registered_licences c
           JOIN licence_status_proposals p ON p.licence_id = c.id
           WHERE c.id = $1 AND c.local_standing = 'revoked' AND c.ledger_registered_at IS NOT NULL
             AND p.action = 'revoke' AND p.requires_governance AND p.closed_at IS NOT NULL
             AND p.decision = 'approved'
             AND NOT EXISTS (SELECT 1 FROM licence_status_proposals other WHERE other.licence_id = c.id
               AND other.applied_at IS NULL AND other.closed_at IS NULL
               AND other.decision IS DISTINCT FROM 'rejected')
             AND NOT EXISTS (SELECT 1 FROM licence_status_proposals done WHERE done.licence_id = c.id
               AND done.action = 'revoke' AND done.requires_governance AND done.applied_at IS NOT NULL)
           ORDER BY p.closed_at DESC LIMIT 1 FOR UPDATE OF c`,
          [licence.id],
        );
        if (!ended)
          throw new IssuanceError(
            409,
            'NotStopped',
            "The certificate's revocation on the ledger is not stopped.",
          );
        const id = await reopenCase(client, protection, ended, 'reopened_by_operator', actor);
        if (!id) throw new IssuanceError(409, 'ProposalOpen', 'The certificate has an open case.');
        return { proposal_id: id, action: 'revoke', credential_id: ended.credential_id };
      });
    },
  };
}

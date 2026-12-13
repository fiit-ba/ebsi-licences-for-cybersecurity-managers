import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { maxReasonCharacters } from '../../shared/licence-status.ts';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';
import { IssuanceError } from '../issuance/claims.ts';
import type { Protection } from '../issuance/protection.ts';
import { lockIssuerChain } from './access.ts';
import { raiseAlert } from './alerts.ts';
import { lifecycleIdentifier } from './refusal.ts';
import { openReason, storeReason } from './reason-storage.ts';
import { statusActions, statusReason, type postgresStatusProposals } from './proposals.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The supervisory authority's requests to a TI.
 *
 * The supervisory authority signs and vetoes in role C, but cannot open a decision on chain: only
 * a TI's own keys propose (§10, §16 of the audit). Instead it asks the TI here. The TI's status
 * manager opens a case from the request (the four-eyes approval and the contract's quorum follow,
 * where the supervisory authority signs it or vetoes it), or declines it with a note. Both sides
 * are told by an alert.
 * @param database - PostgreSQL pool.
 * @param options - The status proposals the TI opens cases with, and field protection.
 * @returns Create, list, open and decline operations.
 */
export function postgresSupervisorRequests(
  database: Pool,
  options: {
    proposals: Pick<ReturnType<typeof postgresStatusProposals>, 'propose'>;
    protection?: Protection;
  },
) {
  /**
   * Require the RootTAO's operator, the supervisory authority here.
   * @param client - Connection.
   * @param actor - Account.
   * @returns Completion.
   * @throws IssuanceError for anyone else.
   */
  async function requireSupervisor(client: Pick<PoolClient, 'query'>, actor: number) {
    const { rowCount } = await client.query(
      `SELECT 1 FROM operator_accounts a JOIN operator_roles r ON r.account_id = a.id
       JOIN accredited_organizations owner ON owner.account_id = a.id
       WHERE a.id = $1 AND a.active AND r.role = 'plr_rtao' AND owner.kind = 'rtao'
         AND owner.revoked_at IS NULL`,
      [actor],
    );
    if (!rowCount)
      throw new IssuanceError(
        403,
        'NotSupervisor',
        'Only the supervisory authority asks a TI to decide.',
      );
  }

  /**
   * Require a status manager, who answers for the TI (lifecycle authority is registry-wide; a
   * TI's or TAO's operator answers only for its own TIs).
   * @param client - Connection.
   * @param actor - Account.
   * @param issuerId - The TI the request is for.
   * @returns Completion.
   * @throws IssuanceError for anyone else.
   */
  async function requireAnswerer(
    client: Pick<PoolClient, 'query'>,
    actor: number,
    issuerId: string,
  ) {
    const { rowCount } = await client.query(
      `SELECT 1 FROM operator_accounts a JOIN operator_roles r ON r.account_id = a.id
       LEFT JOIN accredited_organizations owner ON owner.account_id = a.id
       JOIN accredited_organizations ti ON ti.id = $2
       WHERE a.id = $1 AND a.active AND r.role = 'plr_status_manager'
         AND (owner.id IS NULL OR owner.id = ti.id OR owner.id = ti.parent_id)`,
      [actor, issuerId],
    );
    if (!rowCount)
      throw new IssuanceError(
        403,
        'RoleRequired',
        "Only the TI's status manager answers the request.",
      );
  }

  /**
   * Lock an open request.
   * @param client - Transaction.
   * @param id - Request id.
   * @returns The request with its licence.
   * @throws IssuanceError for an unknown or answered request.
   */
  async function openRequest(client: PoolClient, id: unknown) {
    if (typeof id !== 'string' || !uuid.test(id))
      throw new IssuanceError(400, 'InvalidFields', 'Name the request (request_id).');
    const {
      rows: [request],
    } = await client.query(
      `SELECT r.*, c.credential_id, c.issuer_id FROM supervisor_requests r
       JOIN registered_licences c ON c.id = r.licence_id WHERE r.id = $1 FOR UPDATE OF r`,
      [id],
    );
    if (!request) throw new IssuanceError(404, 'UnknownRequest', 'Unknown request.');
    if (request.answered_at)
      throw new IssuanceError(409, 'RequestAnswered', 'The request has been answered already.');
    return request;
  }

  return {
    /**
     * Ask the TI that issued a licence to suspend or revoke it.
     * @param actor - The supervisory authority's operator.
     * @param input - `credential_id`, `action` (suspend or revoke) and the reason.
     * @returns The request.
     * @throws IssuanceError for another operator, a reason the action does not take, a licence
     * the action cannot change, or one with an open request.
     */
    async create(actor: number, input: Record<string, unknown>) {
      const action = input.action;
      if (action !== 'suspend' && action !== 'revoke')
        throw new IssuanceError(400, 'InvalidFields', 'Ask for a suspension or a revocation.');
      const { reason, note } = statusReason(action, input);
      const credentialId = lifecycleIdentifier(input.credential_id);
      return transaction(database, async (client) => {
        await requireSupervisor(client, actor);
        const {
          rows: [licence],
        } = await client.query(
          `SELECT id, credential_id, issuer_id, local_standing FROM registered_licences
           WHERE credential_id = $1 OR registered_id = $1`,
          [credentialId],
        );
        if (!licence) throw new IssuanceError(404, 'UnknownLicence', 'Unknown licence.');
        await lockIssuerChain(client, licence.issuer_id);
        if (!statusActions(licence.local_standing).includes(action))
          throw new IssuanceError(
            409,
            'NotAllowed',
            `A ${action} does not change a ${licence.local_standing} licence.`,
          );
        const stored = await storeReason(reason, note, randomBytes(32), options.protection);
        const {
          rows: [request],
        } = await client.query<{ id: string }>(
          `INSERT INTO supervisor_requests
             (licence_id, action, reason_code, reason_note, reason_salt, reason_hash, requested_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id`,
          [
            licence.id,
            action,
            stored.reason_code,
            stored.reason_note,
            stored.reason_salt,
            stored.reason_hash,
            actor,
          ],
        );
        if (!request)
          throw new IssuanceError(
            409,
            'RequestOpen',
            'The TI has an open request for this licence.',
          );
        await appendAudit(client, {
          event: 'status.supervisor_requested',
          actor,
          credentialId: licence.credential_id,
          detail: {
            request_id: request.id,
            action,
            reason_code: reason,
            reason_hash: stored.reason_hash.toString('hex'),
          },
        });
        await raiseAlert(client, {
          kind: 'supervisor_request',
          subject: request.id,
          organizationId: licence.issuer_id,
          audience: ['ti', 'tao'],
          detail: {
            request_id: request.id,
            credential_id: licence.credential_id,
            action,
            reason_code: reason,
          },
        });
        return { request_id: request.id, action, credential_id: licence.credential_id };
      });
    },

    /**
     * The requests an operator sees: the supervisory authority and accounts without an
     * organization all, a TAO's those for its TIs, a TI's its own.
     * @param actor - Current account.
     * @returns Open requests first, then the latest answered ones, with their case's progress.
     * @throws Database errors.
     */
    async list(actor: number) {
      const { rows } = await database.query(
        `SELECT r.id AS request_id, r.action, r.reason_code, r.reason_note, r.reason_salt, r.reason_hash,
           c.credential_id, c.licence_number, ti.name AS certification_body,
           requester.username AS requested_by,
           r.requested_at, r.answered_at, answerer.username AS answered_by, r.declined, r.answer_note,
           r.proposal_id, p.decision, p.onchain_proposal_id::text, p.onchain_state, p.applied_at,
           p.closed_at,
           r.answered_at IS NULL AND EXISTS (
             SELECT 1 FROM operator_roles sm WHERE sm.account_id = $1 AND sm.role = 'plr_status_manager'
           ) AND (owner.id IS NULL OR owner.id = ti.id OR owner.id = ti.parent_id) AS can_answer
         FROM supervisor_requests r
         JOIN registered_licences c ON c.id = r.licence_id
         JOIN accredited_organizations ti ON ti.id = c.issuer_id
         JOIN operator_accounts requester ON requester.id = r.requested_by
         LEFT JOIN operator_accounts answerer ON answerer.id = r.answered_by
         LEFT JOIN licence_status_proposals p ON p.id = r.proposal_id
         LEFT JOIN accredited_organizations owner ON owner.account_id = $1
         WHERE owner.revoked_at IS NULL AND (owner.id IS NULL OR owner.kind = 'rtao'
           OR (owner.kind = 'tao' AND ti.parent_id = owner.id) OR (owner.kind = 'ti' AND ti.id = owner.id))
         ORDER BY r.answered_at IS NULL DESC, r.requested_at DESC LIMIT 100`,
        [actor],
      );
      return {
        results: await Promise.all(
          rows.map(async ({ reason_salt, reason_hash, ...row }) => ({
            ...row,
            reason_note: (
              await openReason(
                {
                  reason_code: row.reason_code,
                  reason_note: row.reason_note,
                  reason_salt,
                  reason_hash,
                },
                options.protection,
              )
            ).note,
            requested_at: row.requested_at.toISOString(),
            answered_at: row.answered_at?.toISOString() ?? null,
            applied_at: row.applied_at?.toISOString() ?? null,
            closed_at: row.closed_at?.toISOString() ?? null,
          })),
        ),
      };
    },

    /**
     * Open a case from a request: the TI's own decision now, with the request's reason, through
     * the four-eyes approval and the contract's quorum.
     * @param actor - The TI's status manager.
     * @param input - `request_id`.
     * @returns The case.
     * @throws IssuanceError for another operator, an answered request, or the case's refusal.
     */
    async open(actor: number, input: Record<string, unknown>) {
      const request = await transaction(database, async (client) => {
        const found = await openRequest(client, input.request_id);
        await requireAnswerer(client, actor, found.issuer_id);
        return found;
      });
      const reason = await openReason(request, options.protection);
      const opened = await options.proposals.propose(actor, {
        credential_id: request.credential_id,
        action: request.action,
        reason_code: reason.code,
        reason_note: reason.note,
      });
      await transaction(database, async (client) => {
        await openRequest(client, request.id);
        await client.query(
          `UPDATE supervisor_requests SET answered_by=$2, answered_at=clock_timestamp(), proposal_id=$3
           WHERE id=$1`,
          [request.id, actor, opened.proposal_id],
        );
        await appendAudit(client, {
          event: 'status.supervisor_request_answered',
          actor,
          credentialId: request.credential_id,
          proposalId: opened.proposal_id,
          detail: { request_id: request.id, declined: false, proposal: opened.proposal_id },
        });
        await raiseAlert(client, {
          kind: 'supervisor_request_answered',
          subject: request.id,
          organizationId: request.issuer_id,
          audience: ['supervisor'],
          detail: {
            request_id: request.id,
            credential_id: request.credential_id,
            action: request.action,
            declined: false,
            case: opened.proposal_id,
          },
        });
      });
      return { request_id: request.id, ...opened };
    },

    /**
     * Decline a request, saying why.
     * @param actor - The TI's status manager.
     * @param input - `request_id` and `note`.
     * @returns The answered request.
     * @throws IssuanceError for another operator, a missing note or an answered request.
     */
    async decline(actor: number, input: Record<string, unknown>) {
      const note = typeof input.note === 'string' ? input.note.trim() : '';
      if (!note || Array.from(note).length > maxReasonCharacters)
        throw new IssuanceError(400, 'InvalidFields', 'Say why, in up to 500 characters.');
      return transaction(database, async (client) => {
        const request = await openRequest(client, input.request_id);
        await requireAnswerer(client, actor, request.issuer_id);
        await client.query(
          `UPDATE supervisor_requests SET answered_by=$2, answered_at=clock_timestamp(), declined=true,
             answer_note=$3 WHERE id=$1`,
          [request.id, actor, note],
        );
        await appendAudit(client, {
          event: 'status.supervisor_request_answered',
          actor,
          credentialId: request.credential_id,
          detail: { request_id: request.id, declined: true, proposal: null },
        });
        await raiseAlert(client, {
          kind: 'supervisor_request_answered',
          subject: request.id,
          organizationId: request.issuer_id,
          audience: ['supervisor'],
          detail: {
            request_id: request.id,
            credential_id: request.credential_id,
            action: request.action,
            declined: true,
          },
        });
        return { request_id: request.id, declined: true };
      });
    },
  };
}

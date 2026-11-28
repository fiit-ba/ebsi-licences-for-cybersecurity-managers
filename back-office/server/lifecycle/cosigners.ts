import { Contract, getAddress, toUtf8Bytes, type Provider, type Signer } from 'ethers';
import type { Pool } from 'pg';
import { GOVERNANCE_ABI } from '../../shared/governance-contract.ts';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';
import { IssuanceError } from '../issuance/claims.ts';
import { governanceRoles } from './admin-policy.ts';
import { governanceFailure } from './console-governance.ts';
import type { governanceWatch } from './governance-watch.ts';
import type { TaoContracts } from './tao-contracts.ts';
import { tiIdOf } from './ti-governance.ts';

const didRegistryAbi = ['function checkController(bytes did, address account) view returns (bool)'];

/** One cosigner as the console shows it: a DID and the role letter it signs in. */
export interface CosignerEntry {
  did: string;
  role: string;
}

/**
 * Validate a cosigner list from the console.
 * @param input - Untrusted list.
 * @returns The list, roles as letters.
 * @throws IssuanceError for a malformed list.
 */
function cosignerList(input: unknown): CosignerEntry[] {
  if (!Array.isArray(input) || input.length > governanceRoles.length)
    throw new IssuanceError(
      400,
      'InvalidFields',
      'Give the cosigners as a list of DIDs and roles.',
    );
  return input.map((item) => {
    const did = typeof item?.did === 'string' ? item.did.trim() : '';
    const role = typeof item?.role === 'string' ? item.role.trim().toUpperCase() : '';
    if (!/^did:[a-z0-9]+:\S{1,200}$/.test(did) || !governanceRoles.includes(role))
      throw new IssuanceError(400, 'InvalidFields', 'Each cosigner needs a DID and a role letter.');
    return { did, role };
  });
}

/**
 * Let a TAO change the cosigners of one of its TIs, after seeing what the change ends.
 *
 * A changed list raises the TI's epoch: every open status proposal and rule change of the TI
 * ends, approved revocations included (§7 of the audit). The TAO's operator first reads that
 * list (`preview`), then confirms it: `change` sends `setCosigners` only when the counts the
 * operator confirmed are still the counts that would end.
 * @param database - PostgreSQL pool.
 * @param options - Provider, the TAO's pair and ledger key, the watcher (which knows each TI's
 * open proposals), the supervisory authority's DID and confirmations.
 * @returns Preview and change operations.
 */
export function postgresCosigners(
  database: Pool,
  options: {
    provider: Provider;
    pairOf(taoId: string): Promise<TaoContracts | undefined>;
    taoSigner(taoId: string, pair: TaoContracts): Promise<Signer>;
    watcher: Pick<ReturnType<typeof governanceWatch>, 'openBallots'>;
    supervisorDid?: string;
    confirmations?: number;
  },
) {
  /**
   * The TI, when the actor is its TAO's operator.
   * @param actor - Current account.
   * @param organizationId - The TI's organization UUID.
   * @returns The TI with its TAO and the TAO's pair.
   * @throws IssuanceError for another TAO's TI, a revoked organization or no contract.
   */
  async function tiOf(actor: number, organizationId: unknown) {
    if (
      typeof organizationId !== 'string' ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(organizationId)
    )
      throw new IssuanceError(400, 'InvalidFields', 'Name the TI (ti).');
    const {
      rows: [ti],
    } = await database.query(
      `SELECT ti.id, ti.name, ti.did, ti.governance_configured_at, tao.id AS tao_id
       FROM accredited_organizations ti JOIN accredited_organizations tao ON tao.id = ti.parent_id
       JOIN operator_accounts a ON a.id = $1 AND a.active AND tao.account_id = a.id
       JOIN operator_roles r ON r.account_id = a.id AND r.role = 'plr_tao'
       WHERE ti.id = $2 AND ti.kind = 'ti' AND ti.revoked_at IS NULL AND tao.revoked_at IS NULL`,
      [actor, organizationId],
    );
    if (!ti)
      throw new IssuanceError(403, 'NotYours', "Only the TI's TAO changes the TI's cosigners.");
    if (!ti.governance_configured_at)
      throw new IssuanceError(
        409,
        'NotConfigured',
        'The TI is not set up on its governance contract yet.',
      );
    const pair = await options.pairOf(ti.tao_id);
    if (!pair)
      throw new IssuanceError(409, 'NotConfigured', "The TI's TAO has no governance contract.");
    return { ...ti, pair, tiId: tiIdOf(ti.did) };
  }

  /**
   * The TI's cosigners now, and what a change would end.
   * @param ti - The TI.
   * @returns The current list and the open proposals and rule changes.
   */
  async function state(ti: Awaited<ReturnType<typeof tiOf>>) {
    const reader = new Contract(ti.pair.governance, GOVERNANCE_ABI, options.provider);
    const current: CosignerEntry[] = [...(await reader.getTi(ti.tiId)).cosigners].map(
      (cosigner: { did: string; role: bigint }) => ({
        did: String(cosigner.did),
        role: governanceRoles[Number(cosigner.role) - 1],
      }),
    );
    const { open, complete } = await options.watcher.openBallots(
      { governance: ti.pair.governance, block: ti.pair.block },
      ti.tiId,
    );
    const proposals = open.filter((ballot) => ballot.kind === 'status');
    const ruleChanges = open.filter((ballot) => ballot.kind === 'admin');
    return {
      ti: { id: ti.id, name: ti.name, did: ti.did },
      contract: ti.pair.governance,
      cosigners: current,
      supervisor_did: options.supervisorDid ?? '',
      ending: {
        proposals,
        rule_changes: ruleChanges,
        approved_revocations: proposals.filter(
          (ballot) => ballot.action === 'revoke' && ballot.state === 'approved',
        ).length,
      },
      // Whether the watcher has read every event: if not, the lists may miss recent proposals.
      complete,
    };
  }

  return {
    /**
     * What changing a TI's cosigners would end now.
     * @param actor - The TAO's operator.
     * @param query - `ti`: the TI's organization UUID.
     * @returns The TI, its cosigners and the proposals and rule changes a change would end.
     * @throws IssuanceError for another TAO's TI or an unavailable ledger.
     */
    async preview(actor: number, query: URLSearchParams) {
      const ti = await tiOf(actor, query.get('ti'));
      try {
        return await state(ti);
      } catch (error) {
        throw governanceFailure(error);
      }
    },
    /**
     * Change a TI's cosigners with the TAO's key, once the operator confirmed what it ends.
     * @param actor - The TAO's operator.
     * @param input - `ti`, `cosigners` (DIDs and role letters) and `confirm_ending`: the number
     * of proposals and rule changes the operator was shown.
     * @returns The transaction and what it ended.
     * @throws IssuanceError for a refused list, changed counts (`EndingChanged`, with the new
     * preview), another TAO's TI, or the contract's refusal.
     */
    async change(actor: number, input: Record<string, unknown>) {
      const ti = await tiOf(actor, input.ti);
      const cosigners = cosignerList(input.cosigners);
      const confirmed = input.confirm_ending as { proposals?: unknown; rule_changes?: unknown };
      if (
        typeof confirmed !== 'object' ||
        confirmed === null ||
        !Number.isSafeInteger(confirmed.proposals) ||
        !Number.isSafeInteger(confirmed.rule_changes)
      )
        throw new IssuanceError(
          400,
          'InvalidFields',
          'Confirm how many proposals and rule changes the change ends (confirm_ending).',
        );
      try {
        const now = await state(ti);
        // The same list again raises no epoch and ends nothing.
        const same =
          now.cosigners.length === cosigners.length &&
          now.cosigners.every((c, i) => c.did === cosigners[i].did && c.role === cosigners[i].role);
        const ending = same ? { proposals: [], rule_changes: [] } : now.ending;
        if (
          ending.proposals.length !== confirmed.proposals ||
          ending.rule_changes.length !== confirmed.rule_changes
        )
          throw new IssuanceError(
            409,
            'EndingChanged',
            'What the change ends has changed since it was shown; confirm again.',
            { preview: now },
          );
        const tao = await options.taoSigner(ti.tao_id, ti.pair);
        const reader = new Contract(ti.pair.governance, GOVERNANCE_ABI, options.provider);
        // Governance has no owner: a key the DID Registry lists for the TAO's DID (the one the
        // contract was deployed for) is the TAO.
        const didRegistry = new Contract(
          await reader.didRegistry(),
          didRegistryAbi,
          options.provider,
        );
        const taoDid = String(await reader.taoDid());
        if (!(await didRegistry.checkController(toUtf8Bytes(taoDid), await tao.getAddress())))
          throw new IssuanceError(409, 'NotTao', "The TAO's key is not listed in the TAO's DID.");
        const writer = new Contract(ti.pair.governance, GOVERNANCE_ABI, tao);
        const args = [
          ti.tiId,
          cosigners.map((c) => ({ did: c.did, role: governanceRoles.indexOf(c.role) + 1 })),
        ];
        await writer.setCosigners.staticCall(...args);
        const sent = await writer.setCosigners(...args);
        const receipt = await sent.wait(options.confirmations ?? 1, 120_000);
        if (!receipt || receipt.status !== 1)
          throw new Error('The cosigner change was not confirmed.');
        const ended = {
          proposals: ending.proposals.map((ballot) => ballot.id),
          rule_changes: ending.rule_changes.map((ballot) => ballot.id),
        };
        await transaction(database, (client) =>
          appendAudit(client, {
            event: 'organization.cosigners_changed',
            actor,
            organizationId: ti.id,
            detail: {
              ti_id: ti.tiId,
              contract: getAddress(ti.pair.governance),
              cosigners,
              ended_proposals: ended.proposals,
              ended_rule_changes: ended.rule_changes,
              transaction_hash: sent.hash,
            },
          }),
        );
        return { transaction_hash: sent.hash, cosigners, ended };
      } catch (error) {
        throw governanceFailure(error);
      }
    },
  };
}

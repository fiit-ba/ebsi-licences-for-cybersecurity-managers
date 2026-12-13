import { Contract, getAddress, type Provider, type Signer } from 'ethers';
import type { Pool } from 'pg';
import { GOVERNANCE_ABI } from '../../shared/governance-contract.ts';
import { didControl, readTiStanding, sharedKeysOf } from '../../shared/ti-standing.ts';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';
import { IssuanceError } from '../issuance/claims.ts';
import { governanceRoles } from './admin-policy.ts';
import { governanceFailure } from './console-governance.ts';
import type { governanceWatch } from './governance-watch.ts';
import type { TaoContracts } from './tao-contracts.ts';
import { tiIdOf } from './ti-governance.ts';

/** One cosigner as the console shows it: a DID and the role letter it signs in. */
export interface CosignerEntry {
  did: string;
  role: string;
}

/** An EBSI DID (did:ebsi:z…): the only kind the DID Registry the contract asks lists keys for. */
const ebsiDid = /^did:ebsi:z[0-9A-Za-z]{1,100}$/;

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
    if (!ebsiDid.test(did) || !governanceRoles.includes(role))
      throw new IssuanceError(
        400,
        'InvalidFields',
        'Each cosigner needs a DID of the form did:ebsi:z… and a role letter.',
      );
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
 *
 * The contract changes cosigners only for a TI accredited now (`TiNotActive`): a renewal its TAO
 * decided is stated there first, the reverse order would revert. It refuses a cosigner whose DID
 * lists one of the TI's keys (`CosignerSharesSignerKey`): which cosigner and which key is told.
 * @param database - PostgreSQL pool.
 * @param options - Provider, the TAO's pair and ledger key, the watcher (which knows each TI's
 * open proposals), how the TI's current accreditation is stated on the contract, the supervisory
 * authority's DID and confirmations.
 * @returns Preview and change operations.
 */
export function postgresCosigners(
  database: Pool,
  options: {
    provider: Provider;
    pairOf(taoId: string): Promise<TaoContracts | undefined>;
    taoSigner(taoId: string, pair: TaoContracts): Promise<Signer>;
    watcher: Pick<ReturnType<typeof governanceWatch>, 'openBallots'>;
    /** State the TI's current attribute and accreditation end on the contract, if they differ. */
    renew?(organizationId: string): Promise<unknown>;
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
   * The TI's cosigners now, whether they can be changed, and what a change would end.
   * @param ti - The TI.
   * @returns The current list, the TI's accreditation on the contract, the keys a cosigner's DID
   * shares with the TI or another cosigner, and the open proposals and rule changes.
   */
  async function state(ti: Awaited<ReturnType<typeof tiOf>>) {
    const standing = await readTiStanding(options.provider, ti.pair.governance, ti.tiId);
    const { open, complete } = await options.watcher.openBallots(
      { governance: ti.pair.governance, block: ti.pair.block },
      ti.tiId,
    );
    const proposals = open.filter((ballot) => ballot.kind === 'status');
    const ruleChanges = open.filter((ballot) => ballot.kind === 'admin');
    return {
      ti: { id: ti.id, name: ti.name, did: ti.did },
      contract: ti.pair.governance,
      cosigners: standing.cosigners as CosignerEntry[],
      // Without accreditation the contract changes no cosigners: a change would end revocations.
      accredited: standing.accredited,
      accreditation_loss: standing.loss,
      signers: standing.signers,
      shared_keys: standing.sharedKeys,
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
     * What changing a TI's cosigners would end now, and whether the contract would change them.
     * @param actor - The TAO's operator.
     * @param query - `ti`: the TI's organization UUID.
     * @returns The TI, its cosigners and accreditation, and the proposals and rule changes a
     * change would end.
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
     * @throws IssuanceError for a refused list, a TI without accreditation (`TiNotActive`), a
     * cosigner whose DID lists one of the TI's keys (`CosignerSharesSignerKey`, with
     * `shared_keys`), changed counts (`EndingChanged`, with the new preview), another TAO's TI, or
     * the contract's refusal.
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
        // A renewal the TAO decided goes to the contract before its cosigners do.
        await options.renew?.(ti.id);
        const now = await state(ti);
        if (!now.accredited)
          throw new IssuanceError(
            409,
            'TiNotActive',
            'The TI is not accredited on its governance contract: renew its accreditation first.',
            { accreditation_loss: now.accreditation_loss },
          );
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
        const reader = new Contract(ti.pair.governance, GOVERNANCE_ABI, options.provider);
        const control = didControl(options.provider, await reader.didRegistry());
        const shared = (await sharedKeysOf(control, ti.did, now.signers, cosigners)).filter(
          (key) => key.owner === 'ti',
        );
        if (shared.length)
          throw new IssuanceError(
            409,
            'CosignerSharesSignerKey',
            `The DID ${shared[0].cosigner} lists the TI's key ${shared[0].key}; remove the listing first.`,
            { shared_keys: shared },
          );
        // A cosigner votes with a key its DID lists: one whose DID lists none (or that the DID
        // Registry does not know) could neither sign nor veto, and the change would still end what
        // is open. A registry that cannot tell even the TI's keys is left to the contract.
        const tells = (await control.keysOf(ti.did)) !== undefined;
        // The contract counts a key valid by the chain's clock.
        const chainTime = (await options.provider.getBlock('latest'))?.timestamp ?? 0;
        for (const cosigner of cosigners) {
          if (now.cosigners.some((c) => c.did === cosigner.did)) continue;
          const keys = await control.keysOf(cosigner.did);
          if (
            (keys === undefined && tells) ||
            (keys && !keys.some((key) => key.expiresAt > chainTime))
          )
            throw new IssuanceError(
              409,
              'CosignerWithoutKey',
              `The DID Registry lists no valid key for ${cosigner.did}: nobody could sign or veto in role ${cosigner.role}.`,
              { cosigner: cosigner.did },
            );
        }
        const tao = await options.taoSigner(ti.tao_id, ti.pair);
        // Governance has no owner: a key the DID Registry lists for the TAO's DID (the one the
        // contract was deployed for) is the TAO.
        if (!(await control.controls(String(await reader.taoDid()), await tao.getAddress())))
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

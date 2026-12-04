import { enqueueCommitted } from '../background/queue.ts';
import { postgresSignatureEvidence, appendGovernanceOutcome } from '../audit/signature-evidence.ts';
import { withGovernanceSigning } from '../keys/ledger-signing.ts';
import { governanceInput } from './governance-input.ts';
import type { Pool, PoolClient } from 'pg';
import { Interface } from 'ethers';
import { GOVERNANCE_ABI } from '../../shared/governance-contract.ts';
import { transaction } from '../adapters/transaction.ts';
import { postgresAccounts } from '../identity/auth/accounts.ts';
import { IssuanceError } from '../issuance/claims.ts';
import { authorizeGovernance } from './governance-access.ts';
import {
  adminChange,
  assessAdminChange,
  checkAdminChange,
  governanceBounds,
  type AdminChange,
  type GovernanceBounds,
} from './admin-policy.ts';
import { adminCall, type ConsoleLedger } from './console-ledger.ts';
import { postgresStatusProposals } from './proposals.ts';

const voteFunctions = {
  sign: 'signProposal',
  execute: 'execute',
  cancel: 'cancelProposal',
  expire: 'expireProposal',
};
const adminFunctions = {
  sign: 'signAdminProposal',
  execute: 'executeAdminProposal',
  cancel: 'cancelAdminProposal',
  expire: 'expireAdminProposal',
};
const events = {
  propose: 'proposed',
  sign: 'signed',
  execute: 'executed',
  cancel: 'cancelled',
  expire: 'expired',
};
const abi = new Interface(GOVERNANCE_ABI);

/**
 * Validate an existing decimal on-chain proposal identifier.
 * @param input - Untrusted JSON field.
 * @returns Canonical decimal ID.
 * @throws IssuanceError for an invalid identifier.
 */
function proposalId(input: unknown) {
  if (typeof input !== 'string' || !/^[1-9][0-9]{0,77}$/.test(input))
    throw new IssuanceError(400, 'InvalidFields', 'Invalid proposal identifier.');
  return input;
}

/**
 * Project a contract custom error without exposing provider credentials or internals.
 * @param error - Ethers/RPC failure.
 * @returns An HTTP-compatible contract refusal or dependency failure.
 */
export function governanceFailure(error: unknown) {
  if (error instanceof IssuanceError) return error;
  const value = error as {
    data?: string;
    info?: { error?: { data?: string } };
    revert?: { name?: string };
  };
  let name = value?.revert?.name;
  try {
    name ??= abi.parseError(value?.data ?? value?.info?.error?.data ?? '')?.name;
  } catch {
    /* Not a contract error. */
  }
  return new IssuanceError(
    name ? 409 : 502,
    name ?? '',
    name
      ? `The governance contract refused the operation: ${name}.`
      : 'The governance ledger is unavailable.',
  );
}

/** One TI the console shows, on its TAO's governance contract. */
interface ConsoleTi {
  did: string;
  name: string;
  tao: string;
  /** The TAO's governance contract, or '' while it could not be told. */
  contract: string;
  /** Without accreditation, its own or its TAO's: it only suspends and revokes. */
  withdrawn: boolean;
  addresses: Record<string, string>;
}

/** Every TAO's governance contract, found by a TI of the TAO or by its address. */
export interface ConsoleLedgers {
  forIssuer(issuerDid: string): Promise<ConsoleLedger>;
  /** The contract of the TAO an organization is under, also one that lost its accreditation. */
  forOrganization(organizationId: string): Promise<ConsoleLedger>;
  forContract(address: string): Promise<ConsoleLedger | undefined>;
  all(): Promise<ConsoleLedger[]>;
}

/**
 * One governance contract as the only one.
 * @param ledger - Its adapter.
 * @returns Lookups that always answer it.
 */
function singleConsoleLedger(ledger: ConsoleLedger): ConsoleLedgers {
  return {
    forIssuer: async () => ledger,
    forOrganization: async () => ledger,
    forContract: async (address) =>
      address.toLowerCase() === ledger.contract.toLowerCase() ? ledger : undefined,
    all: async () => [ledger],
  };
}

/**
 * Restore existing governance HTTP responsibilities using live memberships and the current contract.
 * @param database - PostgreSQL pool.
 * @param options - Optional pinned ledger, console role allowlist and policy bounds.
 * @returns Roles, votes, admin/check and external-wallet sync operations.
 * @remarks Signer-only memberships do not grant registry/audit rights. C stays outside the server.
 */
export function postgresConsoleGovernance(
  database: Pool,
  options: {
    /** One governance contract, the only one (tests and single-TAO installations). */
    ledger?: ConsoleLedger;
    /** Every TAO's governance contract, each found by its TI or its address. */
    ledgers?: ConsoleLedgers;
    consoleRoles?: readonly string[];
    bounds?: GovernanceBounds;
    /**
     * The supervisory authority's DID, the cosigner in role C. The contract cannot tell who
     * controls a cosigner's DID, so the console compares each TI's role C with it.
     */
    supervisorDid?: string;
  } = {},
) {
  const { bounds = governanceBounds() } = options;
  const ledgers =
    options.ledgers ?? (options.ledger ? singleConsoleLedger(options.ledger) : undefined);
  const permitted = (options.consoleRoles ?? ['A', 'B']).filter((role) =>
    ['A', 'B'].includes(role),
  );
  const proposals = postgresStatusProposals(database);
  /**
   * Require a configured ledger for operations that read or write it.
   * @returns Pinned ledger adapter.
   * @throws IssuanceError when governance is disabled.
   */
  function enabled() {
    if (!ledgers) throw new IssuanceError(409, '', 'No governance contract is configured.');
    return ledgers;
  }
  /**
   * The governance contract a request is about: the one it names, or its TI's TAO's. One that
   * names neither is answered from the only contract, or from the one its case is pinned to.
   * @param input - Validated request fields (`contract`, `ti`, `proposal_id`,
   * `admin_proposal_id`).
   * @returns The contract's adapter.
   * @throws IssuanceError when the contract cannot be told.
   */
  async function pick(input: Record<string, unknown>) {
    const all = enabled();
    if (typeof input.contract === 'string' && input.contract) {
      const named = await all.forContract(input.contract);
      if (named) return named;
      throw new IssuanceError(400, 'InvalidFields', 'No TAO here has this governance contract.');
    }
    if (typeof input.ti === 'string' && input.ti) return all.forIssuer(input.ti);
    const every = await all.all();
    if (every.length === 1) return every[0];
    if (typeof input.proposal_id === 'string') {
      const { rows } = await database.query(
        `SELECT DISTINCT onchain_contract FROM licence_status_proposals
         WHERE onchain_proposal_id=$1 AND onchain_contract IS NOT NULL`,
        [input.proposal_id],
      );
      const pinned =
        rows.length === 1 ? await all.forContract(rows[0].onchain_contract) : undefined;
      if (pinned) return pinned;
    }
    throw new IssuanceError(400, 'InvalidFields', 'Name the TI the proposal is for (ti).');
  }
  /**
   * Find the local case for a number on this exact deployment.
   * @param client - Caller connection.
   * @param id - Validated on-chain number.
   * @param adapter - The governance contract the number is on.
   * @returns The local case, if one is pinned to that contract.
   * @throws Database errors.
   */
  async function caseFor(client: Pick<PoolClient, 'query'>, id: string, adapter: ConsoleLedger) {
    return (
      await client.query(
        `SELECT p.*,c.credential_id FROM licence_status_proposals p JOIN registered_licences c ON c.id=p.licence_id
      WHERE p.onchain_proposal_id=$1 AND lower(p.onchain_contract)=lower($2) AND p.onchain_chain_id=$3`,
        [id, adapter.contract, adapter.chainId],
      )
    ).rows[0];
  }
  /**
   * Persist a re-read request without relying on a broker being available.
   * @param id - Existing proposal number on the configured deployment.
   * @returns Sync response; true means a durable worker request exists.
   * @throws Database errors.
   */
  /**
   * The TI a new rule change is for: the one named, or the only TI set up on the contract.
   * @param named - Validated `ti` input.
   * @returns The TI's DID.
   * @throws IssuanceError when several TIs could be meant.
   */
  async function tiFor(named: unknown) {
    if (typeof named === 'string' && named) return named;
    const { rows } = await database.query(
      "SELECT did FROM accredited_organizations WHERE kind='ti' AND governance_configured_at IS NOT NULL AND revoked_at IS NULL ORDER BY did",
    );
    if (rows.length === 1) return rows[0].did as string;
    throw new IssuanceError(400, 'InvalidFields', 'Name the TI whose rules change (ti).');
  }
  /**
   * Refuse to propose a key a cosigner's DID lists too, naming the cosigner: the contract only says
   * that one does (`CosignerSharesSignerKey`). It asks at the proposal, not when the change applies.
   * @param adapter - The TI's governance contract.
   * @param issuerDid - The TI.
   * @param change - The rule change about to be proposed.
   * @returns Completion when the change brings no shared key.
   * @throws IssuanceError naming the cosigner and how its DID lists the key.
   */
  async function refuseSharedKey(adapter: ConsoleLedger, issuerDid: string, change: AdminChange) {
    if (change.action !== 'add_signer' && change.action !== 'replace_signer') return;
    const key = change.action === 'add_signer' ? change.subject : change.replacement;
    const shared = await adapter.sharedWithCosigners(issuerDid, key);
    if (shared.length)
      throw new IssuanceError(
        403,
        'CosignerSharesSignerKey',
        shared[0].throughController
          ? `The cosigner ${shared[0].cosigner} (role ${shared[0].role}) names ${shared[0].throughController} as its controller, so this key controls its DID. Remove that controller first.`
          : `The DID of the cosigner ${shared[0].cosigner} (role ${shared[0].role}) lists this key. Remove it there first.`,
        { shared_keys: shared },
      );
  }
  /**
   * Ask the worker to re-read a proposal the back-office keeps a case for, if it is open.
   * @param id - On-chain proposal id.
   * @param adapter - The governance contract the proposal is on.
   * @returns The case id and whether a reconciliation was queued.
   */
  async function sync(id: string, adapter: ConsoleLedger) {
    const row = await caseFor(database, id, adapter);
    const open = row && !row.applied_at && !row.closed_at && row.decision !== 'rejected';
    if (open)
      await database.query(
        'UPDATE licence_status_proposals SET delivery_attempted_at=NULL WHERE id=$1',
        [row.id],
      );
    if (open)
      await enqueueCommitted({ operation: 'reconcile-governance-proposal', proposalId: row.id });
    return { case_id: row?.id ?? null, reconciling: Boolean(open) };
  }
  return {
    /**
     * Reconcile retained signatures on every TAO's governance contract.
     * @returns Completion.
     */
    async reconcileSignatures() {
      for (const adapter of (await ledgers?.all()) ?? [])
        await postgresSignatureEvidence(database, adapter)();
    },
    /**
     * Report deployment keys, live operator memberships and administration limits.
     * @param actor - Current authenticated account ID.
     * @returns Roles endpoint JSON; address outages do not prevent rendering.
     * @throws Database errors.
     */
    async roles(actor: number) {
      const account = await postgresAccounts(database).byId(actor);
      let addresses: Record<string, string> = {};
      let ti = '';
      const tis: ConsoleTi[] = [];
      if (ledgers) {
        // A TI that lost its accreditation, itself or with its TAO, stays until its recorded
        // licences are revoked: its keys still suspend and revoke on that TAO's contract. One that
        // another TAO took over is there twice, once on each TAO's contract.
        const { rows } = await database.query(
          `SELECT ti.id,ti.did,ti.name,ti.account_id,tao.name AS tao,
             LEAST(ti.revoked_at,tao.revoked_at,root.revoked_at) IS NOT NULL AS withdrawn
           FROM accredited_organizations ti JOIN accredited_organizations tao ON tao.id=ti.parent_id
           LEFT JOIN accredited_organizations root ON root.id=tao.parent_id
           WHERE ti.kind='ti' AND ti.governance_configured_at IS NOT NULL
             AND (LEAST(ti.revoked_at,tao.revoked_at,root.revoked_at) IS NULL OR EXISTS (
               SELECT 1 FROM registered_licences c WHERE c.issuer_id=ti.id
                 AND c.ledger_registered_at IS NOT NULL AND c.ledger_standing IS DISTINCT FROM 'revoked'))
           ORDER BY withdrawn,ti.name,ti.did,ti.selected_at DESC`,
        );
        for (const row of rows) {
          let keys: Record<string, string> = {};
          let contract = '';
          try {
            const ledger = await ledgers.forOrganization(row.id);
            contract = ledger.contract;
            keys = await ledger.addresses(row.did);
          } catch {
            /* labels are optional. */
          }
          // One its own TAO accredited again goes on under the same contract id.
          if (contract && tis.some((known) => known.did === row.did && known.contract === contract))
            continue;
          tis.push({
            did: row.did,
            name: row.name,
            tao: row.tao,
            contract,
            withdrawn: row.withdrawn,
            addresses: keys,
          });
          // The operator's own TI first; otherwise the only one.
          if (row.account_id === actor || rows.length === 1) {
            addresses = keys;
            ti = row.did;
          }
        }
      }
      return {
        enabled: Boolean(ledgers),
        roles:
          ledgers && account?.active && !account.revoked_at
            ? (account.governance_roles?.filter((role) => permitted.includes(role)) ?? [])
            : [],
        console_roles: ledgers ? permitted : [],
        // The TI shown first, and its A and B keys.
        ti,
        addresses,
        tis,
        approver_role: 'B',
        supervisor_role: 'C',
        supervisor_did: options.supervisorDid ?? '',
        bounds,
      };
    },
    /**
     * Vote on a status proposal, binding B's first signature to independent local approval.
     * @param actor - Current authenticated operator ID.
     * @param input - Existing proposal_id, vote and role fields.
     * @returns HTTP status and vote response.
     * @throws IssuanceError for invalid input, missing current signer authority, self approval or contract/provider failure; DB errors.
     */
    async vote(actor: number, input: Record<string, unknown>) {
      input = governanceInput('vote', input);
      const adapter = await pick(input);
      const id = proposalId(input.proposal_id);
      const vote = input.vote as keyof typeof voteFunctions;
      if (!Object.hasOwn(voteFunctions, vote))
        throw new IssuanceError(400, 'InvalidFields', 'Unknown governance vote.');
      const role = String(input.role ?? '').toUpperCase();
      await transaction(database, (client) => authorizeGovernance(client, actor, role, permitted));
      const current = await caseFor(database, id, adapter);
      const unapproved =
        current && !current.applied_at && !current.closed_at && current.decision === null;
      if (unapproved && vote === 'sign' && role === 'B') {
        await proposals.decide(actor, current.id, 'approved', true);
        return {
          status: 202,
          body: {
            proposal_id: id,
            vote,
            role,
            approved: true,
            case_id: current.id,
            transaction_hash: '',
          },
        };
      }
      if (unapproved && vote === 'execute')
        throw new IssuanceError(
          409,
          'NotApproved',
          'The case has not been independently approved.',
        );
      try {
        return await transaction(database, async (client) => {
          await authorizeGovernance(client, actor, role, permitted);
          const args = vote === 'cancel' ? [id, '0x' + '00'.repeat(32)] : [id];
          // The proposal's TI decides with its own keys.
          const issuerDid = await adapter.proposalIssuer(id);
          const result = await withGovernanceSigning(
            { actor, proposalId: current?.id, credentialId: current?.credential_id },
            () => adapter.transact(issuerDid, role, voteFunctions[vote], args),
          );
          await appendGovernanceOutcome(client, {
            event: `governance.${events[vote]}`,
            actor,
            credentialId: current?.credential_id,
            proposalId: current?.id,
            detail: {
              onchain_proposal_id: id,
              signer_role: role,
              transaction_hash: result.transactionHash,
              governance_contract: adapter.contract,
            },
          });
          return {
            status: 200,
            body: {
              proposal_id: id,
              vote,
              role,
              approved: false,
              transaction_hash: result.transactionHash,
              ...(await sync(id, adapter)),
            },
          };
        });
      } catch (error) {
        throw governanceFailure(error);
      }
    },
    /**
     * Ask the existing body-key policy about a proposed or currently open rule change.
     * @param input - Existing change or admin_proposal_id and optional signing role.
     * @returns Allowed/refused policy verdict without sending a transaction.
     * @throws IssuanceError for malformed input or unavailable ledger; DB errors.
     */
    async check(input: Record<string, unknown>) {
      input = governanceInput('check', input);
      const adapter = await pick(input);
      let change;
      let loosens: { code: string; detail: string }[] = [];
      try {
        const view = input.admin_proposal_id
          ? await adapter.adminProposal(proposalId(input.admin_proposal_id))
          : undefined;
        change = view?.change ?? adminChange((input.change ?? {}) as Record<string, unknown>);
        const issuerDid = view?.issuerDid ?? (await tiFor(input.ti));
        const config = view?.configuration ?? (await adapter.configuration(issuerDid));
        loosens = assessAdminChange(change, config, bounds);
        if (!view) await refuseSharedKey(adapter, issuerDid, change);
        checkAdminChange(
          change,
          config,
          String(input.role ?? '').toUpperCase(),
          view?.rolesSigned ?? [],
          bounds,
        );
        return {
          allowed: true,
          reason: '',
          detail: loosens.map((reason) => reason.detail).join(' '),
          loosens: loosens.map((reason) => reason.code),
          supervisor_first: loosens.length > 0,
          change,
        };
      } catch (error) {
        if (error instanceof IssuanceError && error.status === 403)
          return {
            allowed: false,
            ...error.body,
            loosens: loosens.map((reason) => reason.code),
            change: change ?? null,
          };
        throw governanceFailure(error);
      }
    },
    /**
     * Propose, independently co-sign, execute, veto or expire an existing rule change.
     * @param actor - Current authenticated operator ID.
     * @param input - Existing administration request body.
     * @returns Change/vote/hash response after confirmation. A signature that completed the quorum
     * adds whether the change applied at once and, if not, when it can be executed.
     * @throws IssuanceError for policy, four-eyes, authorization, input or chain failure; DB errors.
     */
    async admin(actor: number, input: Record<string, unknown>) {
      input = governanceInput('admin', input);
      const adapter = await pick(input);
      const vote = input.vote as keyof typeof events;
      if (!Object.hasOwn(events, vote))
        throw new IssuanceError(400, 'InvalidFields', 'Unknown administration vote.');
      const role = String(input.role ?? '').toUpperCase();
      await postgresSignatureEvidence(database, adapter)();
      try {
        return await transaction(database, async (client) => {
          await authorizeGovernance(client, actor, role, permitted);
          // This lock serializes all votes by this human across both body role keys.
          await client.query('SELECT pg_advisory_xact_lock(780264153,$1)', [actor]);
          let id = vote === 'propose' ? '' : proposalId(input.admin_proposal_id);
          const view = vote === 'propose' ? undefined : await adapter.adminProposal(id);
          const change =
            view?.change ?? adminChange((input.change ?? {}) as Record<string, unknown>);
          const issuerDid = view?.issuerDid ?? (await tiFor(input.ti));
          if (vote === 'sign') {
            const existing = await client.query(
              `SELECT 1 FROM audit_entries WHERE actor_id=$1 AND event IN ('governance.admin_proposed','governance.admin_signed') AND detail->>'admin_proposal_id'=$2 AND lower(detail->>'governance_contract')=lower($3)`,
              [actor, id, adapter.contract],
            );
            const signature = await client.query(
              `SELECT 1 FROM ledger_signing_intents WHERE actor_id=$1 AND (admin_proposal_id=$2 OR admin_proposal_id IS NULL) AND lower(contract)=lower($3) AND consumed_at IS NOT NULL AND contract_function IN ('signAdminProposal','proposeAddSigner','proposeRemoveSigner','proposeReplaceSigner','proposePolicy','proposeProposalTtl')`,
              [actor, id, adapter.contract],
            );
            if (existing.rowCount || signature.rowCount)
              throw new IssuanceError(
                403,
                'FourEyes',
                "You have already put one of the body's signatures on this change.",
              );
            // An approved change whose quorum lapsed (a key was replaced) takes signatures again: a new
            // key's completes it, and it waits out the timelock it was given.
            if (!['proposed', 'approved'].includes(view!.state))
              throw new IssuanceError(
                403,
                'ProposalNotOpen',
                'This rule change is no longer open.',
              );
          }
          if (vote === 'propose' || vote === 'sign')
            checkAdminChange(
              change,
              view?.configuration ?? (await adapter.configuration(issuerDid)),
              role,
              view?.rolesSigned ?? [],
              bounds,
            );
          if (vote === 'propose') await refuseSharedKey(adapter, issuerDid, change);
          const call =
            vote === 'propose'
              ? adminCall(change, issuerDid)
              : { functionName: adminFunctions[vote], args: [id] };
          const result = await withGovernanceSigning(
            { actor, adminId: vote === 'propose' ? undefined : id },
            () => adapter.transact(issuerDid, role, call.functionName, call.args),
          );
          if (vote === 'propose') {
            if (!result.id)
              throw new Error('The created rule-change proposal could not be identified.');
            id = result.id;
          }
          await database.query(
            'UPDATE ledger_signing_intents SET admin_proposal_id=$2 WHERE transaction_hash=$1 AND actor_id=$3',
            [result.transactionHash, id, actor],
          );
          await appendGovernanceOutcome(client, {
            event: `governance.admin_${events[vote]}`,
            actor,
            detail: {
              admin_proposal_id: id,
              admin_change: change,
              ti: issuerDid,
              signer_role: role,
              transaction_hash: result.transactionHash,
              governance_contract: adapter.contract,
            },
          });
          return {
            admin_proposal_id: id,
            vote,
            role,
            change,
            ti: issuerDid,
            transaction_hash: result.transactionHash,
            ...(result.quorum
              ? {
                  state: result.quorum.executed ? 'executed' : 'approved',
                  executable_at: new Date(result.quorum.executableAt * 1000).toISOString(),
                }
              : {}),
          };
        });
      } catch (error) {
        throw governanceFailure(error);
      }
    },
    /**
     * Queue a trusted re-read after a vote cast by an external supervisory wallet.
     * @param input - Existing contract proposal_id; callers cannot supply its outcome.
     * @returns Local case and durable reconciliation request state.
     * @throws IssuanceError for invalid input/disabled governance; DB errors.
     */
    async sync(input: Record<string, unknown>) {
      input = governanceInput('sync', input);
      const adapter = await pick(input);
      return sync(proposalId(input.proposal_id), adapter);
    },
  };
}

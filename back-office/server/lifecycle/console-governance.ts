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
import {
  authorizeCosigner,
  authorizeGovernance,
  ownCosignerDids,
  ownOrganizations,
} from './governance-access.ts';
import { tiGovernanceKeys, type GovernancePurpose } from '../keys/governance-keys.ts';
import type { KeyCeremonyProvider } from '../keys/kms-provider.ts';
import { tiPeople } from './ti-people.ts';
import {
  adminChange,
  assessAdminChange,
  checkAdminChange,
  governanceBounds,
  governanceRoles,
  type AdminChange,
  type GovernanceBounds,
} from './admin-policy.ts';
import { adminCall, type ConsoleCosigner, type ConsoleLedger } from './console-ledger.ts';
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
  /** The operator's own TI: one it registered or whose member it is. */
  own: boolean;
  addresses: Record<string, string>;
  /**
   * The TI's own roles (A, B) the operator votes in for it: its assigned roles, for its own TI
   * only when it acts for an organization.
   */
  body_roles: string[];
  /** The cosigner roles the operator votes in for this TI: its organization's DID holds them. */
  cosigner_roles: string[];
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
 * @returns Roles, votes and admin/check operations.
 * @remarks Signer-only memberships do not grant registry/audit rights. A cosigner's role (C, the
 * supervisory authority's) is voted here only when the cosigner's DID is a TAO's or the root's of
 * this installation, by that organization's account and with its ledger key: it signs and vetoes,
 * and opens nothing.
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
    /** KMS key creation, for a TI's new A and B keys; without it, a TI makes none here. */
    keyCeremony?: KeyCeremonyProvider<GovernancePurpose>;
  } = {},
) {
  const { bounds = governanceBounds() } = options;
  const ledgers =
    options.ledgers ?? (options.ledger ? singleConsoleLedger(options.ledger) : undefined);
  const permitted = (options.consoleRoles ?? ['A', 'B']).filter((role) =>
    ['A', 'B'].includes(role),
  );
  const proposals = postgresStatusProposals(database);
  /** Whether a role is the TI's own (a body key) rather than a cosigner's. */
  const bodyRole = (role: string) => role === 'A' || role === 'B';
  /**
   * Revalidate the operator's authority to vote in a role of a TI, inside the signing transaction.
   * @param client - Caller-owned transaction connection.
   * @param actor - Current authenticated operator ID.
   * @param role - Requested role letter.
   * @param cosigners - The TI's cosigners, read when the role is a cosigner's.
   * @param issuerDid - The TI the vote is for.
   * @returns Completion.
   * @throws IssuanceError for a role the operator does not hold for this TI; DB errors.
   */
  async function authorize(
    client: PoolClient,
    actor: number,
    role: string,
    cosigners: readonly ConsoleCosigner[] | undefined,
    issuerDid: string,
  ) {
    if (bodyRole(role) || !governanceRoles.includes(role) || !cosigners)
      return authorizeGovernance(client, actor, role, permitted, issuerDid);
    await authorizeCosigner(client, actor, role, cosigners);
  }
  /**
   * Refuse what a cosigner does not do from this console: it signs and vetoes decisions about
   * licences, vetoes rule changes, and opens nothing. A TI's rules and its A and B keys are the
   * TI's own to change; the cosigner's veto keeps it from changing away the cosigner's say.
   * @param role - Requested role letter.
   * @param vote - Requested vote.
   * @param ballot - A decision about a licence, or a rule change.
   * @returns No value; it returns only for a vote the role may cast.
   * @throws IssuanceError for any other vote in a cosigner's role.
   */
  function cosignerVote(role: string, vote: string, ballot: 'status' | 'rule') {
    if (bodyRole(role)) return;
    if (ballot === 'rule') {
      if (vote === 'cancel') return;
      throw new IssuanceError(
        403,
        'RoleNotPermitted',
        "A TI's rules and keys are its own: its A and B keys decide every rule change, a cosigner only vetoes one.",
      );
    }
    if (['sign', 'cancel'].includes(vote)) return;
    throw new IssuanceError(
      403,
      vote === 'propose' ? 'NotAnOwnSigner' : 'RoleNotPermitted',
      vote === 'propose'
        ? "Only the TI's own keys open a rule change; a cosigner signs or vetoes it."
        : `Role ${role} signs and vetoes here; the TI's keys execute and close.`,
    );
  }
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
    /** The TI's own people and the roles they vote in, managed by the TI's own account. */
    people: tiPeople(database),
    /** The TI's A and B keys: a new one is made in KMS and replaces the old one on the contract. */
    keys: tiGovernanceKeys(database, {
      ceremony: options.keyCeremony,
      ledgerOf: ledgers ? (organizationId) => ledgers.forOrganization(organizationId) : undefined,
    }),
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
     * @returns Roles endpoint JSON; address outages do not prevent rendering. Each TI lists the
     * cosigner roles the operator votes in for it.
     * @throws Database errors.
     */
    async roles(actor: number) {
      const account = await postgresAccounts(database).byId(actor);
      let addresses: Record<string, string> = {};
      let ti = '';
      const tis: ConsoleTi[] = [];
      const live = Boolean(account?.active && !account.revoked_at);
      // The operator's own organization's kind: a TI manages its rules, a TAO or the root does not.
      // A member of a TI acts for that TI.
      const {
        rows: [own_organization],
      } = await database.query<{ kind: string; manager: boolean }>(
        `SELECT kind,account_id=$1 AS manager FROM accredited_organizations
         WHERE id IN (${ownOrganizations}) AND revoked_at IS NULL
         ORDER BY account_id=$1 DESC, selected_at DESC LIMIT 1`,
        [actor],
      );
      const own = new Set(live && ledgers ? await ownCosignerDids(database, actor) : []);
      // The TIs the operator acts for; with none, its body roles count for every TI.
      const ownTis = new Set(
        (
          await database.query<{ did: string }>(
            `SELECT did FROM accredited_organizations
             WHERE kind='ti' AND did IS NOT NULL AND id IN (${ownOrganizations})`,
            [actor],
          )
        ).rows.map((row) => row.did),
      );
      const accountRoles =
        ledgers && live
          ? (account!.governance_roles?.filter((role) => permitted.includes(role)) ?? [])
          : [];
      const bodyRolesFor = (did: string) =>
        own_organization && !ownTis.has(did) ? [] : accountRoles;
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
          let held: string[] = [];
          try {
            const ledger = await ledgers.forOrganization(row.id);
            contract = ledger.contract;
            if (own.size)
              held = (await ledger.cosigners(row.did))
                .filter((cosigner) => own.has(cosigner.did))
                .map((cosigner) => cosigner.role);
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
            own: ownTis.has(row.did),
            addresses: keys,
            body_roles: bodyRolesFor(row.did),
            cosigner_roles: [...new Set(held)],
          });
          // The operator's own TI first; otherwise the only one, or the first it cosigns for.
          if (ownTis.has(row.did) || rows.length === 1 || (!ti && held.length)) {
            addresses = keys;
            ti = row.did;
          }
        }
      }
      return {
        enabled: Boolean(ledgers),
        // The roles assigned to the account; each TI says which of them count for it (body_roles).
        roles: accountRoles,
        console_roles: ledgers ? permitted : [],
        organization_kind: own_organization?.kind ?? '',
        // The account the TI registered with: it manages the TI's people and A and B keys.
        ti_manager: Boolean(live && own_organization?.kind === 'ti' && own_organization.manager),
        // The TI shown first, and the keys held here that vote for it.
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
      cosignerVote(role, vote, 'status');
      // The proposal's TI: an operator acting for an organization votes for its own TI only, and a
      // cosigner's role is the TI's cosigner's DID's, as the contract says.
      const issuerDid = await adapter.proposalIssuer(id).catch((error) => {
        throw governanceFailure(error);
      });
      const cosigners = bodyRole(role)
        ? undefined
        : await adapter.cosigners(issuerDid).catch((error) => {
            throw governanceFailure(error);
          });
      await transaction(database, (client) => authorize(client, actor, role, cosigners, issuerDid));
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
          await authorize(client, actor, role, cosigners, issuerDid);
          const args = vote === 'cancel' ? [id, '0x' + '00'.repeat(32)] : [id];
          // The proposal's TI decides with its own keys, its cosigners with theirs.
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
        checkAdminChange(change, config, bounds);
        return {
          allowed: true,
          reason: '',
          detail: loosens.map((reason) => reason.detail).join(' '),
          loosens: loosens.map((reason) => reason.code),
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
      cosignerVote(role, vote, 'rule');
      await postgresSignatureEvidence(database, adapter)();
      try {
        return await transaction(database, async (client) => {
          let id = vote === 'propose' ? '' : proposalId(input.admin_proposal_id);
          const view = vote === 'propose' ? undefined : await adapter.adminProposal(id);
          const change =
            view?.change ?? adminChange((input.change ?? {}) as Record<string, unknown>);
          const issuerDid = view?.issuerDid ?? (await tiFor(input.ti));
          // The TI's own keys for its own people; a cosigner's for the account of the organization
          // whose DID the contract names in the role, to veto.
          if (bodyRole(role)) await authorizeGovernance(client, actor, role, permitted, issuerDid);
          else await authorizeCosigner(client, actor, role, await adapter.cosigners(issuerDid));
          // This lock serializes all votes by this human across every role key.
          await client.query('SELECT pg_advisory_xact_lock(780264153,$1)', [actor]);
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
  };
}

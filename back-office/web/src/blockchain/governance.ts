// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).
/**
 * The Revocation Governance Contract (component 10), as the console sees it.
 *
 * Reads go straight to the ledger so an operator can see the on-chain state
 * without trusting the back-office's copy of it — which is the point of
 * component 10.2's "independent check of the history": the supervisory
 * authority can confirm nothing executed without the roles its policy asks
 * for, without access to the certification body's systems.
 *
 * Votes go through the back-office (governanceVote and governanceAdmin in
 * shared/api/governance.ts), which signs with role keys KMS protects: the
 * certification body's own A and B keys (components 3, 3.4), and a cosigner's
 * ledger key when the cosigner's DID is a TAO's or the root's of this
 * installation. A browser wallet cannot vote: EBSI's ledger takes a
 * transaction only with an access token for its sender, which a wallet cannot
 * attach.
 *
 * The page itself never holds a private key.
 */

import { Contract, JsonRpcProvider, keccak256, toUtf8Bytes } from 'ethers';
// The contract's ABI and enums, generated from its source by
// contracts/scripts/export-abi.js (design decisions D19) - the same file the
// back-office and the back-office read theirs from, so none of them restates it.
import {
  ACTION_TYPES,
  ADMIN_ACTIONS,
  GOVERNANCE_ABI,
  POLICY_KINDS,
  PROPOSAL_STATES,
  REGISTRY_ABI,
} from './licenceGovernanceContract.ts';
import { readTiStanding, roleLetter } from '../../../shared/ti-standing.ts';
import { t } from '../shared/i18n/index.ts';

export { ACTION_TYPES, ADMIN_ACTIONS, POLICY_KINDS };

// Roles and policies, read the same way as the backend governance adapters
// reads them: a role is its letter (component 10.2), a set of roles a bitmask
// with bit 0 for role 1. The contract names every such set `...Mask` so it is
// not taken for one role's number (design decisions D21); read into lists of
// letters, they lose the suffix.

/**
 * A role number as its letter, or the number if it has none.
 * @param role - Existing signer role identifier.
 * @returns The known role letter or numeric fallback.
 */
export const roleName = (role) => roleLetter(role);

/**
 * The roles in a mask, by letter.
 * @param mask - Contract role bitmask.
 * @returns The role letters represented by the supplied mask.
 */
export function rolesIn(mask) {
  const roles = [];
  for (let role = 1; role <= 8; role++) {
    if (Number(mask) & (1 << (role - 1))) roles.push(roleName(role));
  }
  return roles;
}

const policyView = (policy) => ({
  threshold: Number(policy.threshold),
  requiredRoles: rolesIn(policy.requiredRoleMask),
  vetoRoles: rolesIn(policy.vetoRoleMask),
  timelock: Number(policy.timelock),
});

/** The console names states as the badges do: PROPOSED, TIMELOCKED, … */
const stateName = (n) => (PROPOSAL_STATES[Number(n)] ?? 'none').toUpperCase();

/**
 * The ledger endpoint, as an absolute URL.
 *
 * It stays same-origin — the dev proxy is still what reaches Besu — but ethers'
 * FetchRequest dispatches on the URL scheme, so a bare '/api-ledger' fails with
 * "unsupported protocol" before a request is ever made, and the console then
 * reports the ledger as unreachable when it is fine.
 * @returns The absolute configured RPC URL, resolving the existing proxy path against this origin.
 */
function rpcUrl() {
  const target = import.meta.env.VITE_LEDGER_RPC || '/api-ledger';
  if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return target;
  return new URL(target, window.location.origin).toString();
}

/**
 * Create a read-only ledger provider using the existing same-origin RPC configuration.
 * @returns A read-only ethers JSON-RPC provider.
 */
function provider() {
  return new JsonRpcProvider(rpcUrl(), undefined, { staticNetwork: true });
}

/**
 * Create the governance contract reader from its generated ABI and ledger provider.
 * @param address - Governance contract address on the configured ledger.
 * @returns An ethers governance contract connected to the read provider.
 */
function contract(address) {
  return new Contract(address, GOVERNANCE_ABI, provider());
}

/**
 * The id the governance contract keeps a TI under: keccak256 of its DID.
 * @param did - TI DID.
 * @returns The 0x-hex TI id.
 */
export const tiIdOf = (did) => keccak256(toUtf8Bytes(did));

const registries = new Map();
/**
 * The licence registry the governance contract executes its decisions in.
 * @param address - Governance contract address on the configured ledger.
 * @returns An ethers registry contract connected to the read provider.
 */
async function registry(address) {
  if (!registries.has(address))
    registries.set(
      address,
      contract(address)
        .certificateRegistry()
        .catch((error) => {
          registries.delete(address);
          throw error;
        }),
    );
  return new Contract(await registries.get(address), REGISTRY_ABI, provider());
}

/**
 * Read the ledger chain ID and latest block number together.
 * @returns The ledger chainId and latest blockNumber.
 * @throws Contract, RPC or decoding errors; preimage verification also rejects malformed salts.
 */
export async function ledgerInfo() {
  const p = provider();
  const [network, blockNumber] = await Promise.all([p.getNetwork(), p.getBlockNumber()]);
  return { chainId: Number(network.chainId), blockNumber };
}

/**
 * Who signs as which role for one TI, what each kind of its decisions needs, in one read; and
 * the contract's proposal counts.
 * @param address - Governance contract address on the configured ledger.
 * @param tiDid - The TI whose rules to read; omitted, only the counts.
 * @returns The contract address, the TI and its signers, cosigners, policies, roles, proposal
 * lifetime, version, the end of its accreditation and whether it is accredited now, and the counts;
 * and `standing`, what EBSI's registries say of its keys, its cosigners' and its accreditation
 * (null when they would not answer).
 * @throws Contract, RPC or decoding errors; UnknownTi for a TI not set up on the contract.
 */
export async function contractInfo(address, tiDid = '') {
  const c = contract(address);
  const [ti, count, adminCount, accredited, standing] = await Promise.all([
    tiDid ? c.getTi(tiIdOf(tiDid)) : null,
    c.proposalCount(),
    c.adminProposalCount(),
    // Whether the contract counts the TI as accredited now: the Trusted Issuers Registry and the
    // end its TAO stated. null when it could not tell.
    tiDid ? c.isAccredited(tiIdOf(tiDid)).catch(() => null) : null,
    tiDid ? readTiStanding(provider(), address, tiIdOf(tiDid)).catch(() => null) : null,
  ]);
  return {
    address,
    ti: tiDid,
    tiId: tiDid ? tiIdOf(tiDid) : '',
    signers: ti
      ? [...ti.signers].map((signer, i) => ({
          address: signer,
          role: roleName(ti.roles[i]),
          // Whether the DID Registry still lists the key: only then it holds its role.
          live: standing?.signers.find((s) => s.address === signer)?.live,
          expiresAt: standing?.signers.find((s) => s.address === signer)?.expiresAt ?? null,
        }))
      : [],
    cosigners: ti
      ? [...ti.cosigners].map((item) => ({ did: item.did, role: roleName(item.role) }))
      : [],
    policies: ti
      ? Object.fromEntries(POLICY_KINDS.map((kind, i) => [kind, policyView(ti.policies[i])]))
      : {},
    rolesPresent: ti ? rolesIn(ti.rolesPresentMask) : [],
    proposalTtl: ti ? Number(ti.proposalTtl) : 0,
    version: ti ? Number(ti.version) : 0,
    // The end of the TI's accreditation its TAO stated; 0 for a TI set up before the contract
    // kept one (no end).
    accreditedUntil: ti ? Number(ti.accreditedUntil ?? 0) : 0,
    accredited,
    standing,
    proposalCount: Number(count),
    adminProposalCount: Number(adminCount),
  };
}

/**
 * The role a key signs one TI's proposals with right now: as one of the TI's own keys, or as a
 * key of a cosigner's DID (the supervisory authority's, role C). Only the contract knows the
 * latter - it asks the DID registry - so the console asks it too.
 * @param address - Governance contract address on the configured ledger.
 * @param tiDid - The TI whose proposals the key would sign.
 * @param account - The key's address.
 * @returns The role letter, or '' for none.
 * @throws Contract, RPC or decoding errors.
 */
export async function signerRole(address, tiDid, account) {
  if (!tiDid || !account) return '';
  const role = Number(await contract(address).roleOf(tiIdOf(tiDid), account));
  return role ? roleName(role) : '';
}

/**
 * What a key is to a TI: one of its stored keys, whether or not the DID Registry still lists it,
 * and the role it signs in now. A key the supervisory authority is about to add to its DID document
 * must be no TI's: there it would sign for the TI, never for the authority.
 * @param address - The TI's TAO's governance contract.
 * @param tiDid - The TI.
 * @param account - The key's address.
 * @returns Whether the TI stores the key, and the role letter it signs in ('' for none).
 * @throws Contract, RPC or decoding errors.
 */
export async function keyOfTi(address, tiDid, account) {
  const c = contract(address);
  const [ti, role] = await Promise.all([c.getTi(tiIdOf(tiDid)), c.roleOf(tiIdOf(tiDid), account)]);
  const stored = [...ti.signers].some((key) => key.toLowerCase() === account.toLowerCase());
  return { stored, role: Number(role) ? roleName(role) : '' };
}

/**
 * The newest ids first, down to `limit` of them.
 * @param count - Available ledger proposal count.
 * @param limit - Maximum number of newest records to read.
 * @returns The bounded descending proposal IDs.
 */
function latest(count, limit) {
  const ids = [];
  for (let id = count; id >= Math.max(1, count - limit + 1); id--) ids.push(id);
  return ids;
}

/**
 * Every signature a ballot was given, with the role it was given in, from its signing events: a
 * signature counts only while its key still resolves to that role, and the contract's list keeps
 * one key per role (a key that replaced a lapsed one takes its place), so the events are the
 * history. null when the ledger would not answer the query.
 * @param c - Governance contract reader.
 * @param event - `ProposalSigned` or `AdminProposalSigned`.
 * @param id - The proposal's id.
 * @returns Signer and role letter per signature, oldest first, or null.
 */
async function signaturesOf(c, event, id) {
  try {
    const logs = await c.queryFilter(c.filters[event](id));
    return logs.map((log) => ({ signer: log.args.signer, role: roleName(log.args.role) }));
  } catch {
    return null;
  }
}

/**
 * How many blocks one log query may span. EBSI's pilot ledger refuses `eth_getLogs` over more
 * than a few thousand blocks ("Requested range exceeds maximum RPC range limit").
 */
const LOG_WINDOW = 4000;
/** Block timestamps already read, by number: the bisection below reuses them. */
const blockTimes = new Map();
/** Who stopped each cancelled ballot: final once found. Keyed by contract, event and id. */
const stoppers = new Map();

/**
 * A block's timestamp, read once.
 * @param reader - Ledger provider.
 * @param number - Block number.
 * @returns Its timestamp in seconds.
 */
async function timestampOf(reader, number) {
  if (!blockTimes.has(number))
    blockTimes.set(number, Number((await reader.getBlock(number))?.timestamp ?? 0));
  return blockTimes.get(number);
}

/**
 * The first block at or after a time, by bisection over the chain's own timestamps.
 * @param reader - Ledger provider.
 * @param timestamp - Seconds.
 * @param latest - The latest block number.
 * @returns The block number.
 */
async function firstBlockAt(reader, timestamp, latest) {
  let low = 0;
  let high = latest;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((await timestampOf(reader, middle)) < timestamp) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * The events of a filter since a time: in one query, or, on a ledger that limits the range of a
 * log query, window by window from the first block at that time until some are found.
 * @param c - Governance contract reader.
 * @param filter - The event filter.
 * @param since - Seconds; no event of the filter is older.
 * @returns The events, oldest first; empty when there are none.
 * @throws RPC errors other than the range limit.
 */
async function eventsSince(c, filter, since) {
  try {
    return await c.queryFilter(filter);
  } catch {
    // A ledger that limits the range: go window by window.
  }
  const reader = c.runner;
  const latest = await reader.getBlockNumber();
  for (let from = await firstBlockAt(reader, since, latest); from <= latest; from += LOG_WINDOW) {
    const logs = await c.queryFilter(filter, from, Math.min(from + LOG_WINDOW - 1, latest));
    if (logs.length) return logs;
  }
  return [];
}

/** Lookups of who stopped a ballot, under way: one at a time per ballot. */
const stopping = new Map();

/**
 * Who stopped a cancelled ballot, from its cancelling event, and the role its key held at that
 * block - a veto, or the proposer withdrawing its own. The role is read as of that block, so a key
 * replaced since still shows the role it vetoed in; a ledger without that state answers for now.
 * Found once, in the background: on a ledger that limits log queries it takes a while, and a
 * cancelled ballot stays cancelled. The list shows it from the next refresh on.
 * @param c - Governance contract reader.
 * @param event - `ProposalCancelled` or `AdminProposalCancelled`.
 * @param id - The ballot's id.
 * @param p - The ballot as the contract reads it: its TI, proposer and opening time.
 * @returns The canceller's address, role letter ('' for none), whether it withdrew its own
 * proposal, and the transaction; null until found.
 */
function cancellerOf(c, event, id, p) {
  const key = `${c.target}:${event}:${id}`;
  if (stoppers.has(key)) return stoppers.get(key);
  if (!stopping.has(key))
    stopping.set(
      key,
      (async () => {
        const [log] = await eventsSince(c, c.filters[event](id), Number(p.proposedAt));
        if (!log) return;
        const by = log.args.by;
        const role = await c
          .roleOf(p.tiId, by, { blockTag: log.blockNumber })
          .catch(() => c.roleOf(p.tiId, by))
          .then((value) => (Number(value) ? roleName(value) : ''))
          .catch(() => '');
        stoppers.set(key, {
          by,
          role,
          withdrawn: String(by).toLowerCase() === String(p.proposer).toLowerCase(),
          transaction: log.transactionHash,
        });
      })()
        .catch(() => {})
        .finally(() => stopping.delete(key)),
    );
  return null;
}

/** What a status proposal and a rule change have in common, read the same way. */
const ballot = (p) => ({
  proposedAt: Number(p.proposedAt),
  quorumReachedAt: Number(p.quorumReachedAt),
  state: stateName(p.state),
  signatures: [...p.signatures],
  rolesSigned: rolesIn(p.rolesSignedMask),
  proposer: p.proposer,
  executableAt: Number(p.executableAt),
  // The end of its lifetime (0: none). It may move later once approved, so an approval can still
  // be carried out; `state` is what holds now, since a proposal can end sooner.
  expiresAt: Number(p.expiresAt ?? 0),
});

/**
 * Read the newest status proposals independently from the configured ledger.
 * @param address - Governance contract address on the configured ledger.
 * @param limit - Maximum number of newest records to read.
 * @returns The latest status proposals with ballots, reason commitments and commitment occupancy.
 * @throws Contract, RPC or decoding errors; preimage verification also rejects malformed salts.
 */
export async function listProposals(address, limit = 25) {
  const c = contract(address);
  const count = Number(await c.proposalCount());
  return Promise.all(
    latest(count, limit).map(async (id) => {
      const [p, signedAs] = await Promise.all([
        c.getProposal(id),
        signaturesOf(c, 'ProposalSigned', id),
      ]);
      const state = stateName(p.state);
      const cancelledBy = state === 'CANCELLED' ? cancellerOf(c, 'ProposalCancelled', id, p) : null;
      // The contract reports EXPIRED as soon as the TTL passes, but only
      // releases the licence once someone calls expireProposal. Until then
      // it cannot be proposed again, which is worth knowing.
      const holdsKey = state === 'EXPIRED' && Number(await c.openProposalFor(p.statusKey)) === id;
      return {
        id,
        tiId: p.tiId,
        // The licence's record on the licence registry.
        statusKey: p.statusKey,
        // The reason's salted commitment (D22); zero for a reinstatement without one.
        reasonHash: p.reasonHash,
        action: ACTION_TYPES[Number(p.actionType)] ?? 'unknown',
        ...ballot(p),
        signedAs,
        holdsKey,
        cancelledBy,
      };
    }),
  );
}

/**
 * A rule change as the back-office takes it - the same shape as
 * plr.services.governance.change_from_view - so the console can ask the
 * back-office about it (registry/governance/admin/check).
 * @param raw - Raw contract rule-change fields.
 * @returns The existing server-compatible rule-change object.
 */
function changeOf(raw) {
  const action = ADMIN_ACTIONS[Number(raw.action)] ?? 'unknown';
  if (action === 'add_signer') return { action, subject: raw.subject, role: roleName(raw.role) };
  if (action === 'remove_signer') return { action, subject: raw.subject };
  if (action === 'replace_signer')
    return { action, subject: raw.subject, replacement: raw.replacement };
  if (action === 'set_policy') {
    const policy = policyView(raw.policy);
    return {
      action,
      kind: POLICY_KINDS[Number(raw.kind)],
      threshold: policy.threshold,
      required_roles: policy.requiredRoles,
      veto_roles: policy.vetoRoles,
      timelock: policy.timelock,
    };
  }
  return { action, ttl: Number(raw.ttl) };
}

/**
 * The latest rule changes.
 * @param address - Governance contract address on the configured ledger.
 * @param limit - Maximum number of newest records to read.
 * @returns The latest rule changes with their ballots and mapped change fields.
 * @throws Contract, RPC or decoding errors; preimage verification also rejects malformed salts.
 */
export async function listAdminProposals(address, limit = 15) {
  const c = contract(address);
  const count = Number(await c.adminProposalCount());
  return Promise.all(
    latest(count, limit).map(async (id) => {
      const [p, signedAs] = await Promise.all([
        c.getAdminProposal(id),
        signaturesOf(c, 'AdminProposalSigned', id),
      ]);
      // A change that reads EXPIRED (its lifetime ended, a later change of the same rule
      // overtook it, a cosigner change ended it) stays open in storage until someone expires it;
      // the view cannot tell the two apart, so the call is tried. Anyone may send it.
      const closable =
        stateName(p.state) === 'EXPIRED' &&
        (await c.expireAdminProposal.staticCall(id).then(
          () => true,
          () => false,
        ));
      const cancelledBy =
        stateName(p.state) === 'CANCELLED' ? cancellerOf(c, 'AdminProposalCancelled', id, p) : null;
      return {
        id,
        tiId: p.tiId,
        change: changeOf(p.change),
        ...ballot(p),
        signedAs,
        closable,
        cancelledBy,
      };
    }),
  );
}

/**
 * A salt as the contract takes it: bytes32, 0x-prefixed.
 * @param salt - 32-byte salt encoded as hexadecimal text.
 * @returns The lowercase 0x-prefixed bytes32 salt.
 * @throws Error for the existing invalid salt or unsupported change validation.
 */
export function saltBytes32(salt) {
  const hex = String(salt).trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error(t('Soľ má 64 hex znakov (32 bajtov).'));
  return `0x${hex.toLowerCase()}`;
}

/**
 * Audit verification (component 10.7).
 *
 * Given the licence's TI and the id of the credential the holder collected, both
 * disclosed by the back-office, recompute the record's key and compare it with the proposal
 * on chain. The key is computed by the licence registry, the same code path an
 * independent auditor uses; no salt is involved (the contract's D41).
 * @param address - Governance contract address on the configured ledger.
 * @param proposalId - Ledger status-proposal identifier.
 * @param fields - Disclosed issuer DID and collected credential id.
 * @returns The matches flag and the key the registry computes.
 * @throws Contract, RPC or decoding errors.
 */
export async function verifyRecordKey(address, proposalId, fields) {
  const { issuerDid, licenceId } = fields;
  const [expected, proposal] = await Promise.all([
    (await registry(address)).computeStatusKey(issuerDid, licenceId),
    contract(address).getProposal(proposalId),
  ]);
  return {
    matches:
      String(expected).toLowerCase() === String(proposal.statusKey).toLowerCase() &&
      String(proposal.tiId).toLowerCase() === tiIdOf(issuerDid).toLowerCase(),
    expected,
  };
}

/**
 * A licence's record on the licence registry, by the TI that issued it and the id of
 * the credential the holder collected: the only source of truth about it, as every verifier
 * reads it (`effectiveStatus`). `standing` is none until the record exists, once the holder
 * collected it. A licence is valid only when its standing is valid, its TI is accredited now and
 * the clock is within its dates; an accreditation the registry could not check (`unknown`) is
 * not valid.
 * @param address - Governance contract address on the configured ledger.
 * @param issuerDid - DID of the certification body that issued the licence.
 * @param licenceId - The collected credential's id.
 * @returns The standing, the issuer's accreditation now, whether it is valid, the credential's
 * hash and the record's validity and change times.
 * @throws Contract, RPC or decoding errors.
 */
export async function licenceRecord(address, issuerDid, licenceId) {
  const r = await registry(address);
  const { record, issuer, valid } = await r.effectiveStatus(
    await r.computeStatusKey(issuerDid, licenceId),
  );
  return {
    standing: ['none', 'valid', 'suspended', 'revoked'][Number(record.standing)] ?? 'none',
    issuerAccreditation: ['unknown', 'accredited', 'not_accredited'][Number(issuer)] ?? 'unknown',
    valid: Boolean(valid),
    credentialHash: record.credentialHash,
    validFrom: Number(record.validFrom),
    validUntil: Number(record.validUntil),
    registeredAt: Number(record.registeredAt),
    changedAt: Number(record.changedAt),
  };
}

/**
 * Check a proposal's reason against the chain (design decisions D22): the category,
 * the note and the salt the back-office disclosed, recomputed by the contract.
 * @param address - Governance contract address on the configured ledger.
 * @param proposalId - Ledger status-proposal identifier.
 * @param fields - Existing operation inputs: {code, note, salt}.
 * @returns The matches flag and expected reason commitment computed by the contract.
 * @throws Contract, RPC or decoding errors; preimage verification also rejects malformed salts.
 */
export async function verifyReason(address, proposalId, fields) {
  const { code, note, salt } = fields;

  const c = contract(address);
  const salted = saltBytes32(salt);
  const [matches, expected] = await Promise.all([
    c.verifyProposalReason(proposalId, code, note ?? '', salted),
    c.computeReasonHash(code, note ?? '', salted),
  ]);
  return { matches, expected };
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

/** The network's name as the deployment gives it (EBSI pilot, say); empty for the local Besu node. */
export const LEDGER_NAME = String(import.meta.env.VITE_LEDGER_NAME || '');

/** The ledger's block explorer (EBSI's, say), without a trailing slash; empty when there is none. */
const LEDGER_EXPLORER = String(import.meta.env.VITE_LEDGER_EXPLORER || '').replace(/\/+$/, '');

/**
 * A contract's page on the ledger's block explorer, its transactions first.
 * @param address - Contract address.
 * @returns The URL, or '' without an explorer.
 */
export const explorerUrl = (address) =>
  LEDGER_EXPLORER && address ? `${LEDGER_EXPLORER}/address/${address}?tab=txs` : '';

/** The licence registry of each governance contract, read once. */
const registriesOf = new Map();

/**
 * The licence registry a governance contract executes its decisions in.
 * @param address - Governance contract address.
 * @returns The registry's address.
 * @throws Contract, RPC or decoding errors.
 */
export function registryOf(address) {
  if (!registriesOf.has(address))
    registriesOf.set(
      address,
      contract(address)
        .certificateRegistry()
        .then(String)
        .catch((error) => {
          registriesOf.delete(address);
          throw error;
        }),
    );
  return registriesOf.get(address);
}

// ---------------------------------------------------------------------------
// The contract's proposal states (component 10.3)
// ---------------------------------------------------------------------------

/**
 * Build localized display names for the contract proposal states.
 * @returns Localized text keyed by proposal state.
 */
function proposalStateLabels() {
  return {
    proposed: t('navrhnutý'),
    // APPROVED: the quorum is reached; executableAt says when the timelock ends.
    approved: t('schválený'),
    executed: t('vykonaný'),
    cancelled: t('vetovaný'),
    expired: t('expirovaný'),
  };
}

/**
 * A proposal state as the contract names it (APPROVED) or the back-office does (approved).
 * @param state - Existing proposal, licence or presentation state identifier.
 * @returns The localized proposal state, or its original value when unknown.
 */
export const proposalStateLabel = (state) =>
  proposalStateLabels()[String(state).toLowerCase()] ?? state;

// ---------------------------------------------------------------------------
// Why a vote was refused
// ---------------------------------------------------------------------------

/**
 * Build localized explanations of the existing contract and server refusal codes.
 * @returns Localized text keyed by the existing refusal codes.
 */
function refusalReasons() {
  return {
    // The contracts' own errors (CertificateGovernance.sol, CertificateRegistry.sol).
    NotASigner: t('Tento účet nie je signatárom kontraktu pre túto TI.'),
    NotAnOwnSigner: t(
      'Toto môže len vlastný kľúč TI, ktorý register DID stále uvádza v DID tejto TI. Kľúč spolupodpisovateľa (orgánu dohľadu) návrhy neotvára, nezapisuje ani okamžite nepozastavuje — iba podpisuje a vetuje.',
    ),
    AlreadySigned: t('Tento signatár už návrh podpísal.'),
    RoleAlreadySigned: t('Za túto rolu už návrh podpísal iný kľúč.'),
    UnknownProposal: t('Návrh s týmto číslom na chaine neexistuje.'),
    ProposalNotOpen: t('Návrh už nie je otvorený — bol vykonaný, vetovaný alebo expiroval.'),
    ProposalAlreadyOpen: t('Pre túto licenciu už je na chaine otvorený iný návrh.'),
    QuorumNotReached: t('Kvórum ešte nie je dosiahnuté, návrh sa nedá vykonať.'),
    TimelockNotElapsed: t('Časový zámok ešte platí. Vykonať sa dá až po jeho uplynutí.'),
    ProposalNotExpirable: t('Návrh ešte neprekročil lehotu, nedá sa označiť za expirovaný.'),
    InvalidSigner: t('Táto adresa nie je platný signatár pre túto zmenu.'),
    DuplicateSigner: t('Táto adresa už je signatárom.'),
    InvalidRole: t('Neznáma rola.'),
    InvalidPolicy: t(
      'Takéto pravidlo sa nedá splniť — prah je nižší než 2 (TI potrebuje aspoň dve roly), povinných rolí je viac než prah, rola nemá žiadny platný kľúč (ak mu počas časového zámku skončila platnosť v registri DID, obnovte ho a zmenu vykonajte znova), alebo časový zámok nenechá v platnosti návrhu aspoň deň na podpisy a vykonanie.',
    ),
    AdminPolicyTooWeak: t(
      'Pravidlá pre zmenu pravidiel musia byť aspoň také prísne ako pravidlá rozhodnutí: rovnako dlhý časový zámok, veto pre každú rolu, ktorá môže vetovať rozhodnutie alebo ktorú rozhodnutie vyžaduje, a časový zámok vždy, keď rozhodnutie nejakú rolu vyžaduje.',
    ),
    CosignerHoldsSignerRole: t('Spolupodpisovateľ nemôže mať rolu, ktorú má vlastný kľúč TI.'),
    CosignersMeetAQuorum: t(
      'Spolupodpisovatelia by sami dosiahli kvórum. Prah politiky musí byť vyšší ako počet ich rolí.',
    ),
    CosignerSharesSignerKey: t(
      'Kľúč nemôže byť zároveň kľúčom TI a kľúčom spolupodpisovateľa. Uvádza ho DID spolupodpisovateľa, alebo má toto DID za správcu DID tejto TI; najprv treba záznam odtiaľ odstrániť.',
    ),
    InvalidAccreditedUntil: t(
      'Koniec akreditácie TI musí byť v budúcnosti. Nastavuje ho TAO, rovnaký ako v osvedčení o akreditácii.',
    ),
    InvalidTtl: t(
      'Platnosť návrhu je mimo rozsahu, ktorý kontrakt pripúšťa: aspoň o deň dlhšia než najdlhší časový zámok TI a najviac 365 dní.',
    ),
    Unsatisfiable: t(
      'Bez tohto kľúča by sa niektoré pravidlo už nedalo splniť: počítajú sa len roly, ktorých kľúč register DID ešte uvádza. Ak počas časového zámku niektorému kľúču TI skončila platnosť, obnovte ho v DID dokumente a zmenu vykonajte znova — ostáva otvorená do konca svojej lehoty.',
    ),
    CannotVetoOwnRemoval: t(
      'Kľúč nemôže vetovať vlastné odobratie ani výmenu — inak by kompromitovaný kľúč zablokoval rotáciu.',
    ),
    VetoNotAllowed: t(
      'Rola tohto kľúča nemá podľa pravidla právo veta. Stiahnuť návrh môže len kľúč, ktorý ho otvoril.',
    ),
    SignerRetired: t(
      'Tento kľúč už signatárom bol a bol odobratý alebo vymenený; znova pridať ho nemožno. Použite nový kľúč.',
    ),
    UnknownCertificate: t(
      'Register licencií túto licenciu nepozná — záznam vzniká až po jej vyzdvihnutí.',
    ),
    NotCertificateIssuer: t('Licenciu vydala iná TI.'),
    CertificateRevoked: t('Odňatá licencia zostáva odňatá.'),
    CertificateNotValid: t('Pozastaviť možno iba platnú licenciu.'),
    CertificateNotSuspended: t('Obnoviť možno iba pozastavenú licenciu.'),
    UnknownTi: t('Táto TI nie je v kontrakte nastavená.'),
    TiNotActive: t(
      'Akreditácia TI v registri dôveryhodných vydavateľov nie je platná alebo uplynula — TI nemôže zapisovať licencie, obnovovať ich, meniť pravidlá ani spolupodpisovateľov, kým ju TAO nepredĺži. Pozastaviť a odňať ich môže aj bez akreditácie.',
    ),
    NotDidController: t('Kľúč nie je platným kľúčom DID v registri DID.'),
    CosignerWithoutKey: t(
      'Register DID neuvádza pre tento DID žiadny platný kľúč — v jeho role by nikto nepodpísal ani nevetoval. Skontrolujte DID.',
    ),
    // The back-office's (plr.services.governance and views).
    RoleNotPermitted: t(
      'Tento úkon v tejto role z konzoly urobiť nemožno. Spolupodpisovateľ podpisuje a vetuje rozhodnutia o licenciách a zmeny pravidiel len vetuje; vykonáva a uzatvára kľúč TI.',
    ),
    NotYourTi: t('Vaša rola A alebo B platí len pre TI vašej organizácie.'),
    FourEyes: t(
      'Jeden človek môže dať za certifikačný orgán len jeden podpis — štvor-oký princíp. Podpísať musí niekto iný.',
    ),
    NotApproved: t('Prípad ešte neschválil druhý pracovník v back-office. Vykonať sa dá až potom.'),
    RoleNotAssigned: t(
      'Túto rolu nemáte pridelenú. Rolu A alebo B pridelí účet TI v časti Ľudia TI alebo správca zaradením do skupiny plr_governance_a alebo plr_governance_b; rolu spolupodpisovateľa má účet organizácie, ktorej DID je v nej spolupodpisovateľom TI.',
    ),
    ThresholdTooLow: t('Prah pod 2 by znamenal, že rozhoduje jediná rola.'),
    InvalidThreshold: t('Prah nemôže byť vyšší než počet rolí, ktoré majú kľúč.'),
    RoleWithoutKey: t('Povinná rola nemá žiadny kľúč — každé také rozhodnutie by sa zablokovalo.'),
    NoVetoRole: t(
      'Právo veta musí mať aspoň jedna rola s kľúčom — časový zámok, ktorý nikto nemôže prerušiť, nechráni pred ničím.',
    ),
    NoChange: t('Pravidlo už má túto hodnotu.'),
    TimelockOutOfRange: t(
      'Časový zámok je mimo povoleného rozsahu: trvalé odňatie 24 – 48 h, pozastavenie a obnovenie bez časového zámku.',
    ),
    TtlOutOfRange: t('Platnosť návrhu je mimo rozsahu, ktorý back-office podpíše.'),
    SupervisorRemoval: t(
      'Posledný kľúč orgánu dohľadu kľúčmi certifikačného orgánu odobrať nemožno.',
    ),
    UnsupportedChange: t('Takúto zmenu back-office neponúka.'),
    SigningRefused: t(
      'Back-office odmietol transakciu podpísať — nezodpovedala úkonu, ktorý schválil. Udalosť je v audit logu.',
    ),
  };
}

/**
 * Why a rule change needs the supervisory authority first, by the back-office's codes.
 * @param code - Existing role, language or refusal code selected by the caller.
 * @returns The localized weakening explanation, or the original unknown code.
 */
export function loosenReason(code) {
  return (
    {
      LowerThreshold: t('nižší prah uvoľňuje multisig'),
      DroppedRole: t('rola, ktorá prestane byť povinná, uvoľňuje multisig'),
      ShorterTimelock: t('kratší časový zámok oslabuje ochranu pred unáhleným rozhodnutím'),
      DroppedVeto: t(
        'rola, ktorá stratí právo veta, oslabuje ochranu pred unáhleným alebo kompromitovaným rozhodnutím',
      ),
      Unanimity: t(
        'jednomyseľnosť robí každú rolu nenahraditeľnou — stratou jej kľúčov sa rozhodovanie zablokuje',
      ),
      NewSigner: t('nový kľúč je nová cesta ku kvóru'),
      RemovedSigner: t('odobratie kľúča mení, kto môže dosiahnuť kvórum'),
      SupervisorKey: t('kľúč orgánu dohľadu rotuje orgán dohľadu'),
    }[code] ?? code
  );
}

/**
 * Which cosigner shares which key, and who removes the listing how: whoever holds the key controls
 * the cosigner's DID as well, so the TI can take it out itself.
 * @param shared - The shared keys the back-office or the ledger reader found.
 * @returns One sentence per key.
 */
export function sharedKeyText(shared) {
  return shared.throughController
    ? t(
        'DID spolupodpisovateľa {0} (rola {1}) má za správcu DID {2}, takže ho ovláda aj kľúč {3}. Odstráňte správcu v registri DID: revokeController({0}, {2}), aj kľúčom TI.',
        [shared.cosigner, shared.role, shared.throughController, shared.key],
      )
    : t(
        'DID spolupodpisovateľa {0} (rola {1}) uvádza kľúč {2}. Odstráňte ho z jeho DID dokumentu v registri DID: revokeVerificationMethod pre {0}, aj kľúčom TI.',
        [shared.cosigner, shared.role, shared.key],
      );
}

/**
 * A sentence for the operator, from a back-office error or a contract error.
 * @param error - Caught failure from the existing backend, browser or contract operation.
 * @returns A localized known refusal or the original server error explanation.
 */
export function explainVoteError(error) {
  const reasons = refusalReasons();
  if (error?.reason === 'CosignerSharesSignerKey' && error.payload?.shared_keys?.length)
    return [
      ...error.payload.shared_keys.map(sharedKeyText),
      t('Potom zmenu navrhnite znova.'),
    ].join(' ');
  if (error?.reason && reasons[error.reason]) return reasons[error.reason];
  if (error?.status === 502) {
    return t('back-office alebo ledger je nedostupný. Hlas sa nezaznamenal — skúste to znova.');
  }
  const name = error?.revert?.name;
  if (name && reasons[name]) return reasons[name];
  // An address without the contract answers reads with nothing to decode.
  if (error?.code === 'BAD_DATA') {
    return t(
      'Na zadanej adrese nie je kontrakt riadenia registra. Skontrolujte adresu kontraktu v stavovom riadku.',
    );
  }
  return error?.shortMessage || error?.message || String(error);
}

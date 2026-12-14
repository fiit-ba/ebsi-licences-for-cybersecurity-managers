import { readFileSync } from 'node:fs';
import {
  Contract,
  getAddress,
  isError,
  keccak256,
  toUtf8Bytes,
  type Provider,
  type Signer,
} from 'ethers';
import type { Pool } from 'pg';
import { GOVERNANCE_ABI, LIMITS } from '../../shared/governance-contract.ts';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';
import { jwkAddress } from '../ebsi/runtime.ts';
import { adminCoversAll, type GovernancePolicy, type PolicyKind } from './admin-policy.ts';
import type { TaoContracts } from './tao-contracts.ts';

/** The roles of component 10.2, as the contract numbers them. */
const roles = { A: 1, B: 2, C: 3 } as const;
const kinds = ['suspend', 'revoke', 'reinstate', 'admin'] as const;

/** One policy as contracts/config/*.json writes it. */
interface PolicyText {
  threshold: number;
  requiredRoles?: (keyof typeof roles)[];
  vetoRoles: (keyof typeof roles)[];
  timelock?: number;
}

/** A TI's rules as contracts/config/*.json writes them. */
export interface TiRules {
  policies: Record<(typeof kinds)[number], PolicyText>;
  proposalTtl: number;
}

/**
 * The rules a TI gets here unless PLR_TI_GOVERNANCE_CONFIG names others: those of
 * contracts/config/pilot.json, two of the three roles for every decision, a 24 h timelock on a
 * revocation and as long a one on a rule change (the contract refuses a rule change that could
 * apply before the decision it would weaken), every role may veto, proposals open for 30 days.
 * One thing differs: a rule change needs both of the TI's own roles, A and B. The TI's rules and
 * keys are its own, so the cosigner (C) never counts towards changing them; it keeps its veto on
 * them, which the contract requires while it may veto a decision. The other side of it: a TI that
 * loses its A or its B key can no longer change its rules or keys, C cannot stand in for it.
 */
export const pilotRules: TiRules = {
  policies: {
    suspend: { threshold: 2, requiredRoles: [], vetoRoles: ['A', 'B', 'C'], timelock: 0 },
    revoke: { threshold: 2, requiredRoles: [], vetoRoles: ['A', 'B', 'C'], timelock: 86400 },
    reinstate: { threshold: 2, requiredRoles: [], vetoRoles: ['A', 'B', 'C'], timelock: 0 },
    admin: { threshold: 2, requiredRoles: ['A', 'B'], vetoRoles: ['A', 'B', 'C'], timelock: 86400 },
  },
  proposalTtl: 2592000,
};

/**
 * One policy as the console reads it.
 * @param policy - A policy as the configuration file writes it.
 * @returns The same policy with every field present.
 */
function readPolicy(policy: PolicyText): GovernancePolicy {
  return {
    threshold: policy.threshold,
    requiredRoles: policy.requiredRoles ?? [],
    vetoRoles: policy.vetoRoles,
    timelock: policy.timelock ?? 0,
  };
}

/**
 * Check a TI's rules the way `addTi` will, so a bad configuration fails at startup and not on
 * chain: every policy needs at least `MIN_THRESHOLD` roles and no more required roles than its
 * threshold, a timelock within `MAX_TIMELOCK`, and the rule-change policy must cover every
 * decision (`AdminPolicyTooWeak`); the proposal lifetime leaves a day past the longest timelock.
 * @param rules - The rules.
 * @param source - Where they come from, for the message.
 * @returns The rules.
 * @throws Error naming the first rule the contract would refuse.
 */
export function checkTiRules(rules: TiRules, source = 'The TI governance rules') {
  const policies = Object.fromEntries(
    kinds.map((kind) => [kind, readPolicy(rules.policies[kind])]),
  ) as Record<PolicyKind, GovernancePolicy>;
  for (const kind of kinds) {
    const policy = policies[kind];
    if (!Number.isSafeInteger(policy.threshold) || policy.threshold < LIMITS.MIN_THRESHOLD)
      throw new Error(
        `${source}: the ${kind} policy needs at least ${LIMITS.MIN_THRESHOLD} roles; a TI needs at least two roles.`,
      );
    if (policy.requiredRoles.length > policy.threshold)
      throw new Error(`${source}: the ${kind} policy requires more roles than its threshold.`);
    if (
      !Number.isSafeInteger(policy.timelock) ||
      policy.timelock < 0 ||
      policy.timelock > LIMITS.MAX_TIMELOCK
    )
      throw new Error(`${source}: the ${kind} timelock is out of range.`);
  }
  if (!adminCoversAll(policies))
    throw new Error(
      `${source}: a rule change must wait at least as long as each decision, give the veto to ` +
        'every role that may veto a decision or that a decision requires, and have a timelock ' +
        'whenever a decision requires a role (AdminPolicyTooWeak).',
    );
  const longest = Math.max(...kinds.map((kind) => policies[kind].timelock));
  if (
    rules.proposalTtl > LIMITS.MAX_PROPOSAL_TTL ||
    rules.proposalTtl < longest + LIMITS.MIN_SIGNING_WINDOW
  )
    throw new Error(
      `${source}: proposals must stay open at least a day longer than the longest timelock, and at most a year.`,
    );
  return rules;
}

/**
 * Read a TI's rules: a contracts/config/*.json file, or the pilot rules.
 * @param file - Optional path, `PLR_TI_GOVERNANCE_CONFIG`.
 * @returns The rules, as the contract will accept them.
 * @throws Error for an unreadable file, a policy without veto roles, or rules `addTi` would refuse.
 */
export function tiRules(file?: string): TiRules {
  if (!file) return checkTiRules(pilotRules);
  const rules = JSON.parse(readFileSync(file, 'utf8')) as TiRules;
  for (const kind of kinds)
    if (!rules.policies?.[kind] || !Array.isArray(rules.policies[kind].vetoRoles))
      throw new Error(`${file} names no ${kind} policy with veto roles.`);
  if (!Number.isSafeInteger(rules.proposalTtl)) throw new Error(`${file} names no proposalTtl.`);
  return checkTiRules(rules, file);
}

/**
 * The id the governance contract keeps a TI under: keccak256 of its DID.
 * @param did - TI DID.
 * @returns The 0x-hex id.
 */
export function tiIdOf(did: string) {
  return keccak256(toUtf8Bytes(did));
}

const mask = (letters: (keyof typeof roles)[] = []) =>
  letters.reduce((value, letter) => value | (1 << (roles[letter] - 1)), 0);

const didRegistryAbi = [
  'function checkController(bytes did, address controller) view returns (bool)',
];

/**
 * Whole seconds of a date, as the contract keeps times.
 * @param date - The date, or none.
 * @returns Unix seconds, or 0 for none.
 */
const seconds = (date: Date | null | undefined) => (date ? Math.floor(+date / 1000) : 0);

/**
 * Set TIs up on the governance contract as their TAO: their A and B keys, the supervisory
 * authority as role C, the configured rules (`addTi`) and the end of their accreditation; and
 * keep that accreditation current there (`setTiAttribute`) as the TAO renews or moves it.
 *
 * @param database - PostgreSQL pool.
 * @param options - Governance address, read provider, the TAO's audited ledger signer, rules
 * and the supervisory authority's DID.
 * @returns The idempotent setup operation.
 * @throws Error at creation for rules the contract would refuse with the configured cosigner.
 * @remarks The contract checks what the back-office cannot vouch for: that the TI is the TAO's
 * live accreditation in the Trusted Issuers Registry and that every key is a valid key of the
 * TI's DID. It cannot read the accreditation's end from its credential: the TAO states it, and
 * the back-office states the same end as the credential it issued. Each TAO has its own
 * contract, and its TIs are set up on it.
 */
export function tiGovernanceSetup(
  database: Pool,
  options: {
    provider: Provider;
    /** The TI's TAO's pair; one deployed first if the back-office deploys them. */
    pairOf(taoId: string): Promise<TaoContracts | undefined>;
    taoSigner(organizationId: string, pair: TaoContracts): Promise<Signer>;
    rules: TiRules;
    supervisorDid?: string;
  },
) {
  checkTiRules(options.rules);
  // The cosigners alone must meet no policy: with the supervisory authority's one role, no
  // threshold of 1, which MIN_THRESHOLD already refuses.
  const cosignerRoles = options.supervisorDid ? 1 : 0;
  for (const kind of kinds)
    if (options.rules.policies[kind].threshold <= cosignerRoles)
      throw new Error(
        `The ${kind} policy could be met by the cosigners alone (CosignersMeetAQuorum).`,
      );

  /**
   * The time on the chain now.
   * @returns Unix seconds of the latest block.
   */
  async function chainNow() {
    const block = await options.provider.getBlock('latest');
    if (!block) throw new Error('The governance chain clock is unavailable.');
    return block.timestamp;
  }

  return {
    /**
     * Set one TI up, once per contract: the contract is asked whether it knows the TI. A TI it
     * knows gets its current attribute and accreditation end there when either changed.
     * @param organizationId - TI organization UUID.
     * @returns `configured` once the contract knows the TI, or `pending` with the reason.
     * @throws RPC, KMS or contract errors from the setup transaction.
     */
    async ensure(
      organizationId: string,
    ): Promise<{ state: 'configured' } | { state: 'pending'; reason: string }> {
      const {
        rows: [ti],
      } = await database.query(
        `SELECT ti.id,ti.did,ti.tir_attribute_id,ti.governance_configured_at,ti.accredited_until,
           tao.id AS tao_id,tao.did AS tao_did,tao.accredited_until AS tao_accredited_until
         FROM accredited_organizations ti JOIN accredited_organizations tao ON tao.id=ti.parent_id
         WHERE ti.id=$1 AND ti.kind='ti'`,
        [organizationId],
      );
      if (!ti?.did || !/^0x[0-9a-f]{64}$/.test(ti.tir_attribute_id ?? ''))
        return {
          state: 'pending',
          reason: 'The TI is not accredited in the Trusted Issuers Registry yet.',
        };
      // The end the contract enforces is the TAO's word: the TI's own, never past its TAO's.
      const until = seconds(ti.accredited_until);
      if (!until) return { state: 'pending', reason: 'The TI has no accreditation end date.' };
      const taoUntil = seconds(ti.tao_accredited_until);
      if (taoUntil && until > taoUntil)
        return {
          state: 'pending',
          reason: "The TI's accreditation ends after its TAO's; the TAO cannot vouch for it.",
        };
      // The TI is set up on its TAO's own governance contract.
      const pair = await options.pairOf(ti.tao_id);
      if (!pair)
        return { state: 'pending', reason: "The TI's TAO has no governance contract yet." };
      const address = pair.governance;
      const reader = new Contract(address, GOVERNANCE_ABI, options.provider);
      // The chain decides, not the flag: a contract deployed again knows no TI yet.
      const tiId = tiIdOf(ti.did);
      const read = () =>
        reader.getTi(tiId).then(
          (value) => value as { attributeId: string; accreditedUntil: bigint },
          (error: unknown) => {
            if (isError(error, 'CALL_EXCEPTION')) return undefined;
            throw error;
          },
        );
      const known = await read();
      const now = await chainNow();
      // What the contract should say of a TI it knows: its current attribute and end. An end
      // that has come cannot be stated (`InvalidAccreditedUntil`); the soonest one can, so a TI
      // whose accreditation the TAO ended stops acting on chain within the minute.
      let target: number | undefined;
      if (known) {
        const chainUntil = Number(known.accreditedUntil);
        if (until > now) {
          if (known.attributeId.toLowerCase() !== ti.tir_attribute_id || chainUntil !== until)
            target = until;
        } else if (chainUntil === 0 || chainUntil > now + 60) target = now + 60;
      }
      let added = false;
      if (!known || target) {
        if ((await reader.taoDid()) !== ti.tao_did)
          return { state: 'pending', reason: 'The governance contract belongs to another TAO.' };
        const tao = await options.taoSigner(ti.tao_id, pair);
        // Governance has no owner: any key the DID Registry lists for the TAO's DID is the TAO.
        const didRegistry = new Contract(
          await reader.didRegistry(),
          didRegistryAbi,
          options.provider,
        );
        if (!(await didRegistry.checkController(toUtf8Bytes(ti.tao_did), await tao.getAddress())))
          return {
            state: 'pending',
            reason: "The TAO's key is not listed in the TAO's DID yet.",
          };
        const writer = new Contract(address, GOVERNANCE_ABI, tao);
        if (!known) {
          if (until <= now)
            return { state: 'pending', reason: "The TI's accreditation has ended." };
          const { rows: keys } = await database.query(
            `SELECT purpose,public_jwk FROM issuer_signing_keys WHERE organization_id=$1 AND active
             AND purpose IN ('governance_role_a','governance_role_b') ORDER BY purpose`,
            [organizationId],
          );
          if (keys.length !== 2)
            return { state: 'pending', reason: 'The TI has no active A and B keys.' };
          const setup = {
            did: ti.did,
            attributeId: ti.tir_attribute_id,
            signers: keys.map((key) => jwkAddress(key.public_jwk)),
            roles: keys.map((key) => (key.purpose === 'governance_role_a' ? roles.A : roles.B)),
            cosigners: options.supervisorDid ? [{ did: options.supervisorDid, role: roles.C }] : [],
            policies: kinds.map((kind) => {
              const policy = options.rules.policies[kind];
              return {
                threshold: policy.threshold,
                requiredRoleMask: mask(policy.requiredRoles),
                vetoRoleMask: mask(policy.vetoRoles),
                timelock: policy.timelock ?? 0,
              };
            }),
            proposalTtl: options.rules.proposalTtl,
            accreditedUntil: until,
          };
          try {
            const sent = await writer.addTi(setup);
            const receipt = await sent.wait(1, 120_000);
            if (!receipt || receipt.status !== 1)
              throw new Error('The TI setup was not confirmed.');
          } catch (error) {
            // A lost response may still have set the TI up.
            if (!(await read())) throw error;
          }
          added = true;
        } else {
          // A renewal, a new attribute after a withdrawal, a TI set up before the contract kept
          // an end (0), or an end the TAO brought forward.
          const end = target!;
          try {
            const sent = await writer.setTiAttribute(tiId, ti.tir_attribute_id, end);
            const receipt = await sent.wait(1, 120_000);
            if (!receipt || receipt.status !== 1)
              throw new Error('The accreditation change was not confirmed.');
          } catch (error) {
            const after = await read();
            const name = (error as { revert?: { name?: string } }).revert?.name;
            // The registry no longer accredits the TI under its attribute: on chain it is not
            // accredited already, and its TAO acts in the registry first.
            if (name === 'TiNotActive')
              return {
                state: 'pending',
                reason:
                  'The Trusted Issuers Registry does not accredit the TI under its attribute.',
              };
            if (
              !after ||
              after.attributeId.toLowerCase() !== ti.tir_attribute_id ||
              Number(after.accreditedUntil) !== end
            )
              throw error;
          }
          await transaction(database, (client) =>
            appendAudit(client, {
              event: 'organization.governance_accreditation_changed',
              organizationId,
              detail: {
                ti_id: tiId,
                contract: getAddress(address),
                attribute: ti.tir_attribute_id,
                accredited_until: new Date(end * 1000).toISOString(),
              },
            }),
          );
        }
      }
      if (ti.governance_configured_at && !added) return { state: 'configured' };
      await transaction(database, async (client) => {
        const { rowCount } = await client.query(
          'UPDATE accredited_organizations SET governance_configured_at=clock_timestamp() WHERE id=$1 AND (governance_configured_at IS NULL OR $2)',
          [organizationId, added],
        );
        if (rowCount)
          await appendAudit(client, {
            event: 'organization.governance_configured',
            organizationId,
            detail: { ti_id: tiId, contract: address },
          });
      });
      return { state: 'configured' };
    },
  };
}

/** Idempotent per-TI governance setup. */
export type TiGovernanceSetup = ReturnType<typeof tiGovernanceSetup>;

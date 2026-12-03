import {
  Contract,
  EventLog,
  getAddress,
  type Provider,
  type Signer,
  type ContractTransactionResponse,
} from 'ethers';
import type { Pool, PoolClient } from 'pg';
import { GOVERNANCE_ABI, PROPOSAL_STATES } from '../../shared/governance-contract.ts';
import type { GovernanceAlertAudience } from '../../shared/notifications.ts';
import { didControl, readTiStanding } from '../../shared/ti-standing.ts';
import { transaction } from '../adapters/transaction.ts';
import { appendAudit } from '../audit/journal.ts';
import type { Protection } from '../issuance/protection.ts';
import {
  assessAdminChange,
  governanceBounds,
  governanceRoles,
  policyKinds,
  type GovernanceConfiguration,
} from './admin-policy.ts';
import { organizationOfDid, raiseAlert } from './alerts.ts';
import { rolesIn, type ConsoleLedger } from './console-ledger.ts';
import { reopenCase } from './reopen.ts';

/** A governance contract the watcher reads, with the block it was deployed in. */
export interface WatchedContract {
  governance: string;
  block: number;
}

/** A ballot as the watcher keeps it. */
interface BallotRow {
  contract: string;
  kind: 'status' | 'admin';
  ballot_id: string;
  ti_id: string;
  proposer: string;
  action: number;
  state: string;
  roles_signed: number;
  roles_lapsed: number;
  proposer_retired: boolean;
  assessed: boolean;
}

const zeroHash = '0x' + '00'.repeat(32);
const ROLE_A = 1;
const ROLE_C = 3;

/**
 * The name of a contract error a call reverted with, if any.
 * @param error - Ethers error.
 * @returns The custom error's name.
 */
function revertName(error: unknown) {
  return (error as { revert?: { name?: string } })?.revert?.name;
}

/**
 * Who hears of a decision's signatures: the TI, and the supervisory authority when role C may
 * veto it.
 * @param vetoRoles - The roles that may veto the decision.
 * @returns The audience.
 */
function vetoAudience(vetoRoles: string[]): GovernanceAlertAudience[] {
  return vetoRoles.includes('C') ? ['ti', 'supervisor'] : ['ti'];
}

/**
 * Watch every governance contract of the installation: read its events into the ballots it
 * follows, and its views into alerts, and do what anyone may do so that nothing waits on a
 * person: expire a proposal that reads EXPIRED, and close an orphan of a key that lost its role.
 *
 * Alerts raised here: a cosigner change (and the open proposals it ended), role C held by
 * another DID than the supervisory authority's, a signature on an approved decision that
 * stopped counting (its key lapsed in the DID Registry, or was removed) and one that counts
 * again (the key listed again: the signature, and maybe the quorum, comes back on the original
 * timelock), an approval about to lapse, a rule change that loosens a policy, a closed orphan,
 * and a TI accreditation that ends within the warning period. And, from EBSI's registries, what
 * changes there without an event on the contract: a TI that stopped counting as accredited (or a
 * whole pair that winds down with its TAO), a signer key about to lapse or lapsed, a cosigner's DID
 * that lists a key of the TI or of another cosigner, and a signature such a key gave in the role of
 * another DID than its own.
 *
 * @param database - PostgreSQL pool.
 * @param options - Chain, provider, the contracts, each contract's console reader, the keys of a
 * TI held here that may close its proposals, the supervisory authority's DID, field protection
 * for reopened cases, confirmations and warning periods.
 * @returns The watch run.
 */
export function governanceWatch(
  database: Pool,
  options: {
    chainId: number;
    provider: Provider;
    contracts(): Promise<WatchedContract[]>;
    ledgerFor(contract: string): Promise<ConsoleLedger | undefined>;
    /** The TI's keys held here, in the order to try them: A, then B. */
    closersFor?(issuerDid: string, contract: string): Promise<Signer[]>;
    supervisorDid?: string;
    protection?: Protection;
    confirmations?: number;
    /** How long before an approval lapses its signers and veto holders are told (s). */
    lapseWarningSeconds?: number;
    /** How long before a TI's accreditation ends its TAO is told (days). */
    accreditationWarningDays?: number;
    /** How long before a signer key's window in the DID Registry ends its TI is told (days). */
    keyWarningDays?: number;
    /** How often each TI's keys and accreditation are looked at again (s). */
    standingSeconds?: number;
    /** Whether to expire on chain the proposals that read EXPIRED (frees the licence's slot). */
    expireOnChain?: boolean;
    /** How many blocks one run reads at most, per contract. */
    blocksPerRun?: number;
  },
) {
  const {
    chainId,
    provider,
    confirmations = 1,
    lapseWarningSeconds = 86_400,
    accreditationWarningDays = 30,
    keyWarningDays = 30,
    standingSeconds = 300,
    expireOnChain = true,
    blocksPerRun = 20_000,
  } = options;
  const bounds = governanceBounds();

  /**
   * The DID of a TI the contract knows, kept once read.
   * @param client - Connection.
   * @param reader - The contract.
   * @param contract - Its address.
   * @param tiId - The TI's id.
   * @returns Its DID.
   */
  async function didOf(
    client: Pick<PoolClient, 'query'>,
    reader: Contract,
    contract: string,
    tiId: string,
  ) {
    const {
      rows: [known],
    } = await client.query<{ did: string }>(
      'SELECT did FROM governance_tis WHERE contract=$1 AND ti_id=$2',
      [contract, tiId],
    );
    if (known) return known.did;
    const did = String((await reader.getTi(tiId)).did);
    await client.query(
      `INSERT INTO governance_tis (contract, ti_id, did) VALUES ($1,$2,$3)
       ON CONFLICT (contract, ti_id) DO NOTHING`,
      [contract, tiId, did],
    );
    return did;
  }

  /**
   * Read a window of a contract's events into the ballots and alerts.
   * @param reader - The contract.
   * @param contract - Its address.
   * @param from - First block.
   * @param to - Last block.
   * @returns Completion, the cursor moved past the window.
   */
  async function scan(reader: Contract, contract: string, from: number, to: number) {
    const events = (await reader.queryFilter('*', from, to)).filter(
      (log): log is EventLog => log instanceof EventLog,
    );
    const setups = new Set(
      events.filter((event) => event.eventName === 'TiConfigured').map((e) => e.transactionHash),
    );
    await transaction(database, async (client) => {
      for (const event of events) {
        const args = event.args;
        const kind = event.eventName.startsWith('Admin') ? 'admin' : 'status';
        const id = String(args[0]);
        switch (event.eventName) {
          case 'TiConfigured':
            await client.query(
              `INSERT INTO governance_tis (contract, ti_id, did) VALUES ($1,$2,$3)
               ON CONFLICT (contract, ti_id) DO NOTHING`,
              [contract, String(args.tiId).toLowerCase(), String(args.did)],
            );
            break;
          case 'ProposalCreated':
          case 'AdminProposalCreated':
            await client.query(
              `INSERT INTO governance_ballots
                 (contract, kind, ballot_id, ti_id, proposer, action, status_key, opened_block)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
              [
                contract,
                kind,
                id,
                String(args.tiId).toLowerCase(),
                getAddress(String(args.proposer)),
                Number(kind === 'admin' ? args.action : args.actionType),
                kind === 'status' ? String(args.statusKey).toLowerCase() : null,
                event.blockNumber,
              ],
            );
            break;
          case 'ProposalSigned':
          case 'AdminProposalSigned':
            // A fresh signature in a role: it counts again because someone signed, not because a
            // key came back.
            await client.query(
              `UPDATE governance_ballots SET roles_lapsed = roles_lapsed & ~(1 << ($4::int - 1))::smallint
               WHERE contract=$1 AND kind=$2 AND ballot_id=$3`,
              [contract, kind, id, Number(args.role)],
            );
            await roleOfSignature(client, reader, contract, kind, event);
            break;
          case 'ProposalExecuted':
          case 'ProposalCancelled':
          case 'ProposalExpired':
          case 'AdminProposalExecuted':
          case 'AdminProposalCancelled':
          case 'AdminProposalExpired':
            await client.query(
              `UPDATE governance_ballots SET closed_on_chain = true, state = $4
               WHERE contract=$1 AND kind=$2 AND ballot_id=$3`,
              [
                contract,
                kind,
                id,
                event.eventName.endsWith('Executed')
                  ? 'executed'
                  : event.eventName.endsWith('Cancelled')
                    ? 'cancelled'
                    : 'expired',
              ],
            );
            break;
          case 'SignerRemoved':
          case 'SignerReplaced': {
            // The key no longer holds a role: what it opened and nobody else backs is an orphan
            // any signer may close.
            const retired = getAddress(
              String(event.eventName === 'SignerRemoved' ? args.signer : args.previous),
            );
            await client.query(
              `UPDATE governance_ballots SET proposer_retired = true
               WHERE contract=$1 AND ti_id=$2 AND proposer=$3 AND NOT closed_on_chain`,
              [contract, String(args.tiId).toLowerCase(), retired],
            );
            break;
          }
          case 'CosignersChanged':
            await cosignersChanged(
              client,
              reader,
              contract,
              event,
              setups.has(event.transactionHash),
            );
            break;
        }
      }
      await client.query(
        `INSERT INTO governance_watch_cursors (contract, chain_id, scanned_block) VALUES ($1,$2,$3)
         ON CONFLICT (contract) DO UPDATE SET scanned_block = $3, updated_at = clock_timestamp()`,
        [contract, chainId, to],
      );
    });
  }

  /**
   * A signature gives a key one role: a TI key its own, any other the role of the first cosigner
   * whose DID lists it. A cosigner whose key another cosigner's DID lists too may so have signed in
   * a role that is not its own: tell it, to sign with a key only its own DID lists.
   * @param client - The scan's transaction.
   * @param reader - The contract.
   * @param contract - Its address.
   * @param kind - Status proposal or rule change.
   * @param event - The signing event.
   * @returns Completion.
   */
  async function roleOfSignature(
    client: PoolClient,
    reader: Contract,
    contract: string,
    kind: 'status' | 'admin',
    event: EventLog,
  ) {
    const id = String(event.args[0]);
    const signer = getAddress(String(event.args.signer));
    const given = governanceRoles[Number(event.args.role) - 1];
    // The cosigners in force when it was given, as the events before it set them.
    const {
      rows: [ti],
    } = await client.query<{ did: string; cosigners: { did: string; role: number }[] | null }>(
      `SELECT t.did, t.cosigners FROM governance_ballots b
       JOIN governance_tis t ON t.contract = b.contract AND t.ti_id = b.ti_id
       WHERE b.contract=$1 AND b.kind=$2 AND b.ballot_id=$3`,
      [contract, kind, id],
    );
    const cosigners = (ti?.cosigners ?? []).map((cosigner) => ({
      did: cosigner.did,
      role: governanceRoles[cosigner.role - 1],
    }));
    // Only a cosigner's role can be another's, and only where there are several.
    if (cosigners.length < 2 || !cosigners.some((cosigner) => cosigner.role === given)) return;
    const control = didControl(provider, await reader.didRegistry());
    const listing = [];
    for (const cosigner of cosigners)
      if (await control.controls(cosigner.did, signer)) listing.push(cosigner);
    if (!listing.some((cosigner) => cosigner.role !== given)) return;
    await raiseAlert(client, {
      kind: 'signature_role_mismatch',
      subject: `${contract}:${event.transactionHash}:${event.index}`,
      organizationId: await organizationOfDid(client, ti.did),
      audience: ['supervisor', 'tao', 'ti'],
      detail: {
        kind,
        ballot_id: id,
        ti_did: ti.did,
        contract,
        signer,
        role: given,
        listed_by: listing,
        block: event.blockNumber,
      },
    });
  }

  /**
   * A TI's cosigners were set: at its setup, or changed by the TAO. Tell the supervisory
   * authority when role C is not its DID, and everyone concerned when a change ended the TI's
   * open proposals and rule changes.
   * @param client - The scan's transaction.
   * @param reader - The contract.
   * @param contract - Its address.
   * @param event - The event.
   * @param setup - Whether the TI was set up in the same transaction.
   * @returns Completion.
   */
  async function cosignersChanged(
    client: PoolClient,
    reader: Contract,
    contract: string,
    event: EventLog,
    setup: boolean,
  ) {
    const tiId = String(event.args.tiId).toLowerCase();
    const cosigners = [...event.args.cosigners].map((cosigner: { did: string; role: bigint }) => ({
      did: String(cosigner.did),
      role: Number(cosigner.role),
    }));
    const did = await didOf(client, reader, contract, tiId);
    const organizationId = await organizationOfDid(client, did);
    const {
      rows: [known],
    } = await client.query<{ cosigners: { did: string; role: number }[] | null }>(
      'SELECT cosigners FROM governance_tis WHERE contract=$1 AND ti_id=$2 FOR UPDATE',
      [contract, tiId],
    );
    const previous = known?.cosigners ?? null;
    await client.query('UPDATE governance_tis SET cosigners=$3 WHERE contract=$1 AND ti_id=$2', [
      contract,
      tiId,
      JSON.stringify(cosigners),
    ]);
    const occurrence = `${contract}:${event.transactionHash}:${event.index}`;
    const supervisorHoldsC = cosigners.some(
      (cosigner) => cosigner.did === options.supervisorDid && cosigner.role === ROLE_C,
    );
    if (options.supervisorDid && !supervisorHoldsC)
      await raiseAlert(client, {
        kind: 'supervisor_not_cosigner',
        subject: occurrence,
        organizationId,
        audience: ['supervisor', 'tao', 'ti'],
        detail: {
          ti_did: did,
          contract,
          cosigners,
          supervisor_did: options.supervisorDid,
          block: event.blockNumber,
        },
      });
    // The same list again ends nothing; a list the watcher never saw is taken as a change.
    const same =
      previous !== null &&
      previous.length === cosigners.length &&
      previous.every((c, i) => c.did === cosigners[i].did && c.role === cosigners[i].role);
    if (setup || same) return;
    const { rows: ended } = await client.query<{
      kind: string;
      ballot_id: string;
      action: number;
      state: string;
    }>(
      `SELECT kind, ballot_id::text, action, state FROM governance_ballots
       WHERE contract=$1 AND ti_id=$2 AND NOT closed_on_chain AND opened_block <= $3
         AND state IN ('proposed','approved')`,
      [contract, tiId, event.blockNumber],
    );
    await raiseAlert(client, {
      kind: 'cosigners_changed',
      subject: occurrence,
      organizationId,
      audience: ['supervisor', 'tao', 'ti'],
      detail: {
        ti_did: did,
        contract,
        cosigners,
        previous,
        supervisor_removed: Boolean(
          options.supervisorDid &&
          previous?.some((c) => c.did === options.supervisorDid && c.role === ROLE_C) &&
          !supervisorHoldsC,
        ),
        ended_proposals: ended.filter((b) => b.kind === 'status').map((b) => b.ballot_id),
        ended_rule_changes: ended.filter((b) => b.kind === 'admin').map((b) => b.ballot_id),
        ended_approved_revocations: ended.filter(
          (b) => b.kind === 'status' && b.action === 1 && b.state === 'approved',
        ).length,
        block: event.blockNumber,
      },
    });
  }

  /**
   * Send a transaction anyone of the TI's keys may send, trying each key held here until the
   * contract accepts the call.
   * @param keys - The TI's keys held here.
   * @param contract - The contract.
   * @param name - Function name.
   * @param args - The arguments to send with, made once a key may send the call.
   * @param trial - The arguments the call is tried with first.
   * @returns The sent transaction, or the contract's refusal when no key may send it.
   */
  async function sendWithAny(
    keys: Signer[],
    contract: string,
    name: string,
    args: () => Promise<unknown[]>,
    trial: unknown[],
  ): Promise<{ sent?: ContractTransactionResponse; refusal?: string }> {
    let refusal: string | undefined;
    for (const key of keys) {
      const method = new Contract(contract, GOVERNANCE_ABI, key).getFunction(name);
      try {
        await method.staticCall(...trial);
      } catch (error) {
        refusal = revertName(error) ?? refusal ?? 'unavailable';
        continue;
      }
      return { sent: await method(...(await args())) };
    }
    return { refusal };
  }

  /**
   * Read one ballot's view and act on what changed since the last read.
   * @param reader - The contract.
   * @param ledger - The contract's console reader (rules, rule changes).
   * @param row - The ballot as kept.
   * @param now - Chain time.
   * @param block - Chain head.
   * @returns Completion.
   */
  async function refresh(
    reader: Contract,
    ledger: ConsoleLedger,
    row: BallotRow,
    now: number,
    block: number,
  ) {
    const view =
      row.kind === 'status'
        ? await reader.getProposal(row.ballot_id)
        : await reader.getAdminProposal(row.ballot_id);
    const state = PROPOSAL_STATES[Number(view.state)];
    const mask = Number(view.rolesSignedMask);
    const executableAt = Number(view.executableAt);
    const expiresAt = Number(view.expiresAt ?? 0);
    const did = await didOf(database, reader, row.contract, row.ti_id);
    const organizationId = await organizationOfDid(database, did);
    let config: GovernanceConfiguration | undefined;
    const configuration = async () => (config ??= await ledger.configuration(did));
    const policyKind =
      row.kind === 'admin' ? 'admin' : (['suspend', 'revoke', 'reinstate'] as const)[row.action];
    const facts = {
      kind: row.kind,
      ballot_id: row.ballot_id,
      ti_did: did,
      contract: row.contract,
      action:
        row.kind === 'status'
          ? policyKind
          : (['add_signer', 'remove_signer', 'replace_signer', 'set_policy', 'set_proposal_ttl'][
              row.action
            ] ?? String(row.action)),
    };
    const approved = row.state === 'approved' || state === 'approved';
    const dropped = row.roles_signed & ~mask;
    const restored = row.roles_lapsed & mask;
    const lapsed = (row.roles_lapsed | (approved ? dropped : 0)) & ~mask & 0xff;
    const open = state === 'proposed' || state === 'approved';
    await transaction(database, async (client) => {
      if (open && approved && (dropped || restored)) {
        const policy = (await configuration()).policies[policyKind];
        const roles = rolesIn(mask);
        const holds =
          new Set(roles).size >= policy.threshold &&
          policy.requiredRoles.every((role) => roles.includes(role));
        for (const [which, bits] of [
          ['signature_lapsed', dropped],
          ['signature_restored', restored],
        ] as const)
          if (bits)
            await raiseAlert(client, {
              kind: which,
              subject: `${row.contract}:${row.kind}:${row.ballot_id}:${which}:${bits}:${block}`,
              organizationId,
              audience: vetoAudience(policy.vetoRoles),
              detail: {
                ...facts,
                roles: rolesIn(bits),
                roles_counting: roles,
                quorum_holds: holds,
                executable_at: new Date(executableAt * 1000).toISOString(),
                block,
              },
            });
      }
      if (state === 'approved' && expiresAt > now && expiresAt - now <= lapseWarningSeconds) {
        const policy = (await configuration()).policies[policyKind];
        await raiseAlert(client, {
          kind: 'approval_lapsing',
          subject: `${row.contract}:${row.kind}:${row.ballot_id}:lapsing:${expiresAt}`,
          organizationId,
          audience: vetoAudience(policy.vetoRoles),
          detail: {
            ...facts,
            executable_at: new Date(executableAt * 1000).toISOString(),
            expires_at: new Date(expiresAt * 1000).toISOString(),
          },
        });
      }
      if (row.kind === 'admin' && !row.assessed && open) {
        // A loosening is the supervisory authority's to veto in time (§22 of the audit).
        try {
          const change = (await ledger.adminProposal(row.ballot_id)).change;
          const loosens = assessAdminChange(change, await configuration(), bounds);
          if (loosens.length)
            await raiseAlert(client, {
              kind: 'loosening_proposed',
              subject: `${row.contract}:admin:${row.ballot_id}:loosening`,
              organizationId,
              audience: ['supervisor', 'ti'],
              detail: {
                ...facts,
                change,
                loosens: loosens.map((reason) => reason.code),
                expires_at: expiresAt ? new Date(expiresAt * 1000).toISOString() : null,
              },
            });
        } catch {
          /* A change the body's keys never sign raises nothing here. */
        }
      }
      await client.query(
        `UPDATE governance_ballots SET state=$4, roles_signed=$5, roles_lapsed=$6, executable_at=$7,
           expires_at=$8, assessed = assessed OR $9, observed_at=clock_timestamp(),
           closed_on_chain = closed_on_chain OR $4 IN ('executed','cancelled')
         WHERE contract=$1 AND kind=$2 AND ballot_id=$3`,
        [
          row.contract,
          row.kind,
          row.ballot_id,
          state,
          mask,
          lapsed,
          executableAt || null,
          expiresAt || null,
          row.kind === 'admin',
        ],
      );
    });
    if (!options.closersFor) return;
    if (state === 'expired' && expireOnChain) await expire(row, did);
    else if (
      open &&
      (row.proposer_retired || Number(await reader.roleOf(row.ti_id, row.proposer)) === 0)
    )
      await closeOrphan(reader, row, did, organizationId);
  }

  /**
   * Expire on chain a proposal that reads EXPIRED, so its licence's slot is free and an event
   * marks its end. Anyone may; one of the TI's keys held here sends it.
   * @param row - The ballot.
   * @param did - Its TI.
   * @returns Completion.
   */
  async function expire(row: BallotRow, did: string) {
    const name = row.kind === 'status' ? 'expireProposal' : 'expireAdminProposal';
    const keys = await options.closersFor!(did, row.contract).catch(() => [] as Signer[]);
    const { sent, refusal } = await sendWithAny(
      keys,
      row.contract,
      name,
      async () => [row.ballot_id],
      [row.ballot_id],
    );
    if (!sent) {
      // Closed already in storage (someone expired it): the event will say so too.
      if (refusal === 'ProposalNotOpen' || refusal === 'UnknownProposal')
        await database.query(
          'UPDATE governance_ballots SET closed_on_chain=true WHERE contract=$1 AND kind=$2 AND ballot_id=$3',
          [row.contract, row.kind, row.ballot_id],
        );
      return;
    }
    const receipt = await sent.wait(confirmations, 60_000);
    if (!receipt || receipt.status !== 1) return;
    await transaction(database, async (client) => {
      await client.query(
        `UPDATE governance_ballots SET closed_on_chain=true, state='expired'
         WHERE contract=$1 AND kind=$2 AND ballot_id=$3`,
        [row.contract, row.kind, row.ballot_id],
      );
      await appendAudit(client, {
        event: 'governance.ballot_expired',
        organizationId: (await organizationOfDid(client, did)) ?? undefined,
        detail: {
          kind: row.kind,
          ballot_id: row.ballot_id,
          ti_id: row.ti_id,
          contract: row.contract,
          transaction_hash: sent.hash,
        },
      });
    });
  }

  /**
   * Close an open proposal or rule change whose proposer no longer holds a role, so its licence (or
   * rule) is free again: one never approved, whatever its live signatures would meet (only a new
   * signature approves, and nobody may be left to give it), or an approval no quorum of live keys
   * backs any more. An approval a live quorum backs stands; the contract decides which it is. The
   * cancellation's reason hash is the hash of the journal entry that records it. A decision of the
   * back-office's own is then proposed again with the TI's current keys. One whose proposer only
   * lapsed in the DID Registry waits until a live key could propose it again.
   * @param reader - The contract.
   * @param row - The ballot.
   * @param did - Its TI.
   * @param organizationId - Its organization, when it is one of this installation's.
   * @returns Completion.
   */
  async function closeOrphan(
    reader: Contract,
    row: BallotRow,
    did: string,
    organizationId: string | null,
  ) {
    const keys = await options.closersFor!(did, row.contract).catch(() => [] as Signer[]);
    if (row.kind === 'status' && !row.proposer_retired) {
      const { rowCount } = await database.query(
        `SELECT 1 FROM licence_status_proposals WHERE onchain_proposal_id=$1
           AND lower(onchain_contract)=lower($2) AND onchain_chain_id=$3
           AND applied_at IS NULL AND closed_at IS NULL`,
        [row.ballot_id, row.contract, chainId],
      );
      let proposes = !rowCount;
      for (const key of keys)
        proposes ||= Number(await reader.roleOf(row.ti_id, await key.getAddress())) === ROLE_A;
      if (!proposes) return;
    }
    const name = row.kind === 'status' ? 'cancelProposal' : 'cancelAdminProposal';
    const trial = row.kind === 'status' ? [row.ballot_id, zeroHash] : [row.ballot_id];
    let entryHash = '';
    const { sent } = await sendWithAny(
      keys,
      row.contract,
      name,
      async () => {
        // The journal records the closing first; its hash is the cancellation's reason.
        entryHash = (
          await transaction(database, (client) =>
            appendAudit(client, {
              event: 'governance.orphan_closing',
              organizationId: organizationId ?? undefined,
              detail: {
                kind: row.kind,
                ballot_id: row.ballot_id,
                ti_id: row.ti_id,
                proposer: row.proposer,
                contract: row.contract,
              },
            }),
          )
        ).hash;
        return row.kind === 'status' ? [row.ballot_id, entryHash] : [row.ballot_id];
      },
      trial,
    );
    if (!sent) return;
    const receipt = await sent.wait(confirmations, 60_000);
    if (!receipt || receipt.status !== 1) return;
    await transaction(database, async (client) => {
      await client.query(
        `UPDATE governance_ballots SET closed_on_chain=true, state='cancelled'
         WHERE contract=$1 AND kind=$2 AND ballot_id=$3`,
        [row.contract, row.kind, row.ballot_id],
      );
      await appendAudit(client, {
        event: 'governance.orphan_closed',
        organizationId: organizationId ?? undefined,
        detail: {
          kind: row.kind,
          ballot_id: row.ballot_id,
          contract: row.contract,
          transaction_hash: sent.hash,
          reason_hash: entryHash || null,
        },
      });
      let reopened: string | undefined;
      if (row.kind === 'status') {
        // The back-office's own decision goes on with the TI's current keys.
        const {
          rows: [ended],
        } = await client.query(
          `SELECT p.*, c.credential_id FROM licence_status_proposals p
           JOIN registered_licences c ON c.id = p.licence_id
           WHERE p.onchain_proposal_id=$1 AND lower(p.onchain_contract)=lower($2) AND p.onchain_chain_id=$3
             AND p.applied_at IS NULL AND p.closed_at IS NULL
             AND p.decision IS DISTINCT FROM 'rejected' AND p.withdrawal_requested_at IS NULL
           FOR UPDATE OF p`,
          [row.ballot_id, row.contract, chainId],
        );
        if (ended) {
          await client.query(
            `UPDATE licence_status_proposals SET onchain_state='cancelled', closed_at=clock_timestamp(),
               delivery_attempted_at=clock_timestamp(), delivery_failed=false, delivery_uncertain=false
             WHERE id=$1`,
            [ended.id],
          );
          reopened = await reopenCase(client, options.protection, ended, 'orphan_closed');
        }
      }
      await raiseAlert(client, {
        kind: 'orphan_closed',
        subject: `${row.contract}:${row.kind}:${row.ballot_id}:orphan`,
        organizationId,
        audience: ['ti', 'supervisor'],
        detail: {
          kind: row.kind,
          ballot_id: row.ballot_id,
          ti_did: did,
          contract: row.contract,
          proposer: row.proposer,
          transaction_hash: sent.hash,
          ...(reopened ? { reopened_case: reopened } : {}),
        },
      });
    });
  }

  /**
   * Look at a TI's keys and accreditation in EBSI's registries, and tell what changed there since
   * the last look: none of it is an event of the governance contract.
   * @param ledger - The contract's console reader (rules).
   * @param contract - The contract.
   * @param tiId - The TI's id on it.
   * @param now - Chain time.
   * @param block - Chain head.
   * @returns Completion, the findings kept for the next look.
   */
  async function checkStanding(
    ledger: ConsoleLedger,
    contract: string,
    tiId: string,
    now: number,
    block: number,
  ) {
    const standing = await readTiStanding(provider, contract, tiId);
    const { policies } = await ledger.configuration(standing.did);
    const liveRoles = standing.signers.filter((signer) => signer.live).map((s) => s.role);
    // The decisions a role is needed for: required by their policy, or able to veto them.
    const neededFor = (role: string) =>
      policyKinds.filter(
        (kind) =>
          policies[kind].requiredRoles.includes(role) || policies[kind].vetoRoles.includes(role),
      );
    const found = {
      accredited: standing.accredited,
      lapsed: standing.signers.filter((signer) => !signer.live).map((signer) => signer.address),
      shared: standing.sharedKeys.map((key) => `${key.cosigner}|${key.key}`),
    };
    await transaction(database, async (client) => {
      const {
        rows: [known],
      } = await client.query<{ standing: typeof found | null }>(
        'SELECT standing FROM governance_tis WHERE contract=$1 AND ti_id=$2 FOR UPDATE',
        [contract, tiId],
      );
      if (!known) return;
      const before = known.standing;
      const organizationId = await organizationOfDid(client, standing.did);
      const facts = { ti_did: standing.did, contract, block };
      const everyone: GovernanceAlertAudience[] = ['ti', 'tao', 'supervisor'];
      if (!standing.accredited && before?.accredited !== false)
        await raiseAlert(client, {
          kind: 'accreditation_lost',
          subject: `${contract}:${tiId}:unaccredited:${block}`,
          organizationId,
          audience: everyone,
          detail: { ...facts, cause: standing.loss, tao_did: standing.taoDid },
        });
      for (const signer of standing.signers) {
        const role = {
          signer: signer.address,
          role: signer.role,
          needed_for: neededFor(signer.role),
        };
        if (!signer.live && !before?.lapsed.includes(signer.address))
          await raiseAlert(client, {
            kind: 'signer_key_lapsed',
            subject: `${contract}:${tiId}:${signer.address}:lapsed:${block}`,
            organizationId,
            audience: ['ti', 'tao'],
            detail: { ...facts, ...role, role_present: liveRoles.includes(signer.role) },
          });
        if (signer.expiresAt !== null && signer.expiresAt - now <= keyWarningDays * 86_400)
          await raiseAlert(client, {
            kind: 'signer_key_expiring',
            subject: `${contract}:${tiId}:${signer.address}:expiring:${signer.expiresAt}`,
            organizationId,
            audience: ['ti', 'tao'],
            detail: {
              ...facts,
              ...role,
              expires_at: new Date(signer.expiresAt * 1000).toISOString(),
              last_of_role: liveRoles.filter((live) => live === signer.role).length === 1,
            },
          });
      }
      for (const key of standing.sharedKeys)
        if (!before?.shared.includes(`${key.cosigner}|${key.key}`))
          await raiseAlert(client, {
            kind: 'cosigner_key_shared',
            subject: `${contract}:${tiId}:${key.key}:shared:${block}:${key.cosigner}`,
            organizationId,
            audience: everyone,
            detail: {
              ...facts,
              signer: key.key,
              cosigner_did: key.cosigner,
              cosigner_role: key.role,
              owner: key.owner,
              owner_did: key.ownerDid,
              owner_role: key.ownerRole,
              through_controller: key.throughController || null,
            },
          });
      await client.query(
        `UPDATE governance_tis SET standing=$3, standing_checked_at=clock_timestamp()
         WHERE contract=$1 AND ti_id=$2`,
        [contract, tiId, JSON.stringify(found)],
      );
    });
  }

  /**
   * Remind each TI and its TAO that its accreditation ends within the warning period: past it,
   * the contract treats the TI as not accredited (§17).
   * @returns Completion.
   */
  async function accreditationEnding() {
    const { rows } = await database.query(
      `SELECT id, did, accredited_until FROM accredited_organizations
       WHERE kind='ti' AND revoked_at IS NULL AND did<>'' AND accredited_until > clock_timestamp()
         AND accredited_until <= clock_timestamp() + make_interval(days => $1)`,
      [accreditationWarningDays],
    );
    for (const row of rows)
      await raiseAlert(database, {
        kind: 'accreditation_ending',
        subject: `${row.id}:${row.accredited_until.toISOString()}`,
        organizationId: row.id,
        audience: ['tao', 'ti'],
        detail: { ti_did: row.did, accredited_until: row.accredited_until.toISOString() },
      });
  }

  /**
   * Read a contract's events up to the stable head (at most `blocksPerRun` blocks).
   * @param watched - The contract.
   * @param stable - The last block to read.
   * @returns How many blocks were read, and whether the cursor reached `stable`.
   */
  async function catchUp(watched: WatchedContract, stable: number) {
    const contract = getAddress(watched.governance);
    const reader = new Contract(contract, GOVERNANCE_ABI, provider);
    const {
      rows: [cursor],
    } = await database.query<{ scanned_block: string }>(
      'SELECT scanned_block FROM governance_watch_cursors WHERE contract=$1',
      [contract],
    );
    let from = cursor ? Number(cursor.scanned_block) + 1 : watched.block;
    const last = Math.min(stable, from + blocksPerRun - 1);
    let blocks = 0;
    while (from <= last) {
      const to = Math.min(last, from + 1999);
      await scan(reader, contract, from, to);
      blocks += to - from + 1;
      from = to + 1;
    }
    return { blocks, complete: last >= stable };
  }

  return {
    /**
     * One run: read each contract's new events, then every ballot still open, then its TIs' keys
     * and accreditation in EBSI's registries when it is time again, then the accreditation dates.
     * @returns How many blocks were read and ballots refreshed.
     * @throws RPC or database errors; the next run goes on from where this one stopped.
     */
    async watch() {
      let blocks = 0;
      let ballots = 0;
      const head = await provider.getBlockNumber();
      const latest = await provider.getBlock(head);
      if (!latest) throw new Error('The governance chain clock is unavailable.');
      const stable = head - confirmations + 1;
      for (const watched of await options.contracts()) {
        const contract = getAddress(watched.governance);
        const ledger = await options.ledgerFor(contract);
        if (!ledger) continue;
        const reader = new Contract(contract, GOVERNANCE_ABI, provider);
        blocks += (await catchUp(watched, stable)).blocks;
        const { rows } = await database.query<BallotRow>(
          `SELECT contract, kind, ballot_id::text, ti_id, proposer, action, state, roles_signed,
             roles_lapsed, proposer_retired, assessed
           FROM governance_ballots WHERE contract=$1 AND NOT closed_on_chain
           ORDER BY observed_at NULLS FIRST, ballot_id LIMIT 200`,
          [contract],
        );
        for (const row of rows) {
          try {
            await refresh(reader, ledger, row, latest.timestamp, head);
            ballots++;
          } catch (error) {
            // One ballot that cannot be read now waits behind the others.
            console.error(
              `Governance ballot ${row.kind} ${row.ballot_id} not read:`,
              (error as Error).message,
            );
            await database.query(
              'UPDATE governance_ballots SET observed_at=clock_timestamp() WHERE contract=$1 AND kind=$2 AND ballot_id=$3',
              [row.contract, row.kind, row.ballot_id],
            );
          }
        }
        const { rows: tis } = await database.query<{ ti_id: string }>(
          `SELECT ti_id FROM governance_tis WHERE contract=$1 AND (standing_checked_at IS NULL
             OR standing_checked_at <= clock_timestamp() - make_interval(secs => $2))
           ORDER BY standing_checked_at NULLS FIRST LIMIT 100`,
          [contract, standingSeconds],
        );
        for (const { ti_id } of tis) {
          try {
            await checkStanding(ledger, contract, ti_id, latest.timestamp, head);
          } catch (error) {
            console.error(`Standing of TI ${ti_id} not read:`, (error as Error).message);
            await database.query(
              'UPDATE governance_tis SET standing_checked_at=clock_timestamp() WHERE contract=$1 AND ti_id=$2',
              [contract, ti_id],
            );
          }
        }
      }
      await accreditationEnding();
      return { blocks, ballots };
    },
    /**
     * A TI's open status proposals and rule changes as the chain reads them now: what a cosigner
     * change would end. Reads the contract's new events first.
     * @param watched - The TI's TAO's contract.
     * @param tiId - The TI's contract id.
     * @returns The open ballots, and whether every event up to the head was read.
     * @throws RPC or database errors.
     */
    async openBallots(watched: WatchedContract, tiId: string) {
      const contract = getAddress(watched.governance);
      const reader = new Contract(contract, GOVERNANCE_ABI, provider);
      const { complete } = await catchUp(
        watched,
        (await provider.getBlockNumber()) - confirmations + 1,
      );
      const { rows } = await database.query<{
        kind: 'status' | 'admin';
        ballot_id: string;
        action: number;
      }>(
        `SELECT kind, ballot_id::text, action FROM governance_ballots
         WHERE contract=$1 AND ti_id=$2 AND NOT closed_on_chain ORDER BY kind, ballot_id`,
        [contract, tiId.toLowerCase()],
      );
      const open = [];
      for (const row of rows) {
        const view =
          row.kind === 'status'
            ? await reader.getProposal(row.ballot_id)
            : await reader.getAdminProposal(row.ballot_id);
        const state = PROPOSAL_STATES[Number(view.state)];
        if (state === 'proposed' || state === 'approved')
          open.push({
            kind: row.kind,
            id: row.ballot_id,
            action:
              row.kind === 'status'
                ? (['suspend', 'revoke', 'reinstate'][row.action] ?? String(row.action))
                : ([
                    'add_signer',
                    'remove_signer',
                    'replace_signer',
                    'set_policy',
                    'set_proposal_ttl',
                  ][row.action] ?? String(row.action)),
            state,
            expires_at: Number(view.expiresAt ?? 0) || null,
          });
      }
      return { open, complete };
    },
  };
}

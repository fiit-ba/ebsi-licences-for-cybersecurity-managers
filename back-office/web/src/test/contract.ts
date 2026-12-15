// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// A governance contract and its licence registry as the console reads them over JSON-RPC: each
// eth_call is decoded with the contracts' own ABI and answered by a test's function of the same
// name, and each event a test lists is served to eth_getLogs.
import {
  Interface,
  ZeroAddress,
  ZeroHash,
  getAddress,
  keccak256,
  toUtf8Bytes,
  zeroPadValue,
} from 'ethers';
import { GOVERNANCE_ABI, REGISTRY_ABI } from '../blockchain/licenceGovernanceContract.ts';
import type { Rpc } from './backend.ts';

export const GOVERNANCE = '0x' + '6'.repeat(40);
export const REGISTRY = '0x' + '7'.repeat(40);
// As the ledger gives them back: checksummed.
export const KEY_A = getAddress('0x' + 'a'.repeat(40));
export const KEY_B = getAddress('0x' + 'b'.repeat(40));
export const KEY_C = getAddress('0x' + 'c'.repeat(40));
export const TI_DID = 'did:ebsi:zTi';
export const tiId = keccak256(toUtf8Bytes(TI_DID));

const governance = new Interface(GOVERNANCE_ABI);
const registry = new Interface(REGISTRY_ABI);

/** A contract function's answer, or a revert with one of the contract's errors. */
export class Revert {
  /**
   * A revert with one of the contract's custom errors.
   * @param name - The error's name in the contract's ABI.
   * @param args - The error's arguments; none by default.
   */
  constructor(
    readonly name: string,
    readonly args: unknown[] = [],
  ) {}
}

/** An event a test has the contract emit. */
export type Event = { name: string; args: unknown[]; block?: number; transaction?: string };
/** A contract's functions by name, each answering with its result or a Revert. */
type Calls = Record<string, (...args: any[]) => unknown>;

const policy = (threshold: number, required: number, veto: number, timelock: number) => ({
  threshold,
  requiredRoleMask: required,
  vetoRoleMask: veto,
  timelock,
});

/**
 * A TI as getTi returns it: keys A and B, the supervisor as cosigner C, and the usual rules.
 * @param extra - Fields that differ from the usual TI.
 * @returns The TI, as the contract's struct.
 */
export function ti(extra: Record<string, unknown> = {}) {
  return {
    did: TI_DID,
    attributeId: ZeroHash,
    signers: [KEY_A, KEY_B],
    roles: [1, 2],
    cosigners: [{ did: 'did:ebsi:zSupervisor', role: 3 }],
    policies: [
      policy(2, 0, 0b100, 0),
      policy(2, 0b001, 0b111, 86400),
      policy(2, 0, 0b100, 0),
      policy(2, 0b001, 0b111, 86400),
    ],
    proposalTtl: 7 * 86400,
    version: 3,
    rolesPresentMask: 0b111,
    accreditedUntil: 2_000_000_000,
    ...extra,
  };
}

/**
 * A proposal on a licence as getProposal returns it.
 * @param extra - Fields that differ from an open revocation proposed by key A.
 * @returns The proposal, as the contract's struct.
 */
export function proposal(extra: Record<string, unknown> = {}) {
  return {
    tiId,
    statusKey: zeroPadValue('0x01', 32),
    actionType: 1,
    reasonHash: zeroPadValue('0x02', 32),
    proposedAt: 1_900_000_000,
    quorumReachedAt: 0,
    state: 1,
    signatures: [KEY_A],
    executableAt: 0,
    rolesSignedMask: 0b001,
    proposer: KEY_A,
    expiresAt: 1_900_600_000,
    ...extra,
  };
}

/**
 * A rule change as getAdminProposal returns it.
 * @param extra - Fields that differ from an open change proposed by key A.
 * @param change - Fields of the change itself that differ from raising the revocation threshold.
 * @returns The rule change, as the contract's struct.
 */
export function adminProposal(
  extra: Record<string, unknown> = {},
  change: Record<string, unknown> = {},
) {
  return {
    tiId,
    change: {
      action: 3,
      subject: ZeroAddress,
      replacement: ZeroAddress,
      role: 0,
      kind: 1,
      policy: policy(3, 0b001, 0b111, 86400),
      ttl: 0,
      ...change,
    },
    proposedAt: 1_900_000_000,
    quorumReachedAt: 0,
    state: 1,
    signatures: [KEY_A],
    executableAt: 0,
    rolesSignedMask: 0b001,
    proposer: KEY_A,
    expiresAt: 1_900_600_000,
    ...extra,
  };
}

/**
 * A block as eth_getBlockByNumber returns it, one second after the one before.
 * @param number - The block number.
 * @returns The block, without transactions.
 */
function block(number: number) {
  return {
    number: '0x' + number.toString(16),
    hash: '0x' + number.toString(16).padStart(64, '0'),
    parentHash: ZeroHash,
    timestamp: '0x' + (1_900_000_000 + number).toString(16),
    nonce: '0x0000000000000000',
    difficulty: '0x0',
    gasLimit: '0x1c9c380',
    gasUsed: '0x0',
    miner: ZeroAddress,
    extraData: '0x',
    baseFeePerGas: '0x0',
    transactions: [],
  };
}

/**
 * Answer the ledger's JSON-RPC requests with a governance contract and its registry.
 * @param calls - The governance contract's functions by name.
 * @param options - The registry's functions, the events to serve, the widest block range one
 * log query may span (none by default), and the latest block (100 by default).
 * @returns The JSON-RPC answer for backend().ledger.
 */
export function ledger(
  calls: Calls,
  options: { registry?: Calls; events?: Event[]; logWindow?: number; head?: number } = {},
): Rpc {
  const head = options.head ?? 100;
  const contracts: Record<string, [Interface, Calls]> = {
    [GOVERNANCE]: [governance, { certificateRegistry: () => REGISTRY, ...calls }],
    [REGISTRY]: [registry, options.registry ?? {}],
  };
  return (method, params) => {
    if (method === 'eth_chainId') return '0x7a69';
    if (method === 'eth_blockNumber') return '0x' + head.toString(16);
    if (method === 'eth_getBlockByNumber') {
      const tag = params[0];
      return block(
        tag === 'latest' || tag === 'pending' || tag === 'safe' || tag === 'finalized'
          ? head
          : Number(tag),
      );
    }
    if (method === 'eth_getLogs') {
      const [filter] = params;
      const from =
        filter.fromBlock === undefined || filter.fromBlock === 'earliest'
          ? 0
          : Number(filter.fromBlock);
      const to =
        filter.toBlock === undefined || filter.toBlock === 'latest' ? head : Number(filter.toBlock);
      // A node that limits how many blocks one query spans.
      if (options.logWindow !== undefined && to - from > options.logWindow)
        throw { code: -32005, message: 'query exceeds the block range limit' };
      return (options.events ?? [])
        .filter((event) => (event.block ?? 10) >= from && (event.block ?? 10) <= to)
        .map((event, index) => {
          const encoded = governance.encodeEventLog(event.name, event.args);
          const number = event.block ?? 10;
          return {
            address: GOVERNANCE,
            topics: encoded.topics,
            data: encoded.data,
            blockNumber: '0x' + number.toString(16),
            blockHash: block(number).hash,
            transactionHash: event.transaction ?? '0x' + (index + 1).toString(16).padStart(64, '0'),
            transactionIndex: '0x0',
            logIndex: '0x' + index.toString(16),
            removed: false,
          };
        })
        .filter((log) =>
          (filter.topics ?? []).every(
            (topic: string | null, i: number) =>
              topic === null || topic === undefined || log.topics[i] === topic,
          ),
        );
    }
    if (method === 'eth_call') {
      const [{ to, data }] = params;
      const [abi, functions] = contracts[String(to).toLowerCase()] ?? [];
      // No contract at the address: nothing to decode, as the ledger answers.
      if (!abi) return '0x';
      const call = abi.parseTransaction({ data });
      const answer = call && functions[call.name];
      if (!call || !answer) return '0x';
      const result = answer(...call.args);
      // Nothing to answer with: an empty result, which the console cannot decode.
      if (result === undefined && call.fragment.outputs.length > 0) return '0x';
      if (result instanceof Revert)
        throw {
          code: 3,
          message: 'execution reverted',
          data: abi.encodeErrorResult(result.name, result.args),
        };
      return abi.encodeFunctionResult(
        call.fragment,
        call.fragment.outputs.length === 1 ? [result] : ((result ?? []) as unknown[]),
      );
    }
    throw { code: -32601, message: `Method ${method} not served in the test` };
  };
}

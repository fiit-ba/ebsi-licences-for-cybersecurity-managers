import { Contract, ZeroHash, keccak256, toUtf8Bytes, type EventLog } from 'ethers';
import type { Page } from '@playwright/test';
import { apiFixture, type Row } from './api-fixture.ts';
import { GOVERNANCE_ABI } from '../../shared/governance-contract.ts';
import { testLedger, type TestLedger } from '../../server/lifecycle/fixtures/ledger.ts';

/** JSON-RPC request forwarded to the test ledger. */
type RpcRequest = { id: number; method: string; params?: unknown[] };

/**
 * Set up a fresh TI on the governance contract as deployed, and connect browser reads and votes to
 * it: the console's back-office role B, or the operator of the organization whose DID is the TI's
 * cosigner in role C (the supervisory authority's), whose key the back-office holds.
 * @param page - Isolated browser page receiving the JSON-RPC bridge.
 * @param options - Whether the operator votes as the cosigner in role C rather than in role B, and
 * how the TI is set up on the contract (the pilot's setup by default).
 * @returns The ledger, the contract, the TI and its keys, and captured API calls for behavioral
 * assertions.
 * @throws Ledger, contract or Playwright setup errors.
 * @remarks Only the test ledger is changed (BACK_OFFICE_TEST_LEDGER, or one started here). No
 * production signer or ledger is used.
 */
export async function governanceFixture(
  page: Page,
  options: {
    cosigner?: boolean;
    ti?: Parameters<TestLedger['newTi']>[0];
  } = {},
) {
  const network = await testLedger();
  const ti = await network.newTi(options.ti);
  const [a, b] = ti.keys;
  const c = network.supervisor;
  const tiId = keccak256(toUtf8Bytes(ti.did));
  const governance = new Contract(network.governance, GOVERNANCE_ABI, network.provider);
  const address = network.governance;
  /**
   * Record a licence of the TI and propose its suspension with key A.
   * @param suffix - Distinguishes the reason.
   * @param id - The licence's `vc.id`; a fresh one by default.
   * @returns The proposal id.
   */
  const makeProposal = async (suffix: string, id?: string) => {
    const statusKey = await network.recordLicence(ti, id);
    const receipt = await (
      await (governance.connect(a) as Contract).proposeAction(
        tiId,
        statusKey,
        0,
        keccak256(toUtf8Bytes('ui-cutover-' + suffix)),
      )
    ).wait();
    const created = receipt.logs.find(
      (log: EventLog) => 'fragment' in log && log.fragment.name === 'ProposalCreated',
    ) as EventLog;
    return Number(created.args.proposalId);
  };
  const proposal = await makeProposal('first');
  // The console judges timelocks by the browser's clock. The test ledger's clock runs ahead once
  // server checks have advanced it, so the page's clock follows the chain's, an hour on.
  const latest = await network.provider.getBlock('latest');
  await page.clock.setFixedTime(new Date((latest!.timestamp + 3600) * 1000));
  const rpcCalls: string[] = [];
  // The keys the back-office holds for the TI: its A and B, and the cosigner's for its operator.
  const keys: Record<string, string> = options.cosigner
    ? { A: a.address, B: b.address, C: c.address }
    : { A: a.address, B: b.address };
  // The key the back-office signs a role's vote with.
  const signerOf = (role: unknown) => (role === 'C' ? c : b);
  const state = await apiFixture(page, {
    roles: ['plr_status_manager', 'plr_auditor'],
    override: async (path, body) => {
      if (path === '/registry/governance/roles')
        return {
          json: {
            enabled: true,
            roles: options.cosigner ? [] : ['B'],
            console_roles: ['A', 'B'],
            ti: ti.did,
            addresses: keys,
            tis: [
              {
                did: ti.did,
                name: 'Testovacia TI',
                addresses: keys,
                tao: 'Testovací TAO',
                contract: address,
                withdrawn: false,
                cosigner_roles: options.cosigner ? ['C'] : [],
              },
            ],
            approver_role: 'B',
            supervisor_role: 'C',
            bounds: {
              timelock: {
                suspend: [0, 0],
                reinstate: [0, 0],
                revoke: [86400, 172800],
                admin: [0, 7776000],
              },
              ttl: [86400, 31536000],
            },
          },
        };
      if (path === '/registry/governance/admin/check')
        return { json: { allowed: true, loosens: [] } };
      if (path === '/registry/governance/vote') {
        const methods: Record<string, string> = {
          sign: 'signProposal',
          execute: 'execute',
          cancel: 'cancelProposal',
          expire: 'expireProposal',
        };
        const args = body.vote === 'cancel' ? [body.proposal_id, ZeroHash] : [body.proposal_id];
        const transaction = await (governance.connect(signerOf(body.role)) as Contract)[
          methods[String(body.vote)]
        ](...args);
        await transaction.wait();
        // B's first signature is the back-office's second approval; a cosigner's is a signature.
        return {
          json: {
            transaction_hash: transaction.hash,
            approved: body.vote === 'sign' && body.role === 'B',
          },
        };
      }
      if (path === '/registry/governance/admin') {
        const signer = governance.connect(signerOf(body.role)) as Contract;
        let transaction;
        if (body.vote === 'propose') {
          const change = body.change as Row;
          if (change.action === 'set_proposal_ttl')
            transaction = await signer.proposeProposalTtl(tiId, change.ttl);
          else throw new Error('Unexpected test rule change.');
        } else {
          const methods: Record<string, string> = {
            sign: 'signAdminProposal',
            execute: 'executeAdminProposal',
            cancel: 'cancelAdminProposal',
          };
          transaction = await signer[methods[String(body.vote)]](body.admin_proposal_id);
        }
        const receipt = await transaction.wait();
        // As the back-office answers a signature that completed the quorum.
        const events = receipt.logs
          .map((log: { topics: string[]; data: string }) => governance.interface.parseLog(log))
          .filter(Boolean);
        const quorum = events.find(
          (event: { name: string }) => event.name === 'AdminQuorumReached',
        );
        const executed = events.some(
          (event: { name: string }) => event.name === 'AdminProposalExecuted',
        );
        return {
          json: {
            transaction_hash: transaction.hash,
            ...(quorum
              ? {
                  state: executed ? 'executed' : 'approved',
                  executable_at: new Date(Number(quorum.args.executableAt) * 1000).toISOString(),
                }
              : {}),
          },
        };
      }
      return undefined;
    },
  });
  state.profile.governance_contract = address;
  await page.route('**/api-ledger', async (route) => {
    const payload = route.request().postDataJSON() as RpcRequest | RpcRequest[];
    const execute = async (request: RpcRequest) => {
      rpcCalls.push(request.method);
      try {
        return {
          id: request.id,
          jsonrpc: '2.0',
          result: await network.provider.send(request.method, request.params ?? []),
        };
      } catch (error) {
        return {
          id: request.id,
          jsonrpc: '2.0',
          error: { code: -32000, message: error instanceof Error ? error.message : String(error) },
        };
      }
    };
    await route.fulfill({
      json: Array.isArray(payload)
        ? await Promise.all(payload.map(execute))
        : await execute(payload),
    });
  });
  return {
    network,
    state,
    governance,
    ti,
    tiId,
    keys: { a, b, c },
    address,
    proposal,
    rpcCalls,
    makeProposal,
  };
}

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { Contract, ZeroHash } from 'ethers';
import { lifecycleFixture } from './fixtures/runtime.ts';
import { governanceWatch } from './governance-watch.ts';
import { postgresAlerts } from './alerts.ts';
import { postgresCosigners } from './cosigners.ts';
import { postgresStatusProposals } from './proposals.ts';
import { postgresSupervisorRequests } from './supervisor-requests.ts';
import { postgresLedgerRevocation } from './reopen.ts';
import { storeReason } from './reason-storage.ts';
import { gasAlertThreshold } from '../keys/ledger-signing.ts';
import { backOfficeServer } from '../http/app.ts';
import { oversightRoutes } from '../http/oversight.ts';
import { postgresAccounts } from '../identity/auth/accounts.ts';
import { operatorTokens } from '../identity/auth/tokens.ts';

const didRegistryAbi = [
  'function revokeVerificationMethod(string did, string vMethodId, uint256 notAfter) returns (bool)',
  'function addVerificationMethod(string did, string vMethodId, bytes publicKey, bool isSecp256k1) returns (bool)',
  'function addVerificationRelationship(string did, string name, string vMethodId, uint256 notBefore, uint256 notAfter) returns (bool)',
];

/**
 * A fixture with the watcher over the test ledger's governance contract, the TI's keys as its
 * closers, and the services under test.
 * @param proposalTtl - The TI's proposal lifetime (30 days by default).
 * @returns The fixture, the watcher and the services.
 */
async function watched(proposalTtl?: number) {
  const f = await lifecycleFixture(undefined, undefined, { proposalTtl });
  const { network } = f;
  const watcher = governanceWatch(f.database, {
    chainId: network.chainId,
    provider: network.provider,
    contracts: async () => [{ governance: network.governance, block: 0 }],
    ledgerFor: async () => f.ledger,
    closersFor: async (did) => (did === f.did ? [f.signers.A, f.signers.B] : []),
    supervisorDid: network.supervisorDid,
    protection: f.protection,
    blocksPerRun: 1_000_000,
  });
  const alerts = postgresAlerts(f.database);
  /**
   * This fixture's alerts of a kind.
   * @param kind - Alert kind.
   * @returns The alerts, oldest first.
   */
  const raised = async (kind: string) =>
    (
      await f.database.query(
        'SELECT * FROM governance_alerts WHERE kind=$1 AND organization_id=$2 ORDER BY id',
        [kind, f.organizations[2]],
      )
    ).rows;
  const tiId = await f.contract.computeTiId(f.did);
  return { f, network, watcher, alerts, raised, tiId };
}

test('a cosigner change: the TAO sees what it ends, confirms it, and everyone hears of it', async (context) => {
  const { f, network, watcher, alerts, raised, tiId } = await watched();
  context.after(() => f.close());
  const governance = f.contract.connect(f.keys[0]);
  await (await governance.proposeAction(tiId, f.statusKey, 0, '0x' + 'ab'.repeat(32))).wait();
  const statusId = (await f.contract.openProposalFor(f.statusKey)).toString();
  await (await governance.proposeProposalTtl(tiId, 20 * 86400)).wait();
  const cosigners = postgresCosigners(f.database, {
    provider: network.provider,
    pairOf: async () => ({
      taoId: f.organizations[1],
      taoDid: network.taoDid,
      governance: network.governance,
      registry: network.registry,
      block: 0,
    }),
    taoSigner: async () => network.tao,
    watcher,
    supervisorDid: network.supervisorDid,
  });
  await assert.rejects(
    cosigners.preview(f.accounts.root, new URLSearchParams({ ti: f.organizations[2] })),
    (error: { body: { reason: string } }) => error.body.reason === 'NotYours',
  );
  const preview = await cosigners.preview(
    f.accounts.tao,
    new URLSearchParams({ ti: f.organizations[2] }),
  );
  assert.deepEqual(preview.cosigners, [{ did: network.supervisorDid, role: 'C' }]);
  assert.deepEqual(
    preview.ending.proposals.map((ballot) => [ballot.id, ballot.action, ballot.state]),
    [[statusId, 'suspend', 'proposed']],
  );
  assert.equal(preview.ending.rule_changes.length, 1);
  assert.equal(preview.complete, true);
  // The supervisory authority moved from C to D: a change, which ends both.
  const next = [{ did: network.supervisorDid, role: 'D' }];
  await assert.rejects(
    cosigners.change(f.accounts.tao, {
      ti: f.organizations[2],
      cosigners: next,
      confirm_ending: { proposals: 0, rule_changes: 0 },
    }),
    (error: { body: { reason: string; preview: { ending: { proposals: unknown[] } } } }) =>
      error.body.reason === 'EndingChanged' && error.body.preview.ending.proposals.length === 1,
  );
  const changed = await cosigners.change(f.accounts.tao, {
    ti: f.organizations[2],
    cosigners: next,
    confirm_ending: { proposals: 1, rule_changes: 1 },
  });
  assert.deepEqual(changed.ended.proposals, [statusId]);
  assert.equal((await f.contract.getProposal(statusId)).state, 5n);

  await watcher.watch();
  const [change] = await raised('cosigners_changed');
  assert.ok(change, 'the change is told');
  assert.deepEqual(change.audience.sort(), ['supervisor', 'tao', 'ti']);
  assert.equal(change.detail.supervisor_removed, true);
  assert.deepEqual(change.detail.ended_proposals, [statusId]);
  assert.equal(change.detail.ended_rule_changes.length, 1);
  assert.equal((await raised('supervisor_not_cosigner')).length, 1);
  // What reads EXPIRED is expired on chain, so the licence's slot is free.
  assert.equal(await f.contract.openProposalFor(f.statusKey), 0n);
  const ballot = (
    await f.database.query(
      "SELECT * FROM governance_ballots WHERE kind='status' AND ballot_id=$1 AND lower(contract)=lower($2)",
      [statusId, network.governance],
    )
  ).rows[0];
  assert.equal(ballot.closed_on_chain, true);
  // Reading again raises nothing again.
  await watcher.watch();
  assert.equal((await raised('cosigners_changed')).length, 1);

  // The TAO sees its TI's alerts, the TI its own, another TAO none; acknowledging hides them.
  const taoView = await alerts.list(f.accounts.tao);
  assert.ok(taoView.items.some((item) => item.id === String(change.id)));
  const tiView = await alerts.list(f.accounts.proposer);
  assert.ok(tiView.items.some((item) => item.kind === 'cosigners_changed'));
  assert.equal(
    (await alerts.acknowledge(f.accounts.proposer, { ids: [String(change.id)] })).acknowledged,
    1,
  );
  assert.ok(
    !(await alerts.list(f.accounts.tao)).items.some((item) => item.id === String(change.id)),
  );

  // The routes: signed-in only, and the alert list through them.
  const tokens = operatorTokens('governance-watch-test-only-session-secret');
  const server = backOfficeServer({
    accounts: postgresAccounts(f.database),
    tokens,
    oversight: oversightRoutes({ alerts, cosigners }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  assert.equal((await fetch(origin + '/registry/alerts/')).status, 401);
  const listed = await fetch(origin + '/registry/alerts/?all=1', {
    headers: { authorization: 'Bearer ' + (await tokens.pair({ id: f.accounts.tao })).access },
  });
  assert.equal(listed.status, 200);
  assert.ok(
    (await listed.json()).items.some((item: { id: string }) => item.id === String(change.id)),
  );
});

test('after a key rotation the watcher closes what the old key opened and proposes it again', async (context) => {
  const { f, network, watcher, raised, tiId } = await watched();
  context.after(() => f.close());
  const proposals = postgresStatusProposals(f.database, { protection: f.protection });
  const { proposal_id: caseId } = await proposals.propose(f.accounts.proposer, {
    credential_id: f.credential,
    action: 'suspend',
    reason_code: 'other',
    reason_note: 'evidence under review',
  });
  // Proposed on chain by A before anyone approved it: A's signature alone backs it.
  await f.deliver(caseId, 'propose');
  const before = (
    await f.database.query('SELECT * FROM licence_status_proposals WHERE id=$1', [caseId])
  ).rows[0];
  assert.ok(before.onchain_proposal_id);
  // A's key is replaced through the rules: proposed by A, signed by B, a day's timelock.
  const replacement = await network.newTiKey(f.ti);
  await (
    await f.contract
      .connect(f.keys[0])
      .proposeReplaceSigner(tiId, f.keys[0].address, replacement.address)
  ).wait();
  const rotation = (await f.contract.adminProposalCount()).toString();
  await (await f.contract.connect(f.keys[1]).signAdminProposal(rotation)).wait();
  await network.increaseTime(86_401);
  await (await f.contract.connect(f.keys[1]).executeAdminProposal(rotation)).wait();

  await watcher.watch();
  const closed = (
    await f.database.query('SELECT * FROM licence_status_proposals WHERE id=$1', [caseId])
  ).rows[0];
  assert.equal(closed.onchain_state, 'cancelled');
  assert.ok(closed.closed_at);
  assert.equal((await f.contract.getProposal(before.onchain_proposal_id)).state, 4n);
  const [orphan] = await raised('orphan_closed');
  assert.equal(orphan.detail.ballot_id, String(before.onchain_proposal_id));
  // The same decision, still awaiting its approval, with a new reason commitment.
  const reopened = (
    await f.database.query(
      'SELECT * FROM licence_status_proposals WHERE licence_id=$1 AND closed_at IS NULL',
      [f.certificate],
    )
  ).rows[0];
  assert.equal(orphan.detail.reopened_case, reopened.id);
  assert.equal(reopened.action, 'suspend');
  assert.equal(reopened.decision, null);
  assert.notDeepEqual(reopened.reason_hash, before.reason_hash);
  const journal = (
    await f.database.query(
      "SELECT event, detail FROM audit_entries WHERE event IN ('governance.orphan_closing','governance.orphan_closed','governance.reproposed') AND (detail->>'ballot_id'=$1 OR proposal_id=$2) ORDER BY id",
      [String(before.onchain_proposal_id), reopened.id],
    )
  ).rows.map((row) => row.event);
  assert.deepEqual(journal, [
    'governance.orphan_closing',
    'governance.orphan_closed',
    'governance.reproposed',
  ]);
});

test('a signature that lapses in the DID Registry is told to the veto holders, and its return', async (context) => {
  const { f, network, watcher, raised, tiId } = await watched();
  context.after(() => f.close());
  // A revocation approved by A and B waits out its day's timelock.
  await (
    await f.contract.connect(f.keys[0]).proposeAction(tiId, f.statusKey, 1, '0x' + 'cd'.repeat(32))
  ).wait();
  const id = (await f.contract.openProposalFor(f.statusKey)).toString();
  await (await f.contract.connect(f.keys[1]).signProposal(id)).wait();
  assert.equal((await f.contract.getProposal(id)).state, 2n);
  await watcher.watch();
  // B's key leaves the TI's DID document: its signature stops counting.
  const registry = new Contract(network.didRegistry, didRegistryAbi, f.keys[0]);
  const now = (await network.provider.getBlock('latest'))!.timestamp;
  await (await registry.revokeVerificationMethod(f.did, f.did + '#key-2', now)).wait();
  assert.equal(Number((await f.contract.getProposal(id)).rolesSignedMask), 1);
  await watcher.watch();
  const [lapsed] = await raised('signature_lapsed');
  assert.ok(lapsed, 'the lapse is told');
  assert.deepEqual(lapsed.detail.roles, ['B']);
  assert.equal(lapsed.detail.quorum_holds, false);
  assert.ok(lapsed.audience.includes('supervisor'), 'C holds the veto under the pilot rules');
  // The same key listed again, under a new method: its old signature counts again, and the
  // quorum returns on the original timelock, with no new signature to show for it.
  const later = (await network.provider.getBlock('latest'))!.timestamp;
  await (
    await registry.addVerificationMethod(
      f.did,
      f.did + '#key-2b',
      f.keys[1].signingKey.publicKey,
      true,
    )
  ).wait();
  await (
    await registry.addVerificationRelationship(
      f.did,
      'capabilityInvocation',
      f.did + '#key-2b',
      later,
      later + 86400 * 365,
    )
  ).wait();
  assert.equal(Number((await f.contract.getProposal(id)).rolesSignedMask), 3);
  await watcher.watch();
  const [restored] = await raised('signature_restored');
  assert.ok(restored, 'the return is told');
  assert.deepEqual(restored.detail.roles, ['B']);
  assert.equal(restored.detail.quorum_holds, true);
  // Told once each.
  await watcher.watch();
  assert.equal((await raised('signature_lapsed')).length, 1);
  assert.equal((await raised('signature_restored')).length, 1);
});

test('a follow-up revocation that is vetoed is told and can be opened again; one that lapses is opened again', async (context) => {
  // The shortest lifetime the pilot rules allow (a day's timelock and a day to sign after it),
  // so the shared ledger's clock moves as little as it can.
  const { f, network, watcher, raised } = await watched(2 * 86400);
  context.after(() => f.close());
  // A licence revoked before its record existed: revoked here, recorded suspended... and the
  // revocation that brings the record there, approved by two people.
  await f.database.query("UPDATE registered_licences SET local_standing='revoked' WHERE id=$1", [
    f.certificate,
  ]);
  const reason = await storeReason(
    'other',
    'revoked before collection',
    randomBytes(32),
    f.protection,
  );
  const {
    rows: [followUp],
  } = await f.database.query(
    `INSERT INTO licence_status_proposals (licence_id, action, initial_standing, reason_code, reason_note,
       reason_salt, reason_hash, proposed_by, requires_governance, decision, decided_by, decided_at)
     VALUES ($1,'revoke','suspended',$2,$3,$4,$5,$6,true,'approved',$7,now()) RETURNING id`,
    [
      f.certificate,
      reason.reason_code,
      reason.reason_note,
      reason.reason_salt,
      reason.reason_hash,
      f.accounts.proposer,
      f.accounts.mixed,
    ],
  );
  await f.deliver(followUp.id);
  const onchain = (
    await f.database.query('SELECT onchain_proposal_id FROM licence_status_proposals WHERE id=$1', [
      followUp.id,
    ])
  ).rows[0].onchain_proposal_id;
  assert.equal((await f.contract.getProposal(onchain)).state, 2n);
  // The supervisory authority vetoes it.
  await (await f.contract.connect(f.supervisor).cancelProposal(onchain, ZeroHash)).wait();
  await f.retry();
  await f.deliver(followUp.id, 'reconcile');
  const [vetoed] = await raised('case_vetoed');
  assert.equal(vetoed.detail.follow_up_revocation, true);
  assert.deepEqual(vetoed.audience.sort(), ['supervisor', 'tao', 'ti']);
  // A status manager opens it again.
  const ledgerRevocation = postgresLedgerRevocation(f.database, f.protection);
  await assert.rejects(
    ledgerRevocation.reopen(f.accounts.outsider, { credential_id: f.credential }),
    (error: { body: { reason: string } }) => error.body.reason === 'RoleRequired',
  );
  const again = await ledgerRevocation.reopen(f.accounts.proposer, { credential_id: f.credential });
  await f.deliver(again.proposal_id);
  const second = (
    await f.database.query('SELECT onchain_proposal_id FROM licence_status_proposals WHERE id=$1', [
      again.proposal_id,
    ])
  ).rows[0].onchain_proposal_id;
  assert.notEqual(second, onchain);
  assert.equal((await f.contract.getProposal(second)).state, 2n);
  // Its signers and veto holders hear before the approval lapses.
  await network.increaseTime(86400 + 3600);
  await watcher.watch();
  const [lapsing] = await raised('approval_lapsing');
  assert.equal(lapsing.detail.ballot_id, String(second));
  // Nobody executes it, and its lifetime ends: the delivery opens it again by itself.
  await network.increaseTime(86400);
  await f.retry();
  await f.deliver(again.proposal_id, 'reconcile');
  const [lapsed] = await raised('case_expired');
  assert.equal(lapsed.detail.follow_up_revocation, true);
  assert.ok(lapsed.detail.reopened_case);
  const third = (
    await f.database.query('SELECT * FROM licence_status_proposals WHERE id=$1', [
      lapsed.detail.reopened_case,
    ])
  ).rows[0];
  assert.equal(third.action, 'revoke');
  assert.equal(third.decision, 'approved');
  assert.equal(third.closed_at, null);
});

test('the supervisory authority asks the TI to decide; the TI opens a case or declines', async (context) => {
  const { f, raised } = await watched();
  context.after(() => f.close());
  const proposals = postgresStatusProposals(f.database, { protection: f.protection });
  const requests = postgresSupervisorRequests(f.database, { proposals, protection: f.protection });
  await assert.rejects(
    requests.create(f.accounts.tao, {
      credential_id: f.credential,
      action: 'revoke',
      reason_code: 'other',
      reason_note: 'x',
    }),
    (error: { body: { reason: string } }) => error.body.reason === 'NotSupervisor',
  );
  const asked = await requests.create(f.accounts.root, {
    credential_id: f.credential,
    action: 'revoke',
    reason_code: 'other',
    reason_note: 'reported misuse',
  });
  await assert.rejects(
    requests.create(f.accounts.root, {
      credential_id: f.credential,
      action: 'suspend',
      reason_code: 'other',
      reason_note: 'again',
    }),
    (error: { body: { reason: string } }) => error.body.reason === 'RequestOpen',
  );
  assert.equal((await raised('supervisor_request'))[0].detail.request_id, asked.request_id);
  const seen = (await requests.list(f.accounts.proposer)).results.find(
    (row) => row.request_id === asked.request_id,
  );
  assert.equal(seen?.reason_note, 'reported misuse');
  assert.equal(seen?.can_answer, true);
  const opened = await requests.open(f.accounts.proposer, { request_id: asked.request_id });
  const opening = (
    await f.database.query('SELECT * FROM licence_status_proposals WHERE id=$1', [
      opened.proposal_id,
    ])
  ).rows[0];
  assert.equal(opening.action, 'revoke');
  assert.equal(opening.decision, null, 'the four-eyes approval still follows');
  const answered = (await raised('supervisor_request_answered'))[0];
  assert.deepEqual(answered.audience, ['supervisor']);
  assert.equal(answered.detail.case, opened.proposal_id);
  // A second request, declined with a note.
  const second = await requests.create(f.accounts.root, {
    credential_id: f.credential,
    action: 'suspend',
    reason_code: 'other',
    reason_note: 'second thoughts',
  });
  await assert.rejects(
    requests.decline(f.accounts.proposer, { request_id: second.request_id }),
    (error: { body: { reason: string } }) => error.body.reason === 'InvalidFields',
  );
  await requests.decline(f.accounts.proposer, {
    request_id: second.request_id,
    note: 'already under review',
  });
  const mine = (await requests.list(f.accounts.root)).results.find(
    (row) => row.request_id === second.request_id,
  );
  assert.equal(mine?.declined, true);
  assert.equal(mine?.answer_note, 'already under review');
});

test("gas is compared with the call's own history; an accreditation ending soon is told to the TI and its TAO", async (context) => {
  // Compared with the call's own history here: the median of its recent limits, times the factor.
  assert.equal(gasAlertThreshold([400_000n, 380_000n]), undefined, 'too little history');
  assert.deepEqual(gasAlertThreshold([400_000n, 380_000n, 1_000_000n]), {
    usual: 400_000n,
    above: 800_000n,
  });
  assert.equal(gasAlertThreshold([1n, 2n, 3n, 4n], 1.5)?.above, 4n);
  assert.equal(gasAlertThreshold([1n, 2n, 3n], 0.5), undefined);
  const { f, watcher, alerts, raised } = await watched();
  context.after(() => f.close());
  await f.database.query(
    "UPDATE accredited_organizations SET accredited_until=now() + interval '10 days' WHERE id=$1",
    [f.organizations[2]],
  );
  await watcher.watch();
  await watcher.watch();
  const [ending] = await raised('accreditation_ending');
  assert.ok(ending, 'the end is told');
  assert.equal((await raised('accreditation_ending')).length, 1, 'once');
  assert.deepEqual(ending.audience.sort(), ['tao', 'ti']);
  assert.ok(
    (await alerts.list(f.accounts.tao)).items.some((item) => item.id === String(ending.id)),
  );
  assert.ok(
    (await alerts.list(f.accounts.proposer)).items.some((item) => item.id === String(ending.id)),
  );
});

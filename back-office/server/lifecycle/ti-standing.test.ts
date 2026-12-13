import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Signer } from 'ethers';
import { readTiStanding } from '../../shared/ti-standing.ts';
import { auditedLedgerSigner } from '../keys/ledger-signing.ts';
import { assessAdminChange } from './admin-policy.ts';
import { consoleLedger } from './console-ledger.ts';
import { postgresConsoleGovernance } from './console-governance.ts';
import { pilotPolicies, testLedger } from './fixtures/ledger.ts';
import { watchedFixture } from './fixtures/watched.ts';
import { postgresGovernanceDelivery } from './delivery.ts';
import { governanceActions } from './governance.ts';
import { postgresStatusProposals } from './proposals.ts';

const day = 86_400;
/** Body of a refusal, as the HTTP layer answers it. */
interface Refusal {
  status: number;
  body: { reason: string } & Record<string, unknown>;
}

test("cosigners change only for a TI accredited now: the TAO's renewal goes to the contract first, and a withdrawn TI is refused", async (context) => {
  const { f, network, cosigners, watcher, raised, tiId } = await watchedFixture();
  context.after(() => f.close());
  const governance = f.contract.connect(network.tao);
  const now = async () => (await network.provider.getBlock('latest'))!.timestamp;
  // The end its TAO stated has come; the registry still accredits the TI.
  await (await governance.setTiAttribute(tiId, f.ti.attributeId, (await now()) + 60)).wait();
  await network.increaseTime(61);
  const query = new URLSearchParams({ ti: f.organizations[2] });
  const ended = await cosigners().preview(f.accounts.tao, query);
  assert.equal(ended.accredited, false);
  assert.equal(ended.accreditation_loss, 'ended');
  const change = (cosigner: { did: string; role: string }) => ({
    ti: f.organizations[2],
    cosigners: [cosigner],
    confirm_ending: { proposals: 0, rule_changes: 0 },
  });
  const moved = { did: network.supervisorDid, role: 'D' };
  await assert.rejects(
    cosigners().change(f.accounts.tao, change(moved)),
    (error: Refusal) =>
      error.status === 409 &&
      error.body.reason === 'TiNotActive' &&
      error.body.accreditation_loss === 'ended',
  );
  await watcher.watch();
  assert.equal((await raised('accreditation_lost'))[0].detail.cause, 'ended');
  // The TAO renewed the accreditation: the change states that first, so it is not refused.
  const renewed: string[] = [];
  const renewal = cosigners(async (organizationId) => {
    renewed.push(organizationId);
    await (
      await governance.setTiAttribute(tiId, f.ti.attributeId, (await now()) + 100 * day)
    ).wait();
  });
  await renewal.change(f.accounts.tao, change(moved));
  assert.deepEqual(renewed, [f.organizations[2]]);
  assert.equal((await f.contract.getTi(tiId)).cosigners[0].role, 4n);
  // Told again only when it is lost again.
  await watcher.watch();
  assert.equal((await raised('accreditation_lost')).length, 1);
  await network.revokeAccreditation(f.did, f.ti.attributeId, network.taoAccreditor);
  await watcher.watch();
  const losses = await raised('accreditation_lost');
  assert.deepEqual(
    losses.map((loss) => loss.detail.cause),
    ['ended', 'withdrawn'],
  );
  await assert.rejects(
    cosigners().change(f.accounts.tao, change({ did: network.supervisorDid, role: 'C' })),
    (error: Refusal) =>
      error.body.reason === 'TiNotActive' && error.body.accreditation_loss === 'withdrawn',
  );
});

test('a cosigner DID of another form, or one no valid key of the DID Registry belongs to, is refused before any transaction', async (context) => {
  const { f, network, cosigners, tiId } = await watchedFixture();
  context.after(() => f.close());
  const change = (did: string) => ({
    ti: f.organizations[2],
    cosigners: [{ did, role: 'C' }],
    confirm_ending: { proposals: 0, rule_changes: 0 },
  });
  const before = (await f.contract.getTi(tiId)).cosigners.map((c: { did: string }) => c.did);
  // The prefix given twice, as pasted into a field that already held it.
  await assert.rejects(
    cosigners().change(f.accounts.tao, change('did:ebsi:' + network.supervisorDid)),
    (error: Refusal) => error.status === 400 && error.body.reason === 'InvalidFields',
  );
  await assert.rejects(
    cosigners().change(f.accounts.tao, change('did:ebsi:zNoSuchDid23456789abcdefgh')),
    (error: Refusal) => error.status === 409 && error.body.reason === 'CosignerWithoutKey',
  );
  // A DID whose only key has expired.
  const lapsed = await network.newDid(1, 60);
  await network.increaseTime(61);
  await assert.rejects(
    cosigners().change(f.accounts.tao, change(lapsed.did)),
    (error: Refusal) => error.body.reason === 'CosignerWithoutKey',
  );
  assert.deepEqual(
    (await f.contract.getTi(tiId)).cosigners.map((c: { did: string }) => c.did),
    before,
  );
});

test("a cosigner's DID that lists a key of the TI is refused and named, whichever of the two comes first", async (context) => {
  // Two cosigners' roles alone must not meet a policy.
  const { f, network, cosigners, watcher, raised, tiId } = await watchedFixture({
    policies: pilotPolicies.map((policy) => ({ ...policy, threshold: 3 })),
  });
  context.after(() => f.close());
  const auditor = await network.newDid();
  const listing = await network.listKey(auditor.did, auditor.keys[0], f.keys[1]);
  const withAuditor = {
    ti: f.organizations[2],
    cosigners: [
      { did: network.supervisorDid, role: 'C' },
      { did: auditor.did, role: 'D' },
    ],
    confirm_ending: { proposals: 0, rule_changes: 0 },
  };
  await assert.rejects(
    cosigners().change(f.accounts.tao, withAuditor),
    (error: Refusal & { body: { shared_keys: Record<string, unknown>[] } }) => {
      assert.equal(error.status, 409);
      assert.equal(error.body.reason, 'CosignerSharesSignerKey');
      assert.deepEqual(error.body.shared_keys, [
        {
          key: f.keys[1].address,
          cosigner: auditor.did,
          role: 'D',
          owner: 'ti',
          ownerDid: f.did,
          ownerRole: 'B',
          throughController: '',
        },
      ]);
      return true;
    },
  );
  await network.unlistKey(auditor.did, auditor.keys[0], listing);
  await cosigners().change(f.accounts.tao, withAuditor);

  // A new key of the TI that the cosigner's DID lists is refused when it is proposed, by name; the
  // contract would only say that some cosigner does.
  const replacement = await network.newTiKey(f.ti);
  const listed = await network.listKey(auditor.did, auditor.keys[0], replacement);
  const propose = () =>
    f.governance.admin(f.accounts.proposer, {
      vote: 'propose',
      role: 'A',
      ti: f.did,
      change: {
        action: 'replace_signer',
        subject: f.keys[1].address,
        replacement: replacement.address,
      },
    });
  await assert.rejects(propose(), (error: Refusal) => {
    assert.equal(error.status, 403);
    assert.equal(error.body.reason, 'CosignerSharesSignerKey');
    const [shared] = error.body.shared_keys as { cosigner: string; role: string }[];
    assert.equal(shared.cosigner, auditor.did);
    assert.equal(shared.role, 'D');
    return true;
  });
  const check = await f.governance.check({
    role: 'A',
    ti: f.did,
    change: {
      action: 'replace_signer',
      subject: f.keys[1].address,
      replacement: replacement.address,
    },
  });
  assert.equal(check.allowed, false);
  assert.equal(check.reason, 'CosignerSharesSignerKey');
  await network.unlistKey(auditor.did, auditor.keys[0], listed);
  assert.ok((await propose()).admin_proposal_id);

  // Afterwards the contract cannot refuse what a DID document lists: the watcher tells it, once.
  await watcher.watch();
  assert.equal((await raised('cosigner_key_shared')).length, 0);
  await network.listKey(auditor.did, auditor.keys[0], f.keys[0]);
  await watcher.watch();
  await watcher.watch();
  const [shared, ...further] = await raised('cosigner_key_shared');
  assert.equal(further.length, 0);
  assert.equal(shared.detail.signer, f.keys[0].address);
  assert.equal(shared.detail.cosigner_did, auditor.did);
  assert.equal(shared.detail.owner, 'ti');
  assert.deepEqual(shared.audience.sort(), ['supervisor', 'tao', 'ti']);
  // The key keeps its role as the TI's: it does not sign for the cosigner as well.
  assert.equal(await f.contract.roleOf(tiId, f.keys[0].address), 1n);
});

test("the supervisory authority's key copied into an earlier cosigner's DID signs in that one's role: both are told", async (context) => {
  const network = await testLedger();
  const auditor = await network.newDid();
  const { f, watcher, raised, tiId } = await watchedFixture({
    // The auditor comes first: a key both DIDs list gets its role.
    cosigners: [
      { did: auditor.did, role: 4 },
      { did: network.supervisorDid, role: 3 },
    ],
    policies: pilotPolicies.map((policy) => ({ ...policy, threshold: 3 })),
  });
  context.after(() => f.close());
  await (
    await f.contract.connect(f.keys[0]).proposeAction(tiId, f.statusKey, 0, '0x' + 'a1'.repeat(32))
  ).wait();
  const id = (await f.contract.openProposalFor(f.statusKey)).toString();
  await watcher.watch();
  assert.equal((await raised('cosigner_key_shared')).length, 0);
  // Whoever holds the auditor's DID lists the supervisory authority's public key in it.
  const listing = await network.listKey(auditor.did, auditor.keys[0], network.supervisor);
  await (await f.contract.connect(network.supervisor).signProposal(id)).wait();
  assert.equal(Number((await f.contract.getProposal(id)).rolesSignedMask), 0b1001);
  await watcher.watch();
  const [shared] = await raised('cosigner_key_shared');
  assert.equal(shared.detail.signer, network.supervisor.address);
  assert.equal(shared.detail.cosigner_did, auditor.did);
  assert.equal(shared.detail.cosigner_role, 'D');
  assert.equal(shared.detail.owner, 'cosigner');
  assert.equal(shared.detail.owner_did, network.supervisorDid);
  assert.equal(shared.detail.owner_role, 'C');
  const [mismatch, ...further] = await raised('signature_role_mismatch');
  assert.equal(further.length, 0);
  assert.equal(mismatch.detail.ballot_id, id);
  assert.equal(mismatch.detail.role, 'D');
  assert.deepEqual(mismatch.detail.listed_by, [
    { did: auditor.did, role: 'D' },
    { did: network.supervisorDid, role: 'C' },
  ]);
  // A signature given by a key only its own DID lists is told to nobody.
  await network.unlistKey(auditor.did, auditor.keys[0], listing);
  await (await f.contract.connect(auditor.keys[0]).signProposal(id)).wait();
  await watcher.watch();
  assert.equal((await raised('signature_role_mismatch')).length, 1);
});

test('a signer key is told before and when it lapses, and its removal needs no supervisory authority', async (context) => {
  const { f, network, watcher, raised, tiId } = await watchedFixture({}, { keyWarningDays: 400 });
  context.after(() => f.close());
  await watcher.watch();
  await watcher.watch();
  const expiring = await raised('signer_key_expiring');
  assert.deepEqual(expiring.map((alert) => alert.detail.role).sort(), ['A', 'B']);
  assert.ok(expiring.every((alert) => alert.detail.last_of_role && alert.detail.expires_at));
  assert.equal((await raised('signer_key_lapsed')).length, 0);

  // A second key for B, so that the first can go.
  const second = await network.newTiKey(f.ti);
  await (await f.contract.connect(f.keys[0]).proposeAddSigner(tiId, second.address, 2)).wait();
  const added = await f.contract.adminProposalCount();
  await (await f.contract.connect(f.keys[1]).signAdminProposal(added)).wait();
  await network.increaseTime(day + 1);
  await (await f.contract.connect(f.keys[0]).executeAdminProposal(added)).wait();

  // B's first key leaves the DID document: it holds no role, without an event on the contract.
  await network.unlistKey(f.did, f.keys[0], f.did + '#key-2');
  await watcher.watch();
  await watcher.watch();
  const [lapsed, ...further] = await raised('signer_key_lapsed');
  assert.equal(further.length, 0);
  assert.equal(lapsed.detail.signer, f.keys[1].address);
  assert.equal(lapsed.detail.role, 'B');
  assert.equal(lapsed.detail.role_present, true, 'the second key still holds B');
  assert.ok(lapsed.detail.needed_for.includes('revoke'));
  const standing = await readTiStanding(network.provider, network.governance, tiId);
  assert.deepEqual(
    standing.signers.map((signer) => [signer.address, signer.role, signer.live]),
    [
      [f.keys[0].address, 'A', true],
      [f.keys[1].address, 'B', false],
      [second.address, 'B', true],
    ],
  );
  assert.deepEqual(standing.rolesWithoutLiveKey, []);
  assert.equal(standing.signers[1].expiresAt, null);

  // Removing a live key loosens the rules; clearing one that holds no role does not.
  const config = await f.ledger.configuration(f.did);
  const removal = (address: string) =>
    assessAdminChange({ action: 'remove_signer', subject: address }, config);
  assert.deepEqual(removal(f.keys[1].address), []);
  assert.equal(removal(second.address).length > 0, true);
  const check = await f.governance.check({
    role: 'A',
    ti: f.did,
    change: { action: 'remove_signer', subject: f.keys[1].address },
  });
  assert.equal(check.allowed, true);
  // The last live key of a role is another matter: no policy could be met without it.
  await network.unlistKey(
    f.did,
    f.keys[0],
    f.did + '#key-' + second.address.slice(2, 10).toLowerCase(),
  );
  await watcher.watch();
  const last = (await raised('signer_key_lapsed')).at(-1);
  assert.equal(last.detail.signer, second.address);
  assert.equal(last.detail.role_present, false);
  assert.deepEqual(
    (await readTiStanding(network.provider, network.governance, tiId)).rolesWithoutLiveKey,
    ['B'],
  );
});

test("an orphan never approved is closed though a loosened policy is met by its live signatures, and so is one whose proposer's key lapsed", async (context) => {
  const closers: Signer[] = [];
  const { f, network, watcher, raised, tiId } = await watchedFixture(
    {
      policies: pilotPolicies.map((policy) => ({
        ...policy,
        requiredRoleMask: 0b100,
        vetoRoleMask: 0b100,
      })),
    },
    { closersFor: async (did) => (did === f.did ? closers : []) },
  );
  context.after(() => f.close());
  const as = (key: Signer) => f.contract.connect(key);
  const [a, b] = f.keys;
  const c = network.supervisor;
  /**
   * Apply rule changes one of the TI's keys opened, with the supervisory authority's signature.
   * @param changes - Each change's opening transaction.
   * @returns Completion, a day later.
   */
  const apply = async (...changes: (() => Promise<{ wait(): Promise<unknown> }>)[]) => {
    const ids: bigint[] = [];
    for (const open of changes) {
      await (await open()).wait();
      ids.push(await f.contract.adminProposalCount());
    }
    for (const id of ids) await (await as(c).signAdminProposal(id)).wait();
    await network.increaseTime(day + 1);
    for (const id of ids) await (await as(b).executeAdminProposal(id)).wait();
  };
  const d = await network.newTiKey(f.ti);
  await apply(() => as(a).proposeAddSigner(tiId, d.address, 4));
  // D opens a suspension, A and B sign it: C is required and missing, so it is not approved.
  await (await as(d).proposeAction(tiId, f.statusKey, 0, '0x' + 'b2'.repeat(32))).wait();
  const id = (await f.contract.openProposalFor(f.statusKey)).toString();
  await (await as(a).signProposal(id)).wait();
  await (await as(b).signProposal(id)).wait();
  // D's key is removed, and C is no longer required for a suspension.
  await apply(
    () => as(b).proposeRemoveSigner(tiId, d.address),
    () => as(b).proposePolicy(tiId, 0, 2, 0, 0b100, 0),
  );
  const stranded = await f.contract.getProposal(id);
  assert.equal(stranded.state, 1n, 'no signature approved it');
  assert.equal(Number(stranded.rolesSignedMask), 0b11, 'A and B meet the new policy');
  closers.push(a, b);
  await watcher.watch();
  const [closed] = await raised('orphan_closed');
  assert.equal(closed.detail.ballot_id, id);
  assert.equal((await f.contract.getProposal(id)).state, 4n);
  assert.equal(await f.contract.openProposalFor(f.statusKey), 0n, 'the licence is free again');

  // A opens another; then its key lapses in the DID Registry, without an event on the contract.
  await (await as(a).proposeAction(tiId, f.statusKey, 0, '0x' + 'b3'.repeat(32))).wait();
  const next = (await f.contract.openProposalFor(f.statusKey)).toString();
  await watcher.watch();
  assert.equal((await f.contract.getProposal(next)).state, 1n, 'its proposer holds its role');
  await network.unlistKey(f.did, b, f.did + '#key-1');
  await watcher.watch();
  assert.equal((await f.contract.getProposal(next)).state, 4n);
  assert.equal((await raised('orphan_closed')).at(-1).detail.ballot_id, next);
});

test('a signature that completes the quorum says whether the change applied, and when it can be executed', async (context) => {
  // No decision waits here, so a rule change may later apply at once as well.
  const { f, network, tiId } = await watchedFixture({
    policies: pilotPolicies.map((policy, kind) => ({ ...policy, timelock: kind === 3 ? day : 0 })),
  });
  context.after(() => f.close());
  const now = async () => (await network.provider.getBlock('latest'))!.timestamp;
  const propose = async (change: object) => {
    const opened = await f.governance.admin(f.accounts.proposer, {
      vote: 'propose',
      role: 'A',
      ti: f.did,
      change,
    });
    assert.equal(opened.state, undefined, 'one signature completes no quorum');
    return String(opened.admin_proposal_id);
  };
  // Two changes by A and C: B's key is replaced, and rule changes no longer wait.
  const replacement = await network.newTiKey(f.ti);
  const rotation = await propose({
    action: 'replace_signer',
    subject: f.keys[1].address,
    replacement: replacement.address,
  });
  await (await f.contract.connect(f.keys[0]).proposePolicy(tiId, 3, 2, 0, 7, 0)).wait();
  const immediate = await f.contract.adminProposalCount();
  for (const change of [rotation, immediate])
    await (await f.contract.connect(network.supervisor).signAdminProposal(change)).wait();
  await network.increaseTime(day - 3600);
  // Meanwhile A and B approve a third under the old timelock.
  const held = await propose({ action: 'set_proposal_ttl', ttl: 20 * day });
  const approved = await f.governance.admin(f.accounts.second, {
    vote: 'sign',
    role: 'B',
    admin_proposal_id: held,
  });
  assert.equal(approved.state, 'approved');
  const executableAt = Date.parse(String(approved.executable_at)) / 1000;
  assert.ok(Math.abs(executableAt - ((await now()) + day)) < 60);
  await network.increaseTime(3601);
  for (const change of [rotation, immediate])
    await (await f.contract.connect(f.keys[0]).executeAdminProposal(change)).wait();
  assert.equal((await f.ledger.configuration(f.did)).policies.admin.timelock, 0);

  // B's new key completes the third one's quorum again: rule changes apply at once now, and this
  // one still waits out the timelock its veto holders were given.
  const afterRotation = postgresConsoleGovernance(f.database, {
    ledger: consoleLedger({
      chainId: network.chainId,
      address: network.governance,
      registry: network.registry,
      provider: network.provider,
      signersFor: async (_did, role) =>
        role === 'A'
          ? f.signers.A
          : auditedLedgerSigner(f.database, replacement, {
              keyId: 'rotated-' + replacement.address,
              purpose: 'governance_role_b',
              chainId: network.chainId,
              deployment: { governance: network.governance, registry: network.registry },
            }),
    }),
  });
  const regained = await afterRotation.admin(f.accounts.mixed, {
    vote: 'sign',
    role: 'B',
    admin_proposal_id: held,
  });
  assert.equal(regained.state, 'approved');
  assert.ok(
    Math.abs(Date.parse(String(regained.executable_at)) / 1000 - ((await now()) + day)) < 60,
    'a day again, from the quorum that returned',
  );
  assert.equal((await f.contract.getAdminProposal(held)).state, 2n);
  await network.increaseTime(day + 1);
  await afterRotation.admin(f.accounts.proposer, {
    vote: 'execute',
    role: 'A',
    admin_proposal_id: held,
  });
  assert.equal(Number((await f.contract.getTi(tiId)).proposalTtl), 20 * day);
  // A first quorum without a timelock applies with the signature that completes it.
  const last = await propose({ action: 'set_proposal_ttl', ttl: 21 * day });
  const applied = await afterRotation.admin(f.accounts.mixed, {
    vote: 'sign',
    role: 'B',
    admin_proposal_id: last,
  });
  assert.equal(applied.state, 'executed');
  assert.equal(Number((await f.contract.getTi(tiId)).proposalTtl), 21 * day);
});

test("a case waits for another proposal that holds its licence's only slot, and says which", async (context) => {
  const { f, network, raised, tiId } = await watchedFixture();
  context.after(() => f.close());
  // Opened outside the back-office, by the TI's own key.
  await (
    await f.contract.connect(f.keys[0]).proposeAction(tiId, f.statusKey, 0, '0x' + 'c3'.repeat(32))
  ).wait();
  const blocking = (await f.contract.openProposalFor(f.statusKey)).toString();
  const proposals = postgresStatusProposals(f.database, { protection: f.protection });
  const { proposal_id: id } = await proposals.propose(f.accounts.proposer, {
    credential_id: f.credential,
    action: 'revoke',
    reason_code: 'other',
    reason_note: 'must not wait unnoticed',
  });
  const stored = async () =>
    (await f.database.query('SELECT * FROM licence_status_proposals WHERE id=$1', [id])).rows[0];
  await f.deliver(id);
  let row = await stored();
  assert.equal(String(row.blocked_by_proposal), blocking);
  assert.equal(row.delivery_failed, false, 'it waits; nothing failed');
  assert.equal(row.onchain_proposal_id, null);
  const [alert] = await raised('proposal_blocked');
  assert.equal(alert.detail.blocking_proposal, blocking);
  assert.equal(alert.detail.proposer, f.keys[0].address);
  assert.equal(alert.detail.action, 'revoke');
  assert.deepEqual(alert.audience.sort(), ['supervisor', 'ti']);
  const listed = (await proposals.list(f.accounts.proposer, new URLSearchParams())).results.find(
    (item) => item.proposal_id === id,
  );
  assert.equal(String(listed?.blocked_by_proposal), blocking);
  // Told once, however often the sweep asks again.
  await f.retry();
  await f.deliver(id, 'reconcile');
  assert.equal((await raised('proposal_blocked')).length, 1);
  // A veto holder ends the other one, and the case goes on.
  await (
    await f.contract.connect(network.supervisor).cancelProposal(blocking, '0x' + '00'.repeat(32))
  ).wait();
  await f.retry();
  await f.deliver(id);
  row = await stored();
  assert.equal(row.blocked_by_proposal, null);
  assert.ok(row.onchain_proposal_id);
});

test("the approver's new key completes a revocation's quorum again when its old one was replaced meanwhile", async (context) => {
  const { f, network, tiId } = await watchedFixture();
  context.after(() => f.close());
  const proposals = postgresStatusProposals(f.database, { protection: f.protection });
  const { proposal_id: id } = await proposals.propose(f.accounts.proposer, {
    credential_id: f.credential,
    action: 'revoke',
    reason_code: 'other',
    reason_note: 'decided by two people',
  });
  // B's key is already being replaced when the revocation is approved.
  const replacement = await network.newTiKey(f.ti);
  await (
    await f.contract
      .connect(f.keys[0])
      .proposeReplaceSigner(tiId, f.keys[1].address, replacement.address)
  ).wait();
  const rotation = await f.contract.adminProposalCount();
  await (await f.contract.connect(network.supervisor).signAdminProposal(rotation)).wait();
  await network.increaseTime(day - 3600);
  await proposals.decide(f.accounts.mixed, id, 'approved');
  await f.deliver(id);
  const stored = async () =>
    (await f.database.query('SELECT * FROM licence_status_proposals WHERE id=$1', [id])).rows[0];
  const { onchain_proposal_id: onchain } = await stored();
  assert.equal((await f.contract.getProposal(onchain)).state, 2n);
  await network.increaseTime(3601);
  await (await f.contract.connect(f.keys[0]).executeAdminProposal(rotation)).wait();
  assert.equal(Number((await f.contract.getProposal(onchain)).rolesSignedMask), 0b1);

  const deliver = postgresGovernanceDelivery(
    f.database,
    governanceActions({
      chainId: network.chainId,
      address: network.governance,
      registry: network.registry,
      provider: network.provider,
      fromBlock: 0,
      signersFor: async () => ({
        proposer: f.signers.A,
        approver: auditedLedgerSigner(f.database, replacement, {
          keyId: 'rotated-' + replacement.address,
          purpose: 'governance_role_b',
          chainId: network.chainId,
          deployment: { governance: network.governance, registry: network.registry },
        }),
      }),
    }),
    f.protection,
  );
  await f.retry();
  await deliver(id, 'reconcile');
  const regained = await f.contract.getProposal(onchain);
  assert.equal(Number(regained.rolesSignedMask), 0b11);
  const now = (await network.provider.getBlock('latest'))!.timestamp;
  assert.ok(Math.abs(Number(regained.executableAt) - now - day) < 60, 'it waits a day again');
  assert.equal((await stored()).applied_at, null);
  await network.increaseTime(day + 1);
  await f.retry();
  await deliver(id, 'reconcile');
  assert.ok((await stored()).applied_at);
});

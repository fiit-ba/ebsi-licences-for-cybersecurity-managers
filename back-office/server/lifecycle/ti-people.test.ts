import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { keccak256, toUtf8Bytes, type Contract } from 'ethers';
import { backOfficeServer } from '../http/app.ts';
import { postgresAccounts } from '../identity/auth/accounts.ts';
import { operatorTokens } from '../identity/auth/tokens.ts';
import { kmsCeremonyFixture } from '../keys/fixtures/kms-ceremony.ts';
import { kmsKeyCeremony } from '../keys/kms-provider.ts';
import { postgresConsoleGovernance } from './console-governance.ts';
import { lifecycleFixture, lifecyclePassword } from './fixtures/runtime.ts';
import { testLedger } from './fixtures/ledger.ts';

// The contract numbers a ballot's states so.
const PROPOSED = 1n;
const APPROVED = 2n;
const EXECUTED = 3n;

// A TI's own account gives its people accounts and the roles A and B, and makes the TI's new A and
// B keys in KMS: no installation administrator takes part. A role of a TI's person counts for that
// TI alone. KMS is an in-memory double; the contract, the DID Registry and PostgreSQL are real.
test("a TI's own account manages its people and its A and B keys", async (context) => {
  const network = await testLedger();
  const f = await lifecycleFixture();
  const { database, accounts, contract } = f;
  const [, tao, tiOrganization] = f.organizations;
  const kms = kmsCeremonyFixture();
  const governance = postgresConsoleGovernance(database, {
    ledger: f.ledger,
    keyCeremony: kmsKeyCeremony(kms.client),
  });
  const other = randomUUID();
  const members: number[] = [];
  // Giving a role makes its group when the installation has none yet: the test removes those it made.
  const groups = ['plr_governance_a', 'plr_governance_b'];
  const groupsBefore = (
    await database.query('SELECT name FROM operator_groups WHERE name=ANY($1::text[])', [groups])
  ).rows.map((row) => row.name);
  context.after(async () => {
    await database.query('DELETE FROM operator_groups WHERE name=ANY($1::text[])', [
      groups.filter((name) => !groupsBefore.includes(name)),
    ]);
    await database.query('DELETE FROM accredited_organizations WHERE id=$1', [other]);
    await database.query('DELETE FROM operator_accounts WHERE id=ANY($1::int[])', [members]);
    await database.query('DELETE FROM signing_key_provisions WHERE organization_id=$1', [
      tiOrganization,
    ]);
    await database.query('DELETE FROM issuer_signing_keys WHERE organization_id=$1', [
      tiOrganization,
    ]);
    await f.close();
  });
  const tokens = operatorTokens('ti-people-test-only-session-secret-value');
  const server = backOfficeServer({ accounts: postgresAccounts(database), tokens, governance });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const call = async (path: string, actor: number, body?: object) => {
    // A session carries the account's version: deactivation ends the sessions it had.
    const account = (
      await database.query('SELECT id,auth_version FROM operator_accounts WHERE id=$1', [actor])
    ).rows[0];
    const response = await fetch(origin + '/registry/' + path + '/', {
      method: body ? 'POST' : 'GET',
      headers: {
        authorization: 'Bearer ' + (await tokens.pair(account)).access,
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  type Person = { account_id: number; username: string; manager: boolean; role: string | null };
  type Key = {
    kid: string;
    role: string;
    state: string;
    address: string;
    public_jwk: { x: string; y: string };
    listed: boolean | null;
    contract_role: string | null;
  };
  let member = 0;

  await context.test('only the account the TI registered with manages its people', async () => {
    const listed = await call('governance/people', accounts.proposer);
    assert.equal(listed.status, 200, JSON.stringify(listed));
    assert.equal(listed.body.ti.did, f.did);
    assert.deepEqual(
      listed.body.people.map((person: Person) => [person.account_id, person.manager]),
      [[accounts.proposer, true]],
    );
    for (const actor of [accounts.second, accounts.tao, accounts.root]) {
      const refused = await call('governance/people', actor);
      assert.equal(refused.status, 403);
      assert.equal(refused.body.reason, 'NotTiManager');
    }
    const roles = await call('governance/roles', accounts.proposer);
    assert.equal(roles.body.ti_manager, true);
  });

  await context.test('it creates an account for one of its people, with role B', async () => {
    const username = 'ti-person-' + randomUUID();
    const email = username + '@example.test';
    const weak = await call('governance/people', accounts.proposer, {
      action: 'create',
      username,
      email,
      password: 'short',
      role: 'B',
    });
    assert.equal(weak.status, 400);
    assert.equal(weak.body.reason, 'WeakPassword');
    const added = await call('governance/people', accounts.proposer, {
      action: 'create',
      username,
      email,
      password: lifecyclePassword,
      role: 'B',
    });
    assert.equal(added.status, 201, JSON.stringify(added));
    const person = added.body.people.find((item: Person) => item.username === username);
    member = person.account_id;
    members.push(member);
    assert.equal(person.role, 'B');
    assert.equal(person.manager, false);
    const taken = await call('governance/people', accounts.proposer, {
      action: 'create',
      username,
      email,
      password: lifecyclePassword,
    });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.reason, 'UsernameTaken');
    // The person acts for the TI, and is not its manager.
    assert.equal((await call('governance/people', member)).body.reason, 'NotTiManager');
    const roles = await call('governance/roles', member);
    const own = roles.body.tis.find((ti: { did: string }) => ti.did === f.did);
    assert.equal(own.own, true);
    assert.deepEqual(own.body_roles, ['B']);
    assert.equal(roles.body.ti_manager, false);
    const audit = await database.query(
      "SELECT detail FROM audit_entries WHERE event='organization.member_added' AND actor_id=$1",
      [accounts.proposer],
    );
    assert.deepEqual(audit.rows[0].detail, { account_id: member, role: 'B' });
  });

  await context.test('it changes a role and deactivates a person, not itself', async () => {
    const changed = await call('governance/people', accounts.proposer, {
      action: 'update',
      account_id: member,
      role: 'A',
    });
    assert.equal(changed.status, 200, JSON.stringify(changed));
    const roles = await database.query(
      'SELECT role FROM operator_governance_roles WHERE account_id=$1',
      [member],
    );
    assert.deepEqual(
      roles.rows.map((row) => row.role),
      ['A'],
    );
    const self = await call('governance/people', accounts.proposer, {
      action: 'update',
      account_id: accounts.proposer,
      active: false,
    });
    assert.equal(self.status, 409);
    assert.equal(self.body.reason, 'ManagerStaysActive');
    const stranger = await call('governance/people', accounts.proposer, {
      action: 'update',
      account_id: accounts.second,
      role: 'A',
    });
    assert.equal(stranger.status, 404);
    assert.equal(stranger.body.reason, 'UnknownPerson');
    const before = (
      await database.query('SELECT auth_version FROM operator_accounts WHERE id=$1', [member])
    ).rows[0].auth_version;
    const off = await call('governance/people', accounts.proposer, {
      action: 'update',
      account_id: member,
      active: false,
    });
    assert.equal(off.status, 200, JSON.stringify(off));
    const after = (
      await database.query('SELECT active,auth_version FROM operator_accounts WHERE id=$1', [
        member,
      ])
    ).rows[0];
    assert.equal(after.active, false);
    assert.equal(after.auth_version, before + 1);
    // Back as B, for the votes below.
    const on = await call('governance/people', accounts.proposer, {
      action: 'update',
      account_id: member,
      active: true,
      role: 'B',
    });
    assert.equal(on.status, 200, JSON.stringify(on));
  });

  await context.test("a TI's people vote for their own TI only", async () => {
    const otherTi = await network.newTi();
    await database.query(
      `INSERT INTO accredited_organizations(id,name,kind,parent_id,account_id,did,tir_attribute_id,governance_configured_at)
       VALUES($1,'Other TI','ti',$2,$3,$4,$5,now())`,
      [other, tao, accounts.outsider, otherTi.did, otherTi.attributeId],
    );
    const statusKey = await network.recordLicence(otherTi);
    await (
      await (contract.connect(otherTi.keys[0]) as Contract).proposeAction(
        await contract.computeTiId(otherTi.did),
        statusKey,
        0,
        keccak256(toUtf8Bytes('ti-people-other')),
      )
    ).wait();
    const id = String(await contract.proposalCount());
    for (const [actor, role] of [
      [accounts.proposer, 'A'],
      [member, 'B'],
    ] as const) {
      const refused = await call('governance/vote', actor, {
        proposal_id: id,
        vote: 'cancel',
        role,
      });
      assert.equal(refused.status, 403, JSON.stringify(refused));
      assert.equal(refused.body.reason, 'NotYourTi');
    }
    assert.equal((await contract.getProposal(id)).state, PROPOSED);
    const of = async (actor: number) =>
      Object.fromEntries(
        (await call('governance/roles', actor)).body.tis.map(
          (ti: { did: string; body_roles: string[] }) => [ti.did, ti.body_roles],
        ),
      );
    const proposer = await of(accounts.proposer);
    assert.deepEqual(proposer[f.did], ['A', 'B']);
    assert.deepEqual(proposer[otherTi.did], []);
    // An account that acts for no organization keeps its roles for every TI.
    assert.deepEqual((await of(accounts.second))[otherTi.did], ['B']);
  });

  await context.test('it makes a new key A in KMS and replaces the old one with it', async () => {
    const made = await call('governance/keys', accounts.proposer, { action: 'create', role: 'A' });
    assert.equal(made.status, 201, JSON.stringify(made));
    const [key] = made.body.keys as Key[];
    assert.equal(key.role, 'A');
    assert.equal(key.state, 'pending');
    assert.equal(key.listed, false);
    assert.equal(key.contract_role, '');
    // A key that waits is returned again, not made twice.
    const again = await call('governance/keys', accounts.proposer, { action: 'create', role: 'A' });
    assert.equal(again.status, 201);
    assert.deepEqual(
      again.body.keys.map((item: Key) => item.kid),
      [key.kid],
    );
    assert.equal(kms.state.creates, 1);
    // The TI's person sees the keys and makes none; an outsider sees none.
    const seen = await call('governance/keys', member);
    assert.equal(seen.status, 200);
    assert.equal(seen.body.manager, false);
    const refused = await call('governance/keys', member, { action: 'create', role: 'B' });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.reason, 'NotTiManager');
    assert.equal((await call('governance/keys', accounts.second)).body.reason, 'NotTiManager');

    // The TI lists the key in its DID document with its own wallet.
    const hex = (value: string) => Buffer.from(value, 'base64url').toString('hex');
    await network.listTiKey(f.ti, '0x04' + hex(key.public_jwk.x) + hex(key.public_jwk.y));
    assert.equal((await call('governance/keys', accounts.proposer)).body.keys[0].listed, true);

    const proposed = await call('governance/admin', accounts.proposer, {
      vote: 'propose',
      role: 'A',
      change: { action: 'replace_signer', subject: f.keys[0].address, replacement: key.address },
      ti: f.did,
    });
    assert.equal(proposed.status, 200, JSON.stringify(proposed));
    const change = proposed.body.admin_proposal_id;
    const signed = await call('governance/admin', member, {
      vote: 'sign',
      role: 'B',
      admin_proposal_id: change,
    });
    assert.equal(signed.status, 200, JSON.stringify(signed));
    assert.equal((await contract.getAdminProposal(change)).state, APPROVED);
    await network.increaseTime(86400 + 1);
    const executed = await call('governance/admin', member, {
      vote: 'execute',
      role: 'B',
      admin_proposal_id: change,
    });
    assert.equal(executed.status, 200, JSON.stringify(executed));
    assert.equal((await contract.getAdminProposal(change)).state, EXECUTED);

    // The contract made it the TI's key A: it is the one that signs now.
    const after = (await call('governance/keys', accounts.proposer)).body.keys as Key[];
    const now = after.find((item) => item.kid === key.kid)!;
    assert.equal(now.state, 'active');
    assert.equal(now.contract_role, 'A');
    const audit = await database.query(
      "SELECT detail FROM audit_entries WHERE event='key.activated' AND organization_id=$1",
      [tiOrganization],
    );
    assert.equal(audit.rows[0].detail.kid, key.kid);
  });

  await context.test('it discards a new key that waits, and only such a key', async () => {
    const made = await call('governance/keys', accounts.proposer, { action: 'create', role: 'B' });
    assert.equal(made.status, 201, JSON.stringify(made));
    const waiting = (made.body.keys as Key[]).find((item) => item.state === 'pending')!;
    assert.equal(waiting.role, 'B');
    const byMember = await call('governance/keys', member, {
      action: 'discard',
      kid: waiting.kid,
    });
    assert.equal(byMember.status, 403);
    assert.equal(byMember.body.reason, 'NotTiManager');
    const discarded = await call('governance/keys', accounts.proposer, {
      action: 'discard',
      kid: waiting.kid,
    });
    assert.equal(discarded.status, 200, JSON.stringify(discarded));
    assert.equal(
      (discarded.body.keys as Key[]).find((item) => item.kid === waiting.kid)!.state,
      'retired',
    );
    const active = (discarded.body.keys as Key[]).find((item) => item.state === 'active')!;
    for (const kid of [waiting.kid, active.kid]) {
      const refused = await call('governance/keys', accounts.proposer, { action: 'discard', kid });
      assert.equal(refused.status, 404);
      assert.equal(refused.body.reason, 'UnknownKey');
    }
  });
});

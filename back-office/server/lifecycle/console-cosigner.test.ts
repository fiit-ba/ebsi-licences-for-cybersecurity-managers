import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { keccak256, toUtf8Bytes, type Contract } from 'ethers';
import { backOfficeServer } from '../http/app.ts';
import { postgresAccounts } from '../identity/auth/accounts.ts';
import { operatorTokens } from '../identity/auth/tokens.ts';
import { lifecycleFixture } from './fixtures/runtime.ts';
import { testLedger } from './fixtures/ledger.ts';

// The contract numbers a ballot's states so.
const PROPOSED = 1n;
const APPROVED = 2n;
const CANCELLED = 4n;

// A TI's cosigner in role C is the DID of the installation's root: the root's account votes in
// role C through the console, with the root's ledger key, which its DID lists. KMS is substituted
// with local EC keys; the contract, the DID Registry and PostgreSQL are real.
test('a TAO or root whose DID is a cosigner vetoes and signs in its role through the console', async (context) => {
  const network = await testLedger();
  const cosigner = await network.newDid();
  const f = await lifecycleFixture(undefined, undefined, {
    cosigners: [{ did: cosigner.did, role: 3 }],
    cosignerKeys: { [cosigner.did]: cosigner.keys[0] },
  });
  context.after(() => f.close());
  const { database, accounts, governance, contract } = f;
  const [root] = f.organizations;
  const tiId = await contract.computeTiId(f.did);
  const tokens = operatorTokens('cosigner-test-only-session-secret-value');
  const server = backOfficeServer({ accounts: postgresAccounts(database), tokens, governance });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const bearer = Object.fromEntries(
    await Promise.all(
      Object.entries(accounts).map(async ([name, id]) => [
        name,
        (await tokens.pair({ id })).access,
      ]),
    ),
  );
  const call = async (path: string, actor: string, body?: object) => {
    const response = await fetch(origin + '/registry/' + path + '/', {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + bearer[actor], 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  };
  /**
   * Open a suspension of a fresh licence of the TI with its key A, outside the back-office.
   * @param suffix - Distinguishes the reason.
   * @returns The proposal id.
   */
  const propose = async (suffix: string) => {
    const statusKey = await network.recordLicence(f.ti);
    await (
      await (contract.connect(f.keys[0]) as Contract).proposeAction(
        tiId,
        statusKey,
        0,
        keccak256(toUtf8Bytes('cosigner-' + suffix)),
      )
    ).wait();
    return String(await contract.proposalCount());
  };
  type ConsoleTi = { did: string; cosigner_roles: string[]; addresses: Record<string, string> };
  const tiOf = (roles: { body: { tis: ConsoleTi[] } }) =>
    roles.body.tis.find((ti) => ti.did === f.did);

  await context.test('a root whose DID is no cosigner holds no role', async () => {
    const roles = await call('governance/roles', 'root');
    assert.deepEqual(roles.body.roles, []);
    assert.deepEqual(tiOf(roles)?.cosigner_roles, []);
    const id = await propose('unlinked');
    const refused = await call('governance/vote', 'root', {
      proposal_id: id,
      vote: 'cancel',
      role: 'C',
    });
    assert.equal(refused.status, 403);
    assert.equal(refused.body.reason, 'RoleNotAssigned');
    assert.equal((await contract.getProposal(id)).state, PROPOSED);
  });

  await database.query('UPDATE accredited_organizations SET did=$2 WHERE id=$1', [
    root,
    cosigner.did,
  ]);

  await context.test('the root vetoes a decision in role C, and only vetoes it', async () => {
    const roles = await call('governance/roles', 'root');
    assert.deepEqual(roles.body.roles, []);
    assert.deepEqual(tiOf(roles)?.cosigner_roles, ['C']);
    assert.equal(tiOf(roles)?.addresses.C, cosigner.keys[0].address);
    assert.equal(roles.body.ti, f.did);
    // Another account, the TAO's, is not the cosigner.
    assert.deepEqual(tiOf(await call('governance/roles', 'tao'))?.cosigner_roles, []);

    const id = await propose('veto');
    for (const vote of ['execute', 'expire'])
      assert.equal(
        (await call('governance/vote', 'root', { proposal_id: id, vote, role: 'C' })).body.reason,
        'RoleNotPermitted',
      );
    const outsider = await call('governance/vote', 'tao', {
      proposal_id: id,
      vote: 'cancel',
      role: 'C',
    });
    assert.equal(outsider.body.reason, 'RoleNotAssigned');
    const vetoed = await call('governance/vote', 'root', {
      proposal_id: id,
      vote: 'cancel',
      role: 'C',
    });
    assert.equal(vetoed.status, 200, JSON.stringify(vetoed));
    assert.equal((await contract.getProposal(id)).state, CANCELLED);
    const audit = await database.query(
      "SELECT detail FROM audit_entries WHERE event='governance.cancelled' AND actor_id=$1 ORDER BY id DESC LIMIT 1",
      [accounts.root],
    );
    assert.equal(audit.rows[0].detail.signer_role, 'C');
    assert.equal(audit.rows[0].detail.transaction_hash, vetoed.body.transaction_hash);
  });

  await context.test(
    "a TI's rules and keys are its own: the root vetoes a change of them, and proposes and signs none",
    async () => {
      // A new key loosens the multisig; the TI's two keys decide it, with no cosigner asked.
      const newAddress = (await network.newTiKey(f.ti)).address;
      const proposed = await call('governance/admin', 'proposer', {
        vote: 'propose',
        role: 'A',
        change: { action: 'add_signer', subject: newAddress, signer_role: 'A' },
        ti: f.did,
      });
      assert.equal(proposed.status, 200, JSON.stringify(proposed));
      const id = proposed.body.admin_proposal_id;
      for (const vote of ['propose', 'sign', 'execute']) {
        const refused = await call('governance/admin', 'root', {
          vote,
          role: 'C',
          ...(vote === 'propose'
            ? { change: { action: 'set_proposal_ttl', ttl: 31 * 86400 }, ti: f.did }
            : { admin_proposal_id: id }),
        });
        assert.equal(refused.status, 403);
        assert.equal(refused.body.reason, 'RoleNotPermitted');
      }
      const check = await call('governance/admin/check', 'second', {
        admin_proposal_id: id,
        role: 'B',
      });
      assert.equal(check.body.allowed, true);
      const signed = await call('governance/admin', 'second', {
        vote: 'sign',
        role: 'B',
        admin_proposal_id: id,
      });
      assert.equal(signed.status, 200, JSON.stringify(signed));
      // A and B meet the quorum; the change waits out its timelock.
      assert.equal((await contract.getAdminProposal(id)).state, APPROVED);
      assert.equal(signed.body.state, 'approved');
      // The rule for rule changes gives C the veto: the root closes the change before it runs.
      const vetoed = await call('governance/admin', 'root', {
        vote: 'cancel',
        role: 'C',
        admin_proposal_id: id,
      });
      assert.equal(vetoed.status, 200, JSON.stringify(vetoed));
      assert.equal((await contract.getAdminProposal(id)).state, CANCELLED);
    },
  );

  await context.test(
    "any registered organization whose DID holds C votes in it, a TI's as well",
    async () => {
      const other = randomUUID();
      // The root moves to another DID: the cosigner's is now another TI's.
      await database.query('UPDATE accredited_organizations SET did=$2 WHERE id=$1', [
        root,
        (await network.newDid()).did,
      ]);
      try {
        await database.query(
          "INSERT INTO accredited_organizations(id,name,kind,parent_id,account_id,did) VALUES($1,'Cosigning TI','ti',$2,$3,$4)",
          [other, f.organizations[1], accounts.outsider, cosigner.did],
        );
        assert.deepEqual(tiOf(await call('governance/roles', 'root'))?.cosigner_roles, []);
        const roles = await call('governance/roles', 'outsider');
        assert.deepEqual(tiOf(roles)?.cosigner_roles, ['C']);
        assert.deepEqual(roles.body.roles, []);
        const id = await propose('ti-cosigner');
        const vetoed = await call('governance/vote', 'outsider', {
          proposal_id: id,
          vote: 'cancel',
          role: 'C',
        });
        assert.equal(vetoed.status, 200, JSON.stringify(vetoed));
        assert.equal((await contract.getProposal(id)).state, CANCELLED);
      } finally {
        await database.query('DELETE FROM accredited_organizations WHERE id=$1', [other]);
        await database.query('UPDATE accredited_organizations SET did=$2 WHERE id=$1', [
          root,
          cosigner.did,
        ]);
      }
    },
  );

  await context.test('a root that lost its accreditation votes no more', async () => {
    const id = await propose('withdrawn');
    await database.query(
      "UPDATE accredited_organizations SET revoked_at=now(),revocation_reason='test' WHERE id=$1",
      [root],
    );
    const refused = await call('governance/vote', 'root', {
      proposal_id: id,
      vote: 'cancel',
      role: 'C',
    });
    // Its account is refused before any role is looked at.
    assert.equal(refused.status, 401);
    assert.equal(refused.body.reason, 'AccreditationRevoked');
    assert.equal((await contract.getProposal(id)).state, PROPOSED);
  });
});

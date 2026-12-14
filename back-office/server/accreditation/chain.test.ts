import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import pg from 'pg';
import { postgresTrustChain } from './chain.ts';

// A RootTAO accredits several TAOs and each has its own governance contract and licence registry:
// the trust chain names each TAO's pair, so the console shows it with that TAO.
test("the trust chain names each TAO's own contracts", async (context) => {
  assert.equal(process.env.PGDATABASE, 'atest_back_office_test');
  const database = new pg.Pool();
  const suffix = randomUUID();
  const {
    rows: [account],
  } = await database.query(
    "INSERT INTO operator_accounts (username, password_hash) VALUES ($1, 'unused') RETURNING id",
    ['chain-root-' + suffix],
  );
  await database.query("INSERT INTO operator_roles VALUES ($1, 'plr_rtao')", [account.id]);
  const {
    rows: [root],
  } = await database.query(
    "INSERT INTO accredited_organizations (name, kind, account_id) VALUES ('Chain Root', 'rtao', $1) RETURNING id",
    [account.id],
  );
  const taos: string[] = [];
  for (const name of ['First TAO', 'Second TAO'])
    taos.push(
      (
        await database.query(
          "INSERT INTO accredited_organizations (name, kind, parent_id) VALUES ($1, 'tao', $2) RETURNING id",
          [name, root.id],
        )
      ).rows[0].id,
    );
  context.after(async () => {
    await database.query('DELETE FROM accredited_organizations WHERE id = ANY($1::uuid[])', [taos]);
    await database.query('DELETE FROM accredited_organizations WHERE id = $1', [root.id]);
    await database.query('DELETE FROM operator_accounts WHERE id = $1', [account.id]);
    await database.end();
  });
  const pair = {
    governance: '0x' + '11'.repeat(20),
    registry: '0x' + '22'.repeat(20),
  };
  const contractsOf = async (taoId: string) => {
    if (taoId === taos[0]) return { ...pair, taoId, taoDid: '', block: 0 };
    if (taoId === taos[1]) throw new Error('ledger unavailable');
    return undefined;
  };

  const chain = await postgresTrustChain(database, { contractsOf }).read(account.id);
  const byName = Object.fromEntries(chain.accredited.map((row) => [row.name, row]));
  assert.deepEqual(byName['First TAO'].contracts, pair);
  // One the ledger cannot tell now is unknown, not an error for the whole chain.
  assert.equal(byName['Second TAO'].contracts, null);

  // An installation that knows no contracts says nothing of them.
  const plain = await postgresTrustChain(database).read(account.id);
  assert.ok(plain.accredited.every((row) => !Object.hasOwn(row, 'contracts')));
});

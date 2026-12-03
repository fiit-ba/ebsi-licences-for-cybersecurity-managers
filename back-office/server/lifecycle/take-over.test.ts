import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Contract, HDNodeWallet, type Wallet } from 'ethers';
import pg from 'pg';
import { REGISTRY_ABI } from '../../shared/governance-contract.ts';
import { readTiStanding } from '../../shared/ti-standing.ts';
import { AccreditationError, postgresInvitations } from '../accreditation/invitations.ts';
import { attributeFor } from '../ebsi/publisher.ts';
import {
  certificateIdHash,
  certificateStatusKey,
  issuanceProtection,
} from '../issuance/protection.ts';
import { auditedLedgerSigner } from '../keys/ledger-signing.ts';
import { postgresCertificateList } from './certificates.ts';
import { consoleLedger, type ConsoleLedger } from './console-ledger.ts';
import { postgresConsoleGovernance } from './console-governance.ts';
import { postgresGovernanceDelivery } from './delivery.ts';
import { testLedger } from './fixtures/ledger.ts';
import { governanceActions, type GovernanceActions } from './governance.ts';
import { governanceWatch } from './governance-watch.ts';
import { postgresStatusProposals } from './proposals.ts';
import {
  contractTemplates,
  taoContractDeployment,
  taoContractDirectory,
  type TaoContracts,
} from './tao-contracts.ts';
import { pilotRules, tiGovernanceSetup, tiIdOf } from './ti-governance.ts';

const base64url = (hex: string) => Buffer.from(hex, 'hex').toString('base64url');

/**
 * A ledger key's public JWK, as the KMS key of a role is stored.
 * @param key - The key.
 * @returns The JWK.
 */
function publicJwk(key: Wallet) {
  const point = key.signingKey.publicKey.slice(4);
  return {
    kty: 'EC',
    crv: 'secp256k1',
    x: base64url(point.slice(0, 64)),
    y: base64url(point.slice(64)),
  };
}

/**
 * Delete the test's whole hierarchy: its organizations with their keys, licences and cases, the
 * schemas the licences name and the operators' accounts. The audit journal stays.
 * @param database - Test database.
 * @param prefix - What the RootTAO's name and the accounts' usernames carry.
 * @returns Completion.
 */
async function removeHierarchy(database: pg.Pool, prefix: string) {
  const { rows: organizations } = await database.query<{ id: string }>(
    `WITH RECURSIVE tree AS (
       SELECT id FROM accredited_organizations WHERE name='Root ' || $1
       UNION ALL SELECT o.id FROM accredited_organizations o JOIN tree ON o.parent_id=tree.id
     ) SELECT id FROM tree`,
    [prefix],
  );
  const ids = organizations.map((organization) => organization.id);
  const { rows: licences } = await database.query<{ id: string; schema_id: string }>(
    'SELECT id, schema_id FROM registered_licences WHERE issuer_id=ANY($1::uuid[])',
    [ids],
  );
  const licenceIds = licences.map((licence) => licence.id);
  const schemaIds = [...new Set(licences.map((licence) => licence.schema_id))];
  for (const table of ['licence_emergency_suspensions', 'licence_status_proposals'])
    await database.query(`DELETE FROM ${table} WHERE licence_id=ANY($1)`, [licenceIds]);
  await database.query('DELETE FROM registered_licences WHERE id=ANY($1)', [licenceIds]);
  await database.query(
    'DELETE FROM accreditation_withdrawals WHERE revoked_organization_id=ANY($1::uuid[])',
    [ids],
  );
  await database.query('DELETE FROM issuer_signing_keys WHERE organization_id=ANY($1::uuid[])', [
    ids,
  ]);
  await database.query('DELETE FROM accredited_organizations WHERE id=ANY($1::uuid[])', [ids]);
  await database.query('DELETE FROM licence_schema_versions WHERE schema_id=ANY($1)', [schemaIds]);
  await database.query('DELETE FROM licence_schemas WHERE id=ANY($1)', [schemaIds]);
  await database.query("DELETE FROM operator_accounts WHERE username LIKE $1 || '.%'", [prefix]);
}

test('a TAO that loses its accreditation leaves its pair to wind down while another TAO takes its TI over, and gets the pair back when it is accredited again', async (context) => {
  assert.equal(process.env.PGDATABASE, 'atest_back_office_test');
  const database = new pg.Pool();
  const network = await testLedger();
  const { provider, chainId } = network;
  const protection = issuanceProtection(Buffer.alloc(32, 71));
  const prefix = 'takeover-' + randomUUID();
  // Later checks of a run share the database: its organizations, licences and schema go.
  context.after(() => removeHierarchy(database, prefix).finally(() => database.end()));
  const account = async (name: string, roles: string[], governanceRoles: string[] = []) => {
    const {
      rows: [{ id }],
    } = await database.query(
      "INSERT INTO operator_accounts(username,password_hash) VALUES($1,'x') RETURNING id",
      [`${prefix}.${name}`],
    );
    for (const role of roles)
      await database.query('INSERT INTO operator_roles VALUES($1,$2)', [id, role]);
    for (const role of governanceRoles)
      await database.query('INSERT INTO operator_governance_roles VALUES($1,$2)', [id, role]);
    return id as number;
  };
  const accounts = {
    root: await account('root', ['plr_rtao']),
    first: await account('first', ['plr_tao']),
    second: await account('second', ['plr_tao']),
    restored: await account('restored', ['plr_tao']),
    proposer: await account('proposer', ['plr_status_manager'], ['A']),
    approver: await account('approver', ['plr_status_manager'], ['B']),
  };
  await database.query(
    "INSERT INTO accredited_organizations(name,kind,account_id,did) VALUES($1,'rtao',$2,$3)",
    ['Root ' + prefix, accounts.root, network.rootTao.did],
  );
  const invitations = postgresInvitations(database, {
    didRegistered: async () => true,
    maxAccreditationDays: 3650,
    governanceEnabled: true,
    protection,
  });

  // Two TAOs the RootTAO accredited, selected here and signed up.
  const taoKeys = new Map<string, Wallet>();
  const accreditedTao = async (name: 'first' | 'second') => {
    const { did, keys } = await network.newDid();
    taoKeys.set(did, keys[0]);
    const attributeId = await network.accredit(did, 'TAO', network.rootTao);
    const selected = await invitations.select(accounts.root, { name: name + ' ' + prefix, did });
    await database.query(
      'UPDATE accredited_organizations SET account_id=$2, tir_attribute_id=$3, invitation_digest=NULL, invitation_expires_at=NULL WHERE id=$1',
      [selected.organization_id, accounts[name], attributeId],
    );
    return { id: selected.organization_id as string, did, attributeId, key: keys[0] };
  };
  const first = await accreditedTao('first');
  const second = await accreditedTao('second');

  const templates = contractTemplates(undefined);
  const deployment = taoContractDeployment(database, {
    provider,
    factory: network.proxyFactory,
    templates,
    deployer: async () => ({
      signer: HDNodeWallet.fromPhrase(
        'test test test test test test test test test test test junk',
        undefined,
        "m/44'/60'/0'/0/0",
      ).connect(provider),
      did: '',
    }),
    owner: async (taoId) => {
      const { rows } = await database.query(
        'SELECT did FROM accredited_organizations WHERE id=$1',
        [taoId],
      );
      return taoKeys.get(rows[0].did)!;
    },
  });
  const directory = taoContractDirectory(database);
  const setup = tiGovernanceSetup(database, {
    provider,
    pairOf: (taoId) => deployment.ensure(taoId),
    taoSigner: async (taoId) => {
      const { rows } = await database.query(
        'SELECT did FROM accredited_organizations WHERE id=$1',
        [taoId],
      );
      return taoKeys.get(rows[0].did)!;
    },
    rules: pilotRules,
    supervisorDid: network.supervisorDid,
  });

  // One TI, whose DID lists the keys of each organization it is here: A and B under the first
  // TAO, A and B under the second.
  const ti = await network.newDid(4);
  const tiKeys = new Map<string, Wallet[]>();
  const signUp = async (organizationId: string, keys: Wallet[], attributeId: string) => {
    tiKeys.set(organizationId, keys);
    await database.query('UPDATE accredited_organizations SET tir_attribute_id=$2 WHERE id=$1', [
      organizationId,
      attributeId,
    ]);
    for (const [index, key] of keys.entries())
      await database.query(
        `INSERT INTO issuer_signing_keys(organization_id,kid,kms_key_id,public_jwk,active,purpose,activated_at)
         VALUES($1,$2,$3,$4,true,$5,now())`,
        [
          organizationId,
          `${ti.did}#${key.address}`,
          'kms-' + key.address,
          JSON.stringify(publicJwk(key)),
          index ? 'governance_role_b' : 'governance_role_a',
        ],
      );
  };
  const until = () => new Date(Date.now() + 300 * 86_400_000).toISOString();
  const under = await invitations.select(accounts.first, {
    name: 'TI ' + prefix,
    did: ti.did,
    accredited_until: until(),
  });
  const firstTi = under.organization_id as string;
  await signUp(firstTi, ti.keys.slice(0, 2), await network.accredit(ti.did, 'TI', first));
  assert.deepEqual(await setup.ensure(firstTi), { state: 'configured' });
  await database.query(
    'UPDATE accredited_organizations SET account_id=$2, invitation_digest=NULL, invitation_expires_at=NULL WHERE id=$1',
    [firstTi, accounts.proposer],
  );
  const oldPair = (await directory.ofOrganization(firstTi))!;

  // A licence the TI records under the first TAO.
  const schema = randomUUID();
  await database.query(
    "INSERT INTO licence_schemas(id,credential_type,name_sk) VALUES($1,$2,'Takeover')",
    [schema, 'Takeover' + schema.replaceAll('-', '')],
  );
  await database.query(
    "INSERT INTO licence_schema_versions(schema_id,version,fields,tsr_id,registered_at) VALUES($1,1,'[]','fixture',now())",
    [schema],
  );
  const licence = async (organizationId: string, pair: TaoContracts) => {
    const id = randomUUID();
    const credential = 'urn:uuid:' + id;
    const statusKey = certificateStatusKey(ti.did, credential);
    const credentialHash = randomBytes(32);
    await database.query(
      `INSERT INTO registered_licences(id,credential_id,registered_id,issuer_id,issuer_did,schema_id,schema_version,licence_number,status_key,credential_hash,private_data,created_by,ledger_registered_at)
       VALUES($1,$2,$3,$4,$5,$6,1,$2,$7,$8,$9,$10,now())`,
      [
        id,
        credential,
        'urn:uuid:' + randomUUID(),
        organizationId,
        ti.did,
        schema,
        statusKey,
        credentialHash,
        protection.seal(id, { holder_reference: 'private', claims: { licenceNumber: id } }),
        accounts.proposer,
      ],
    );
    await (
      await new Contract(
        pair.registry,
        REGISTRY_ABI,
        tiKeys.get(organizationId)![0],
      ).registerCertificate(
        '0x' + certificateIdHash(credential).toString('hex'),
        ti.did,
        0,
        0,
        '0x' + credentialHash.toString('hex'),
        1,
      )
    ).wait();
    return { id, credential, statusKey: '0x' + statusKey.toString('hex') };
  };
  const old = await licence(firstTi, oldPair);
  const kept = await licence(firstTi, oldPair);
  // One nobody collected, so the registry never recorded it.
  const uncollected = randomUUID();
  await database.query(
    `INSERT INTO registered_licences(id,credential_id,registered_id,issuer_id,issuer_did,schema_id,schema_version,licence_number,private_data,created_by)
     VALUES($1,$2,$3,$4,$5,$6,1,$2,$7,$8)`,
    [
      uncollected,
      'urn:uuid:' + uncollected,
      'urn:uuid:' + randomUUID(),
      firstTi,
      ti.did,
      schema,
      protection.seal(uncollected, { holder_reference: 'private', claims: {} }),
      accounts.proposer,
    ],
  );
  const registryOf = (pair: TaoContracts) => new Contract(pair.registry, REGISTRY_ABI, provider);
  const standingOf = async (pair: TaoContracts, key: string) =>
    Number((await registryOf(pair).certificateStatus(key)).standing);
  const active = await standingOf(oldPair, old.statusKey);

  // While its TAO has standing, nobody else can select the TI.
  const take = () =>
    invitations.select(accounts.second, {
      name: 'TI ' + prefix,
      did: ti.did,
      accredited_until: until(),
    });
  await assert.rejects(
    take(),
    (error) => error instanceof AccreditationError && error.body.reason === 'DidTaken',
  );

  // The RootTAO revokes the first TAO, here and in the Trusted Issuers Registry.
  const revoked = await invitations.revoke(accounts.root, {
    organization_id: first.id,
    reason: 'breach',
  });
  assert.equal(revoked.revocations_proposed, 3);
  await network.revokeAccreditation(first.did, first.attributeId, network.rootTao);
  const tiId = tiIdOf(ti.did);
  const lost = await readTiStanding(provider, oldPair.governance, tiId);
  assert.equal(lost.accredited, false);
  assert.equal(lost.loss, 'tao', "the TI's own attribute still stands");
  assert.ok(
    lost.signers.every((signer) => signer.live),
    'its keys keep their roles: they suspend and revoke',
  );

  // The second TAO takes the TI over: another organization with the same DID, set up on the
  // second TAO's own pair.
  const taken = await take();
  const secondTi = taken.organization_id as string;
  const former = (
    await database.query('SELECT * FROM accredited_organizations WHERE id=$1', [firstTi])
  ).rows[0];
  assert.ok(former.revoked_at, 'the organization it was ended with its TAO');
  assert.equal(former.revocation_reason, 'breach');
  assert.equal(
    (
      await database.query(
        "SELECT detail FROM audit_entries WHERE event='organization.selected' AND organization_id=$1",
        [secondTi],
      )
    ).rows[0].detail.former_organization_id,
    firstTi,
  );
  await signUp(
    secondTi,
    ti.keys.slice(2),
    await network.accredit(ti.did, 'TI', second, 'second TAO'),
  );
  assert.deepEqual(await setup.ensure(secondTi), { state: 'configured' });
  const newPair = (await directory.ofOrganization(secondTi))!;
  assert.notEqual(newPair.governance, oldPair.governance);

  // Each organization keeps its own pair; the TI as such is the second TAO's now.
  assert.deepEqual(await directory.ofOrganization(firstTi), oldPair);
  assert.deepEqual(await directory.ofIssuer(ti.did), newPair);
  assert.deepEqual(await directory.byContract(oldPair.registry), oldPair);
  const known = (await directory.all()).map((pair) => pair.governance);
  assert.ok(known.includes(oldPair.governance), 'the pair that winds down is still watched');
  assert.ok(known.includes(newPair.governance));
  const fresh = await licence(secondTi, newPair);

  // The adapters the runtime composes, with the organizations' keys in place of KMS.
  const signers = new Map<string, ReturnType<typeof auditedLedgerSigner>>();
  const signerOf = (organizationId: string, role: 'A' | 'B', pair: TaoContracts) => {
    const key = tiKeys.get(organizationId)![role === 'A' ? 0 : 1];
    let signer = signers.get(key.address);
    if (!signer)
      signers.set(
        key.address,
        (signer = auditedLedgerSigner(database, key, {
          keyId: 'kms-' + key.address,
          purpose: role === 'A' ? 'governance_role_a' : 'governance_role_b',
          chainId,
          deployment: { governance: pair.governance, registry: pair.registry },
        })),
      );
    return signer;
  };
  const adaptersOf = (organizationId: string, pair: TaoContracts) => ({
    actions: governanceActions({
      chainId,
      address: pair.governance,
      registry: pair.registry,
      provider,
      fromBlock: pair.block,
      signersFor: async () => ({
        proposer: signerOf(organizationId, 'A', pair),
        approver: signerOf(organizationId, 'B', pair),
      }),
    }),
    console: consoleLedger({
      chainId,
      address: pair.governance,
      registry: pair.registry,
      provider,
      signersFor: async (_did, role) => signerOf(organizationId, role, pair),
    }),
  });
  const before = adaptersOf(firstTi, oldPair);
  const after = adaptersOf(secondTi, newPair);
  const routed: string[] = [];
  const of = (organizationId?: string) => {
    routed.push(organizationId!);
    return organizationId === firstTi ? before : after;
  };
  const actions: GovernanceActions = {
    chainId,
    contractFor: async (_did, organizationId) =>
      (await directory.ofOrganization(organizationId!))!.governance,
    advance: (record) => of(record.organizationId).actions.advance(record),
    withdraw: (record, hash) => of(record.organizationId).actions.withdraw(record, hash),
  };
  const deliver = postgresGovernanceDelivery(database, actions, protection);

  // The revocation's cases go to the contract that recorded the licence, with the keys it knows,
  // and through its quorum and timelock.
  const opened = (
    await database.query('SELECT * FROM licence_status_proposals WHERE licence_id=$1', [old.id])
  ).rows[0];
  assert.equal(opened.action, 'revoke');
  assert.equal(opened.decision, null);
  await deliver(opened.id);
  const proposed = (
    await database.query('SELECT * FROM licence_status_proposals WHERE id=$1', [opened.id])
  ).rows[0];
  assert.equal(proposed.onchain_contract.toLowerCase(), oldPair.governance.toLowerCase());
  assert.ok(proposed.onchain_proposal_id, 'proposed on chain before anyone approved it');
  assert.deepEqual([...new Set(routed)], [firstTi]);
  const proposals = postgresStatusProposals(database, { protection });
  await proposals.decide(accounts.approver, opened.id, 'approved');
  await deliver(opened.id);
  assert.equal(await standingOf(oldPair, old.statusKey), active, 'it waits out the timelock');
  await network.increaseTime(86_401);
  await database.query(
    'UPDATE licence_status_proposals SET delivery_attempted_at=NULL WHERE id=$1',
    [opened.id],
  );
  await deliver(opened.id);
  assert.notEqual(await standingOf(oldPair, old.statusKey), active);
  assert.ok(
    (
      await database.query('SELECT applied_at FROM licence_status_proposals WHERE id=$1', [
        opened.id,
      ])
    ).rows[0].applied_at,
  );
  assert.equal(await standingOf(newPair, fresh.statusKey), active, "the new TAO's stays valid");

  // The uncollected one has nothing to revoke there, and its TI records nothing any more: the
  // same two people decide, here alone.
  const local = (
    await database.query('SELECT * FROM licence_status_proposals WHERE licence_id=$1', [
      uncollected,
    ])
  ).rows[0];
  assert.equal(local.requires_governance, false);
  assert.equal((await proposals.decide(accounts.approver, local.id, 'approved')).state, 'revoked');

  // The console lists the TI on both contracts while the old one holds a licence not revoked.
  const consoles = new Map<string, ConsoleLedger>([
    [oldPair.governance.toLowerCase(), before.console],
    [newPair.governance.toLowerCase(), after.console],
  ]);
  const governance = postgresConsoleGovernance(database, {
    ledgers: {
      forIssuer: async (did) =>
        consoles.get((await directory.ofIssuer(did))!.governance.toLowerCase())!,
      forOrganization: async (id) => {
        const ledger = consoles.get(
          (await directory.ofOrganization(id))?.governance.toLowerCase() ?? '',
        );
        if (!ledger) throw new Error('Another test file runs this one.');
        return ledger;
      },
      forContract: async (address) => consoles.get(address.toLowerCase()),
      all: async () => [...consoles.values()],
    },
  });
  const listed = (await governance.roles(accounts.approver)).tis.filter(
    (entry) => entry.did === ti.did,
  );
  assert.deepEqual(
    listed.map((entry) => [entry.contract, entry.withdrawn]),
    [
      [newPair.governance, false],
      [oldPair.governance, true],
    ],
  );

  // The watcher tells the TI, its TAO and the supervisory authority, once.
  const watcher = governanceWatch(database, {
    chainId,
    provider,
    contracts: async () => [
      { governance: oldPair.governance, block: oldPair.block },
      { governance: newPair.governance, block: newPair.block },
    ],
    ledgerFor: async (address) => consoles.get(address.toLowerCase())!,
    supervisorDid: network.supervisorDid,
    blocksPerRun: 1_000_000,
    standingSeconds: 0,
  });
  await watcher.watch();
  await watcher.watch();
  const { rows: alerts } = await database.query(
    "SELECT * FROM governance_alerts WHERE kind='accreditation_lost' AND detail->>'ti_did'=$1",
    [ti.did],
  );
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].detail.cause, 'tao');
  assert.equal(alerts[0].detail.contract, oldPair.governance);
  assert.deepEqual(alerts[0].audience.sort(), ['supervisor', 'tao', 'ti']);

  // Without accreditation there is no reinstatement: the registry list does not offer it.
  const certificates = postgresCertificateList(database, protection);
  const row = (await certificates(accounts.approver, new URLSearchParams())).results.find(
    (item: { credential_id: string }) => item.credential_id === kept.credential,
  ) as { allowed_actions: string[] } | undefined;
  assert.ok(row);
  assert.ok(!row.allowed_actions.includes('reinstate'));
  assert.ok(row.allowed_actions.includes('revoke'));

  // Accredited again, the first TAO is another organization here and goes on with its pair.
  const again = await invitations.select(accounts.root, {
    name: 'first again ' + prefix,
    did: first.did,
  });
  const restored = await deployment.ensure(again.organization_id);
  assert.equal(restored.governance, oldPair.governance);
  assert.equal(restored.registry, oldPair.registry);
  assert.equal(restored.taoId, again.organization_id);
  assert.equal(
    (await directory.all()).filter((pair) => pair.governance === oldPair.governance).length,
    1,
  );
  assert.equal((await directory.byContract(oldPair.governance))?.taoId, again.organization_id);
});

test('each accreditation of a subject by the same party has an attribute of its own', () => {
  const ids = [1, 2, 3].map(
    (generation) => attributeFor('did:ebsi:zA', 'did:ebsi:zB', 'TI', generation).attributeId,
  );
  assert.equal(new Set(ids).size, 3);
  assert.equal(ids[0], attributeFor('did:ebsi:zA', 'did:ebsi:zB', 'TI').attributeId);
});

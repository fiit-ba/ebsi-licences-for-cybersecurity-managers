/**
 * Set up a local demonstration installation on EBSI's pilot (infra/docker-compose.pilot.yml) from
 * what the organizations already did there with their own wallets: their DIDs, their
 * accreditations in the Trusted Issuers Registry, the TAO's licence registry and governance
 * contract (with the TI set up on it), and the keys their DID documents list.
 *
 * It makes the same accounts as the development seed (supervisor for the RootTAO, tao for the
 * TAO, alice and bob for the TI's roles A and B), imports the organizations' keys into the
 * local KMS and puts each through the key ceremony (attach, then activate against the DID
 * document), confirms the TI as an issuer against the TIR, and stores the
 * VerifiableAuthorisationToInvoke each organization presents for its contracts. It writes
 * nothing to EBSI. Running it again changes nothing that is in place.
 *
 *   docker compose -f docker-compose.pilot.yml run --rm --no-deps \
 *     -v ~/.plr-pilot:/run/pilot:ro backend node scripts/seed-pilot.ts
 *
 * `/run/pilot/keys.json` holds the private keys (see scripts/pilot.ts); `/run/pilot/invoke/*.jwt`
 * the authorisations the TAO issued (`node scripts/pilot.ts invoke`).
 */
import { createPrivateKey } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { Contract, getAddress, JsonRpcProvider } from 'ethers';
import pg from 'pg';
import { postgresInvitations } from '../server/accreditation/invitations.ts';
import { configuredOrganizations } from '../server/accreditation/runtime.ts';
import { didRegistry } from '../server/ebsi/did-registry.ts';
import { bootstrapRootAdministrator } from '../server/identity/administration/bootstrap.ts';
import { postgresOperatorManagement } from '../server/identity/administration/management.ts';
import { ebsiIssuerTrust } from '../server/issuance/ebsi-trust.ts';
import { bootstrapFieldKeys } from '../server/keys/field-bootstrap.ts';
import { importSigningKey } from '../server/keys/kms-import.ts';
import { ceremonyKmsClient, kmsKeyCeremony } from '../server/keys/kms-provider.ts';
import { postgresKeyManagement } from '../server/keys/management.ts';
import { tiIdOf } from '../server/lifecycle/ti-governance.ts';
import { configuredSchemaIds, registrySchemas } from '../server/schemas/registry-schemas.ts';
import { trustedSchemaRegistry } from '../server/schemas/tsr.ts';
import { GOVERNANCE_ABI } from '../shared/governance-contract.ts';
import type { KeyPurpose } from '../shared/signing-keys.ts';

const env = process.env;
if (env.PLR_EBSI_MOCK_URL || env.PLR_EBSI_API !== 'core-v1' || !env.PLR_EBSI_URL)
  throw new Error(
    'The pilot seed runs only against a real EBSI Core API v1 node (docker-compose.pilot.yml).',
  );
const directory = env.PLR_PILOT_DIR ?? '/run/pilot';
const keysFile = `${directory}/keys.json`;
if (!existsSync(keysFile)) throw new Error(`Mount the pilot keys at ${keysFile}.`);

/** One organization's entry in the keys file: its DID and its private keys as 0x-hex. */
interface OrganizationKeys {
  did: string;
  es256k: string;
  es256?: string;
  roleB_es256k?: string;
}
const keys = JSON.parse(readFileSync(keysFile, 'utf8')) as Record<string, OrganizationKeys>;
for (const name of ['rtao', 'tao', 'ti'])
  if (!keys[name]?.did || !keys[name].es256k) throw new Error(`${keysFile} names no ${name}.`);
const attribute = (name: 'TAO' | 'TI') => {
  const value = env[`PLR_PILOT_${name}_ATTRIBUTE`] ?? '';
  if (!/^0x[0-9a-f]{64}$/.test(value)) throw new Error(`Set PLR_PILOT_${name}_ATTRIBUTE (0x-hex).`);
  return value;
};

/**
 * A private key from the file, as Node holds it.
 * @param hex - 0x-hex scalar.
 * @param curve - Its curve.
 * @returns The key object; it never leaves this process except wrapped for KMS.
 */
function privateKey(hex: string, curve: 'secp256k1' | 'P-256') {
  const d = Buffer.from(hex.replace(/^0x/, ''), 'hex');
  if (d.length !== 32) throw new Error('A private key is 32 bytes of hex.');
  const oid = curve === 'P-256' ? '06082a8648ce3d030107' : '06052b8104000a';
  return createPrivateKey({
    key: Buffer.concat([
      Buffer.from(curve === 'P-256' ? '30310201010420' : '302e0201010420', 'hex'),
      d,
      Buffer.from(`a0${(oid.length / 2).toString(16).padStart(2, '0')}${oid}`, 'hex'),
    ]),
    format: 'der',
    type: 'sec1',
  });
}

const database = new pg.Pool({ connectionTimeoutMillis: 3000 });
const kms = ceremonyKmsClient(env);
const registry = trustedSchemaRegistry(env.PLR_TSR_URL!);
const integrations = configuredOrganizations(database, registry);
// The organizations bring their own keys: registering one creates none.
const invitations = postgresInvitations(database, {
  ...integrations.invitationOptions,
  onboard: undefined,
});
const management = postgresOperatorManagement(database);
const password = env.PLR_DEV_PASSWORD ?? 'Atest-2026!Demo';
// Generic placeholders: the demonstration names no real authority.
const rootName = 'RTAO Entity';
const taoName = 'TAO Entity';

/**
 * Give an installation seeded before the demonstration's organizations were generic their
 * generic names: the RootTAO's and the TAO's organizations, and the TAO's account.
 * @returns Completion.
 */
async function genericNames() {
  await database.query(
    "UPDATE operator_accounts SET username='tao' WHERE username='mirri' AND NOT EXISTS (SELECT 1 FROM operator_accounts WHERE username='tao')",
  );
  await database.query(
    "UPDATE accredited_organizations SET name=$2 WHERE kind='rtao' AND name=$1",
    ['Národný bezpečnostný úrad', rootName],
  );
  await database.query("UPDATE accredited_organizations SET name=$2 WHERE kind='tao' AND name=$1", [
    'Ministerstvo investícií, regionálneho rozvoja a informatizácie SR',
    taoName,
  ]);
}

const tiName =
  'Slovenská technická univerzita v Bratislave, Fakulta informatiky a informačných technológií';

const roots = (env.PLR_TRUSTED_ROOT_DIDS ?? '')
  .split(',')
  .map((did) => did.trim())
  .filter(Boolean);
const store = postgresKeyManagement(database, {
  kms: kmsKeyCeremony(kms),
  dids: didRegistry({ identifiersUrl: env.PLR_DIDR_URL!, contractAddress: env.PLR_DIDR_CONTRACT }),
  ensureAccredited: ebsiIssuerTrust({
    tirUrl: env.PLR_TIR_URL!,
    didRegistryUrl: env.PLR_DIDR_URL!,
    didRegistryContract: env.PLR_DIDR_CONTRACT,
    trustedRoots: roots,
  }).ensureAccredited,
  schemaAddress: registry.address,
});

/**
 * An account's id by its exact username.
 * @param username - The username.
 * @returns Its id, or undefined.
 */
async function account(username: string): Promise<number | undefined> {
  return (await database.query('SELECT id FROM operator_accounts WHERE username=$1', [username]))
    .rows[0]?.id;
}

/**
 * Add role groups to an account, keeping everything else about it (as the development seed).
 * @param actor - The RootTAO administrator.
 * @param id - The account.
 * @param names - Role groups.
 * @returns Completion.
 */
async function roles(actor: number, id: number, names: string[]) {
  const current = await management.staff.read(actor, id);
  const groupIds = [...current.group_ids];
  for (const name of names) {
    let group = (await database.query('SELECT id FROM operator_groups WHERE name=$1', [name]))
      .rows[0];
    group ??= await management.groups.save(actor, { name, permission_ids: [] });
    if (!groupIds.includes(group.id)) groupIds.push(group.id);
  }
  if (groupIds.length === current.group_ids.length) return;
  const {
    username,
    email,
    first_name,
    last_name,
    active,
    is_staff,
    is_superuser,
    permission_ids,
    version,
  } = current;
  await management.staff.save(actor, {
    account_id: id,
    version,
    username,
    email,
    first_name,
    last_name,
    active,
    is_staff,
    is_superuser,
    group_ids: groupIds,
    permission_ids,
  });
}

/**
 * Appoint the TAO or the TI by its DID and register its account, once.
 * @param actor - The parent's account.
 * @param parent - The parent organization.
 * @param username - The new account.
 * @param name - The organization's name.
 * @param kind - TAO or TI.
 * @param did - Its DID.
 * @param schemas - Credential types it may issue or hand on.
 * @param until - For a TI, the end of its accreditation (YYYY-MM-DD).
 * @returns Its organization and account ids.
 */
async function organization(
  actor: number,
  parent: string,
  username: string,
  name: string,
  kind: 'tao' | 'ti',
  did: string,
  schemas: string[],
  until?: string,
) {
  const prior = (
    await database.query(
      'SELECT o.id,o.account_id,o.did,o.kind FROM accredited_organizations o WHERE o.parent_id=$1 AND o.name=$2 AND o.revoked_at IS NULL',
      [parent, name],
    )
  ).rows[0];
  if (prior && (prior.kind !== kind || prior.did !== did))
    throw new Error(`${name} exists with another DID; resolve it explicitly.`);
  if (!prior?.account_id) {
    if (await account(username)) throw new Error(`The username ${username} is taken.`);
    const invitation = prior
      ? await invitations.renew(actor, { organization_id: prior.id })
      : await invitations.select(actor, {
          name,
          did,
          schemas,
          ...(until ? { accredited_until: until } : {}),
        });
    await invitations.register({ invitation: invitation.invitation, username, password, kind });
  }
  const row = (
    await database.query(
      'SELECT o.id,o.account_id FROM accredited_organizations o JOIN operator_accounts a ON a.id=o.account_id WHERE a.username=$1 AND o.parent_id=$2',
      [username, parent],
    )
  ).rows[0];
  if (!row) throw new Error(`${name} is not registered under its parent.`);
  return { id: row.id as string, account: row.account_id as number };
}

/**
 * Bring one key into KMS and through the ceremony: attach it to the purpose, then activate it,
 * which checks the DID document lists it in the purpose's relationship.
 * @param actor - The RootTAO administrator.
 * @param organizationId - The key's organization.
 * @param label - Its name in KMS.
 * @param purpose - What it signs.
 * @param hex - The private key.
 * @param curve - Its curve.
 * @returns Completion.
 */
async function key(
  actor: number,
  organizationId: string,
  label: string,
  purpose: KeyPurpose,
  hex: string,
  curve: 'secp256k1' | 'P-256',
) {
  const keyId = await importSigningKey(kms, privateKey(hex, curve), label);
  const prepared = await store.attach(actor, organizationId, purpose, keyId);
  if (prepared.state === 'active') return;
  const active = (await store.list(actor, organizationId)).find(
    (other) => other.purpose === purpose && other.state === 'active',
  );
  await store.activate(actor, organizationId, prepared.key_id, active?.key_id ?? null);
  console.error(`${label}: ${prepared.key_id} active`);
}

/**
 * Read an organization's accreditation as the TIR stores it.
 * @param did - Its DID.
 * @param id - Its attribute (0x-hex).
 * @returns The credential JWT and its end.
 */
async function accreditation(did: string, id: string) {
  const response = await fetch(`${env.PLR_TIR_URL}/issuers/${did}/attributes/${id.slice(2)}`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`The TIR holds no attribute ${id} of ${did}.`);
  let body = String((await response.json()).attribute?.body ?? '');
  if (body.startsWith('0x')) body = Buffer.from(body.slice(2), 'hex').toString('utf8');
  const exp = JSON.parse(Buffer.from(body.split('.')[1], 'base64url').toString()).exp as number;
  return { credential: body, until: new Date(exp * 1000) };
}

const lock = await database.connect();
try {
  await lock.query('SELECT pg_advisory_lock(780264161)');
  await bootstrapFieldKeys(database, kms, {
    development: true,
    kmsKeyId: env.PLR_FIELD_KMS_KEY_ID || undefined,
  });

  // The RootTAO, its administrator and its DID.
  await genericNames();
  let supervisor = await account('supervisor');
  if (!supervisor) {
    if ((await database.query('SELECT 1 FROM operator_accounts LIMIT 1')).rowCount)
      throw new Error(
        'This database has accounts already; the pilot seed adopts no other installation.',
      );
    supervisor = (
      await bootstrapRootAdministrator(database, {
        username: 'supervisor',
        email: 'supervisor@example.test',
        password,
        organization_name: rootName,
      })
    ).account_id as number;
  }
  const root = (
    await database.query(
      "SELECT id FROM accredited_organizations WHERE kind='rtao' AND account_id=$1 AND revoked_at IS NULL",
      [supervisor],
    )
  ).rows[0];
  await roles(supervisor, supervisor, ['plr_rtao', 'plr_auditor']);
  await store.identity(supervisor, root.id, keys.rtao.did);

  // The licence schema, from the TSR, as the backend reads it at startup.
  const schemas = registrySchemas(database, registry, {
    ids: configuredSchemaIds(env.PLR_TSR_SCHEMAS),
  });
  await schemas.synchronize();
  const types = (
    await database.query('SELECT credential_type FROM licence_schemas WHERE retired_at IS NULL')
  ).rows.map((row) => row.credential_type as string);
  if (!types.length) throw new Error('PLR_TSR_SCHEMAS names no licence schema.');

  // The RootTAO's keys: its credential key signs the registry's authorisation requests.
  await key(
    supervisor,
    root.id,
    'rtao credential_signing',
    'credential_signing',
    keys.rtao.es256!,
    'P-256',
  );
  await key(
    supervisor,
    root.id,
    'rtao ledger_transactions',
    'ledger_transactions',
    keys.rtao.es256k,
    'secp256k1',
  );

  // The TAO: its key, listed in its DID, acts as the TAO on its governance contract.
  const tao = await organization(supervisor, root.id, 'tao', taoName, 'tao', keys.tao.did, types);
  await key(
    supervisor,
    tao.id,
    'tao ledger_transactions',
    'ledger_transactions',
    keys.tao.es256k,
    'secp256k1',
  );
  const taoAccreditation = await accreditation(keys.tao.did, attribute('TAO'));
  await database.query(
    `UPDATE accredited_organizations SET tir_attribute_id=$2, accreditation_credential=$3,
       accreditation_issued_at=COALESCE(accreditation_issued_at, now()), accredited_until=$4 WHERE id=$1`,
    [tao.id, attribute('TAO'), taoAccreditation.credential, taoAccreditation.until],
  );

  // The TI: its credential key signs licences, and its A and B keys sign on the governance contract.
  const tiAccreditation = await accreditation(keys.ti.did, attribute('TI'));
  const ti = await organization(
    tao.account,
    tao.id,
    'alice',
    tiName,
    'ti',
    keys.ti.did,
    types,
    tiAccreditation.until.toISOString().slice(0, 10),
  );
  await key(
    supervisor,
    ti.id,
    'ti credential_signing',
    'credential_signing',
    keys.ti.es256!,
    'P-256',
  );
  await key(
    supervisor,
    ti.id,
    'ti governance_role_a',
    'governance_role_a',
    keys.ti.es256k,
    'secp256k1',
  );
  await key(
    supervisor,
    ti.id,
    'ti governance_role_b',
    'governance_role_b',
    keys.ti.roleB_es256k!,
    'secp256k1',
  );
  await store.confirmIssuer(supervisor, ti.id, attribute('TI'));
  await database.query(
    `UPDATE accredited_organizations SET accreditation_credential=$2,
       accreditation_issued_at=COALESCE(accreditation_issued_at, now()) WHERE id=$1`,
    [ti.id, tiAccreditation.credential],
  );

  // The TI is set up on the TAO's governance contract already (addTi): the chain decides.
  const governance = new Contract(
    getAddress(env.PLR_GOVERNANCE_CONTRACT!),
    GOVERNANCE_ABI,
    new JsonRpcProvider(env.PLR_LEDGER_RPC_URL, Number(env.PLR_LEDGER_CHAIN_ID), {
      staticNetwork: true,
    }),
  );
  const known = await governance.getTi(tiIdOf(keys.ti.did)).then(
    () => true,
    () => false,
  );
  if (known)
    await database.query(
      'UPDATE accredited_organizations SET governance_configured_at=COALESCE(governance_configured_at, now()) WHERE id=$1',
      [ti.id],
    );
  else
    console.error(
      'The TI is not set up on the governance contract yet (node scripts/pilot.ts add-ti).',
    );

  // The authorisations the TAO issued, each for the contracts it names.
  const invoke = `${directory}/invoke`;
  let stored = 0;
  for (const file of existsSync(invoke)
    ? readdirSync(invoke).filter((name) => name.endsWith('.jwt'))
    : []) {
    const credential = readFileSync(`${invoke}/${file}`, 'utf8').trim();
    const payload = JSON.parse(Buffer.from(credential.split('.')[1], 'base64url').toString());
    const holder = (
      await database.query(
        'SELECT id FROM accredited_organizations WHERE did=$1 AND revoked_at IS NULL',
        [payload.sub],
      )
    ).rows[0];
    if (!holder) continue; // A cosigner outside the installation signs with its own key.
    const named = payload.vc?.credentialSubject?.contractAddress;
    for (const contract of Array.isArray(named) ? named : [named]) {
      if (typeof contract !== 'string') continue;
      await database.query(
        `INSERT INTO organization_invoke_credentials (organization_id, contract, credential, valid_until)
         VALUES ($1, $2, $3, to_timestamp($4))
         ON CONFLICT (organization_id, contract) DO UPDATE
           SET credential=EXCLUDED.credential, valid_until=EXCLUDED.valid_until, stored_at=now()`,
        [holder.id, contract.toLowerCase(), credential, payload.exp],
      );
      stored++;
    }
  }

  // The TI's operators: alice holds role A, bob role B.
  await roles(supervisor, ti.account, [
    'plr_issuer',
    'plr_status_manager',
    'plr_verifier',
    'plr_governance_a',
  ]);
  let bob = await account('bob');
  bob ??= (
    await management.staff.save(supervisor, {
      username: 'bob',
      email: 'bob@example.test',
      password,
      active: true,
      group_ids: [],
      permission_ids: [],
    })
  ).id;
  await roles(supervisor, bob!, ['plr_status_manager', 'plr_verifier', 'plr_governance_b']);

  console.log(
    JSON.stringify({
      accounts: ['supervisor', 'tao', 'alice', 'bob'],
      organizations: { rtao: keys.rtao.did, tao: keys.tao.did, ti: keys.ti.did },
      schemas: types,
      ti_on_governance: known,
      invoke_credentials: stored,
      origin: env.BACK_OFFICE_PUBLIC_ORIGIN,
    }),
  );
} finally {
  await lock.query('SELECT pg_advisory_unlock(780264161)');
  lock.release();
  integrations.close();
  kms.destroy();
  await database.end();
}

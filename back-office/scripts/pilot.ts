/**
 * What an installation on EBSI's pilot needs done with its organizations' own keys, outside the
 * back-office: on EBSI each organization does these with its own wallet.
 *
 *   node scripts/pilot.ts invoke --holder ti --contracts governance,registry [--validity-days 30]
 *   node scripts/pilot.ts token --holder ti --contract governance
 *   node scripts/pilot.ts list-key --key ti.roleB [--send]
 *   node scripts/pilot.ts add-ti [--send]
 *
 * - `invoke`: the TAO, which deployed its pair through EBSI's Proxy Factory and is recorded as
 *   its deployer in the Contracts Registry, issues a VerifiableAuthorisationToInvoke for the
 *   contracts to a holder (`tao`, `ti` or `cosigner`), saved under the keys file's directory in
 *   `invoke/`. Signed here; nothing is sent.
 * - `token`: asks the Authorisation API for a `ledger:invoke:<contract>` token with it, to see
 *   that EBSI accepts the authorisation. Nothing is written; the token is not printed.
 * - `list-key`: lists one of the organization's keys in its DID document as a capabilityInvocation
 *   and authentication key, signed with the DID's first capabilityInvocation key.
 * - `add-ti`: sets the TI up on the TAO's governance contract with its A and B keys, the
 *   cosigner as role C and the pilot's rules, as the back-office's own setup does.
 *
 * A write is simulated and shown, and sent only with `--send`.
 *
 * The keys come from `PLR_PILOT_KEYS` (default `~/.plr-pilot/keys.json`), an owner-only file
 * outside the repository: `{rtao|tao|ti|cosigner: {did, es256k, es256?, roleB_es256k?}}` with
 * private keys as 0x-hex. Never print them, and never commit the file.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { Contract, getAddress, Wallet, type Signer } from 'ethers';
import { calculateJwkThumbprint } from 'jose';
import { ebsiApi } from '../server/ebsi/api.ts';
import { ebsiAuthorisation } from '../server/ebsi/authorisation.ts';
import { invokeAuthorisation } from '../server/ebsi/credentials.ts';
import type { PublicEcKey } from '../server/ebsi/did-registry.ts';
import { EbsiLedgerProvider } from '../server/ebsi/ledger.ts';
import { ebsiPublisher, type EbsiActor } from '../server/ebsi/publisher.ts';
import type { JwsSigner } from '../server/keys/kms-jws.ts';
import { pilotRules, tiIdOf } from '../server/lifecycle/ti-governance.ts';
import { GOVERNANCE_ABI, ROLES } from '../shared/governance-contract.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    holder: { type: 'string' },
    contract: { type: 'string' },
    contracts: { type: 'string' },
    key: { type: 'string' },
    'validity-days': { type: 'string' },
    send: { type: 'boolean', default: false },
  },
});

// The pilot's Core API v1 node and the pair, unless the environment names others.
const env = process.env;
const origin = env.PLR_EBSI_URL ?? 'https://api-pilot.ebsi.dmrid.gov.cy';
const chainId = Number(env.PLR_LEDGER_CHAIN_ID ?? 6179);
const contracts: Record<string, string> = {
  governance: getAddress(
    env.PLR_GOVERNANCE_CONTRACT ?? '0x0a2ab54C5e67F149d3cd23701a7d90a1B05F357C',
  ),
  registry: getAddress(
    env.PLR_CERTIFICATE_REGISTRY ?? '0xF7B4F0d80658B01C9398fb05c6155fCE1abdF307',
  ),
};
// EBSI's Verifiable Attestation, which an authorisation follows, named as EBSI names it.
const attestationSchema =
  env.PLR_PILOT_ATTESTATION_SCHEMA ??
  'ebsi:pilot:schemas-registry:/schemas/zH74MKkYTbQ6ZfTxufi6A3Aw8giS4piGm8dpgxFmkJjmu';
const api = ebsiApi(origin, 'core-v1');

/** One organization's entry in the keys file: its DID and its private keys as 0x-hex. */
interface OrganizationKeys {
  did: string;
  es256k: string;
  es256?: string;
  roleB_es256k?: string;
}
const keysFile = env.PLR_PILOT_KEYS ?? join(homedir(), '.plr-pilot', 'keys.json');
if ((statSync(keysFile).mode & 0o077) !== 0)
  throw new Error(`${keysFile} must be readable by its owner only (chmod 600).`);
const keys = JSON.parse(readFileSync(keysFile, 'utf8')) as Record<string, OrganizationKeys>;

/**
 * One organization's keys from the file.
 * @param name - rtao, tao, ti or cosigner.
 * @returns Its DID and private keys.
 * @throws Error for an organization the file does not name.
 */
function organization(name: string) {
  const found = keys[name];
  if (!found?.did || !found.es256k)
    throw new Error(`${keysFile} names no ${name} with an es256k key.`);
  return found;
}

/**
 * A JWS signer for one private key, named by its DID URL (the key's JWK thumbprint).
 * @param did - The DID that lists the key.
 * @param hex - The 0x-hex private key.
 * @param curve - secp256k1 (ES256K) or P-256 (ES256).
 * @returns The signer.
 */
async function signer(did: string, hex: string, curve: 'secp256k1' | 'P-256'): Promise<JwsSigner> {
  const d = Buffer.from(hex.replace(/^0x/, ''), 'hex');
  if (d.length !== 32) throw new Error('A private key is 32 bytes of hex.');
  const oid = curve === 'P-256' ? '06082a8648ce3d030107' : '06052b8104000a';
  const der = Buffer.concat([
    Buffer.from(curve === 'P-256' ? '30310201010420' : '302e0201010420', 'hex'),
    d,
    Buffer.from(`a0${(oid.length / 2).toString(16).padStart(2, '0')}${oid}`, 'hex'),
  ]);
  const key = createPrivateKey({ key: der, format: 'der', type: 'sec1' });
  const { kty, crv, x, y } = key.export({ format: 'jwk' }) as PublicEcKey;
  const publicJwk = { kty, crv, x, y } as PublicEcKey;
  return {
    alg: curve === 'P-256' ? 'ES256' : 'ES256K',
    kid: `${did}#${await calculateJwkThumbprint(publicJwk, 'sha256')}`,
    publicJwk,
    /**
     * Sign JWS input with the private key.
     * @param input - The JWS signing input.
     * @returns The raw r‖s signature.
     */
    async sign(input: Uint8Array) {
      return sign('sha256', input, { key, dsaEncoding: 'ieee-p1363' });
    },
  };
}

/** Where an organization's authorisation for some contracts is kept. */
const invokeFile = (holder: string, names: string[]) =>
  join(dirname(keysFile), 'invoke', `${holder}-${[...names].sort().join('+')}.jwt`);

/**
 * The saved authorisation that lets a holder call a contract.
 * @param holder - tao, ti or cosigner.
 * @param contract - governance or registry.
 * @returns The credential JWT.
 * @throws Error when none is saved.
 */
function savedAuthorisation(holder: string, contract: string) {
  for (const names of [[contract], ['governance', 'registry']]) {
    const file = invokeFile(holder, names);
    if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  }
  throw new Error(`No authorisation saved for ${holder} on ${contract}; run invoke first.`);
}

const auth = ebsiAuthorisation({ baseUrl: origin, version: 'core-v1' });

/**
 * A ledger provider whose transactions carry the sender's `ledger:invoke` token for their contract.
 * @param holder - The sending organization.
 * @param jws - The key that signs its presentations.
 * @returns The provider.
 */
function ledger(holder?: string, jws?: JwsSigner) {
  return new EbsiLedgerProvider(
    api.ledger,
    chainId,
    holder && jws
      ? async (raw, fresh) => {
          const { Transaction } = await import('ethers');
          const to = Transaction.from(raw).to;
          const name = Object.entries(contracts).find(([, address]) => address === to)?.[0];
          if (!name || !to) return undefined;
          const { did } = organization(holder);
          if (fresh) auth.forget(did, 'ledger:invoke', to);
          return auth.token({
            scope: 'ledger:invoke',
            contract: to,
            holder: did,
            signer: jws,
            credential: savedAuthorisation(holder, name),
          });
        }
      : undefined,
  );
}

/** What a JWT says, without its signature. */
const claims = (jwt: string) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());

/**
 * Show a simulated call and send it only with --send.
 * @param label - What it does.
 * @param from - The sender.
 * @param send - Sends it and returns its hash.
 * @param simulate - Simulates it.
 * @returns Completion.
 */
async function write(
  label: string,
  from: Signer,
  simulate: () => Promise<unknown>,
  send: () => Promise<string>,
) {
  console.log(`${label}\n  from ${await from.getAddress()}`);
  await simulate();
  console.log('  simulation: succeeds');
  if (!values.send) {
    console.log('  not sent (add --send to send it)');
    return;
  }
  console.log(`  sent: ${await send()}`);
}

const action = positionals[0];
if (action === 'invoke') {
  const holder = values.holder ?? 'tao';
  const names = (values.contracts ?? values.contract ?? 'governance')
    .split(',')
    .map((s) => s.trim());
  for (const name of names) if (!contracts[name]) throw new Error(`Unknown contract ${name}.`);
  const days = Number(values['validity-days'] ?? 30);
  if (!(days > 0 && days <= 366)) throw new Error('--validity-days is 1 to 366.');
  const tao = organization('tao');
  const taoAttribute = env.PLR_PILOT_TAO_ATTRIBUTE;
  const credential = await invokeAuthorisation({
    signer: await signer(tao.did, tao.es256k, 'secp256k1'),
    issuer: tao.did,
    subject: organization(holder).did,
    contracts: names.map((name) => contracts[name]),
    ...(taoAttribute
      ? { termsOfUse: `ebsi:pilot:issuers-registry:/issuers/${tao.did}/attributes/${taoAttribute}` }
      : {}),
    schema: attestationSchema,
    validUntil: new Date(Date.now() + days * 86400_000),
  });
  const file = invokeFile(holder, names);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, credential + '\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  const vc = claims(credential).vc;
  console.log(
    JSON.stringify(
      { saved: file, issuer: vc.issuer, subject: vc.credentialSubject, until: vc.expirationDate },
      null,
      2,
    ),
  );
} else if (action === 'token') {
  const holder = values.holder ?? 'tao';
  const name = values.contract ?? 'governance';
  if (!contracts[name]) throw new Error(`Unknown contract ${name}.`);
  const org = organization(holder);
  const token = await auth.token({
    scope: 'ledger:invoke',
    contract: contracts[name],
    holder: org.did,
    signer: await signer(org.did, org.es256k, 'secp256k1'),
    credential: savedAuthorisation(holder, name),
  });
  const { iss, sub, scope, exp, authorization_details } = claims(token);
  console.log(
    JSON.stringify(
      {
        accepted: true,
        iss,
        sub,
        scope,
        until: new Date(exp * 1000).toISOString(),
        authorization_details,
      },
      null,
      2,
    ),
  );
} else if (action === 'list-key') {
  // `ti.roleB`: the organization, then the key in its entry (roleB_es256k).
  const [name, which] = (values.key ?? 'ti.roleB').split('.');
  const org = organization(name);
  const hex = (org as unknown as Record<string, string | undefined>)[`${which}_es256k`];
  if (!hex) throw new Error(`${keysFile} names no ${which}_es256k for ${name}.`);
  const listed = await signer(org.did, hex, 'secp256k1');
  const own = await signer(org.did, org.es256k, 'secp256k1');
  const provider = ledger();
  const actor: EbsiActor = {
    did: org.did,
    ledger: { signer: new Wallet(org.es256k, provider), jws: own },
    ...(org.es256 ? { authentication: await signer(org.did, org.es256, 'P-256') } : {}),
  };
  // The publisher serializes a key's sends with a database lock; one process here needs none.
  const unlocked = { query: async () => ({}), release: () => undefined };
  const publisher = ebsiPublisher({
    database: { connect: async () => unlocked } as never,
    api,
    baseUrl: origin,
    provider,
    auth,
    chainId,
  });
  const document = (await publisher.document(org.did)) ?? {};
  const id = listed.kid;
  const missing = ['capabilityInvocation', 'authentication'].filter(
    (relationship) => !(document[relationship] ?? []).includes(id),
  );
  console.log(
    `List ${id}\n  address ${new Wallet(hex).address}\n  in ${org.did} as ${missing.join(' and ') || '(already listed)'}\n  signed by ${own.kid}`,
  );
  if (!missing.length) process.exit(0);
  if (!values.send) {
    console.log('  not sent (add --send to send it)');
    process.exit(0);
  }
  const writes = await publisher.publishKeys(actor, [
    {
      publicJwk: listed.publicJwk,
      relationships: ['capabilityInvocation', 'authentication'],
      activatedAt: new Date(Date.now() - 60_000),
      retiredAt: null,
    },
  ]);
  console.log(`  registry writes: ${writes}`);
} else if (action === 'add-ti') {
  const tao = organization('tao');
  const ti = organization('ti');
  const cosigner = keys.cosigner?.did;
  if (!ti.roleB_es256k) throw new Error(`${keysFile} names no roleB_es256k for ti.`);
  const taoJws = await signer(tao.did, tao.es256k, 'secp256k1');
  const provider = ledger('tao', taoJws);
  const wallet = new Wallet(tao.es256k, provider);
  const governance = new Contract(contracts.governance, GOVERNANCE_ABI, wallet);
  const attribute = env.PLR_PILOT_TI_ATTRIBUTE;
  if (!attribute || !/^0x[0-9a-f]{64}$/.test(attribute))
    throw new Error('Set PLR_PILOT_TI_ATTRIBUTE to the TI attribute (0x-hex).');
  // The end the contract enforces: the TI accreditation's own, as the TIR stores it.
  const until = Number(env.PLR_PILOT_TI_ACCREDITED_UNTIL);
  if (!Number.isSafeInteger(until) || until * 1000 <= Date.now())
    throw new Error('Set PLR_PILOT_TI_ACCREDITED_UNTIL to the accreditation end (Unix seconds).');
  const mask = (letters: string[] = []) =>
    letters.reduce((value, letter) => value | (1 << (ROLES[letter as keyof typeof ROLES] - 1)), 0);
  const setup = {
    did: ti.did,
    attributeId: attribute,
    signers: [new Wallet(ti.es256k).address, new Wallet(ti.roleB_es256k).address],
    roles: [ROLES.A, ROLES.B],
    cosigners: cosigner ? [{ did: cosigner, role: ROLES.C }] : [],
    policies: (['suspend', 'revoke', 'reinstate', 'admin'] as const).map((kind) => {
      const policy = pilotRules.policies[kind];
      return {
        threshold: policy.threshold,
        requiredRoleMask: mask(policy.requiredRoles),
        vetoRoleMask: mask(policy.vetoRoles),
        timelock: policy.timelock ?? 0,
      };
    }),
    proposalTtl: pilotRules.proposalTtl,
    accreditedUntil: until,
  };
  const known = await governance.getTi(tiIdOf(ti.did)).then(
    () => true,
    () => false,
  );
  if (known) {
    console.log(`${ti.did} is set up on ${contracts.governance} already.`);
    process.exit(0);
  }
  console.log(JSON.stringify({ addTi: setup }, null, 2));
  await write(
    `addTi on ${contracts.governance}`,
    wallet,
    () => governance.addTi.staticCall(setup),
    async () => {
      const sent = await governance.addTi(setup);
      const receipt = await sent.wait(1, 180_000);
      if (receipt?.status !== 1) throw new Error(`addTi failed: ${sent.hash}`);
      return sent.hash;
    },
  );
} else {
  throw new Error('Use: node scripts/pilot.ts invoke|token|list-key|add-ti [options]');
}

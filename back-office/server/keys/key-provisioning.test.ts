// Provisioning keys: the field-encryption key pair wrapped by KMS (bootstrap, verification of an
// existing pair, the legacy import), an existing EC key imported into KMS for signing, and the
// signer that finds its key only when it first signs.
import assert from 'node:assert/strict';
import {
  constants,
  createPublicKey,
  generateKeyPairSync,
  privateDecrypt,
  randomUUID,
  type KeyObject,
} from 'node:crypto';
import { describe, test } from 'node:test';
import { KMSClient } from '@aws-sdk/client-kms';
import { JsonRpcProvider, Wallet, type Signer } from 'ethers';
import type { Pool } from 'pg';
import { issuanceProtection } from '../issuance/protection.ts';
import { bootstrapFieldKeys } from './field-bootstrap.ts';
import { importSigningKey } from './kms-import.ts';
import { lazyLedgerSigner } from './lazy-signer.ts';

const ARN = 'arn:aws:kms:eu-central-1:000000000000:key/field';
const OTHER = 'arn:aws:kms:eu-central-1:000000000000:key/other';
const INSTALLATION = randomUUID();

/** A command KMS received, by its class name, with its input. */
type Sent = { name: string; input: Record<string, any> };

/**
 * A KMS that answers each command with a test's function of its input.
 * @param answers - The answer to each command, by the command's class name.
 * @returns The client, and the commands it received.
 */
function fakeKms(answers: Record<string, (input: Record<string, any>) => unknown>) {
  const sent: Sent[] = [];
  // A real client, so the SDK's paginators take it, that never goes to the network.
  const client = new KMSClient({ region: 'eu-central-1' });
  client.send = (async (command: { constructor: { name: string }; input: Record<string, any> }) => {
    const name = command.constructor.name;
    sent.push({ name, input: command.input });
    const answer = answers[name];
    if (!answer) throw new Error(`Unexpected ${name}`);
    return answer(command.input);
  }) as KMSClient['send'];
  return { client, sent };
}

/** The field keys' tables as a test sets them up. */
type Tables = {
  keys?: Record<string, unknown>;
  setup?: Record<string, unknown>;
  present?: boolean;
  legacy?: { owner: string; ciphertext: Buffer }[];
};

/**
 * A database that holds only the field keys' tables, answering the bootstrap's statements.
 * @param tables - The stored key pair, the setup row, whether protected data exists, and the
 * envelopes a legacy key must open.
 * @returns The pool, the statements it ran, and the key pair it stored.
 */
function fieldDatabase(tables: Tables) {
  const statements: string[] = [];
  const state = { stored: undefined as unknown[] | undefined, released: false, fetched: false };
  let setup = tables.setup;
  const client = {
    async query(sql: string, params: unknown[] = []) {
      statements.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
      if (/pg_advisory_(un)?lock|^BEGIN|^COMMIT|^ROLLBACK|^DECLARE/.test(sql)) return { rows: [] };
      if (sql.startsWith('SELECT * FROM field_keys'))
        return { rows: tables.keys ? [tables.keys] : [] };
      if (sql.includes('AS present')) return { rows: [{ present: Boolean(tables.present) }] };
      if (sql.startsWith('FETCH')) {
        if (state.fetched) return { rows: [] };
        state.fetched = true;
        return { rows: tables.legacy ?? [] };
      }
      if (sql.startsWith('INSERT INTO field_key_setup')) {
        setup ??= { installation_id: INSTALLATION, kms_key_id: null, creation_started: false };
        return { rows: [] };
      }
      if (sql.startsWith('SELECT * FROM field_key_setup')) return { rows: [setup] };
      if (sql.includes('SET creation_started=true')) {
        setup = { ...setup, creation_started: true };
        return { rows: [] };
      }
      if (sql.includes('SET kms_key_id=$1')) {
        setup = { ...setup, kms_key_id: params[0] };
        return { rows: [] };
      }
      if (sql.startsWith('INSERT INTO field_keys')) {
        state.stored = params;
        return { rows: [] };
      }
      throw new Error('Unexpected statement: ' + sql);
    },
    release() {
      state.released = true;
    },
  };
  const pool = { connect: async () => client } as unknown as Pool;
  return { pool, statements, state, setup: () => setup };
}

/**
 * A KMS holding one enabled symmetric key that wraps and unwraps data keys.
 * @param extra - Answers that differ.
 * @returns The fake KMS.
 */
function wrappingKms(extra: Record<string, (input: Record<string, any>) => unknown> = {}) {
  return fakeKms({
    DescribeKeyCommand: () => ({
      KeyMetadata: {
        Arn: ARN,
        KeySpec: 'SYMMETRIC_DEFAULT',
        KeyUsage: 'ENCRYPT_DECRYPT',
        KeyState: 'Enabled',
      },
    }),
    CreateKeyCommand: () => ({ KeyMetadata: { Arn: ARN } }),
    GenerateDataKeyCommand: ({ EncryptionContext }) => ({
      KeyId: ARN,
      Plaintext: new Uint8Array(32).fill(7),
      CiphertextBlob: Buffer.from('wrapped:' + EncryptionContext.purpose),
    }),
    EncryptCommand: ({ EncryptionContext }) => ({
      KeyId: ARN,
      CiphertextBlob: Buffer.from('wrapped-legacy:' + EncryptionContext.purpose),
    }),
    DecryptCommand: () => ({ KeyId: ARN, Plaintext: new Uint8Array(32).fill(9) }),
    ...extra,
  });
}

const existing = (extra: Record<string, unknown> = {}) => ({
  installation_id: INSTALLATION,
  kms_key_id: ARN,
  encryption_wrapped: Buffer.from('e'),
  derivation_wrapped: Buffer.from('d'),
  legacy_readable: false,
  ...extra,
});

describe('the field keys', () => {
  test('are created once in development: a wrapping key, then a data key per purpose', async () => {
    const database = fieldDatabase({});
    const kms = wrappingKms();
    assert.deepEqual(await bootstrapFieldKeys(database.pool, kms.client, { development: true }), {
      kmsKeyId: ARN,
      created: true,
    });
    assert.deepEqual(
      kms.sent.map((command) => command.name),
      [
        'CreateKeyCommand',
        'DescribeKeyCommand',
        'GenerateDataKeyCommand',
        'GenerateDataKeyCommand',
      ],
    );
    assert.equal(kms.sent[0].input.Tags[0].TagValue, INSTALLATION);
    assert.deepEqual(kms.sent[2].input.EncryptionContext, {
      application: 'atest-back-office',
      installation: INSTALLATION,
      purpose: 'encryption',
    });
    const [installation, key, encryption, derivation, legacy] = database.state.stored!;
    assert.deepEqual(
      [installation, key, String(encryption), String(derivation), legacy],
      [INSTALLATION, ARN, 'wrapped:encryption', 'wrapped:derivation', false],
    );
    assert.equal(database.state.released, true);
  });

  test('use the wrapping key the installation names', async () => {
    const database = fieldDatabase({});
    const kms = wrappingKms();
    await bootstrapFieldKeys(database.pool, kms.client, { kmsKeyId: 'alias/field' });
    assert.equal(kms.sent[0].name, 'DescribeKeyCommand');
    assert.equal(kms.sent[0].input.KeyId, 'alias/field');
  });

  test('are not created outside development without a wrapping key', async () => {
    const database = fieldDatabase({});
    await assert.rejects(
      bootstrapFieldKeys(database.pool, wrappingKms().client),
      /PLR_FIELD_KMS_KEY_ID is required outside local development/,
    );
  });

  test('are never created twice when a key creation may have happened', async () => {
    const database = fieldDatabase({
      setup: { installation_id: INSTALLATION, kms_key_id: null, creation_started: true },
    });
    await assert.rejects(
      bootstrapFieldKeys(database.pool, wrappingKms().client, { development: true }),
      /Uncertain KMS creation/,
    );
  });

  test('refuse a KMS answer without a locator, or a key of the wrong kind', async () => {
    await assert.rejects(
      bootstrapFieldKeys(
        fieldDatabase({}).pool,
        wrappingKms({ CreateKeyCommand: () => ({ KeyMetadata: {} }) }).client,
        { development: true },
      ),
      /did not return the wrapping key locator/,
    );
    await assert.rejects(
      bootstrapFieldKeys(
        fieldDatabase({}).pool,
        wrappingKms({
          DescribeKeyCommand: () => ({ KeyMetadata: { Arn: ARN, KeySpec: 'RSA_2048' } }),
        }).client,
        { kmsKeyId: ARN },
      ),
      /requires an enabled symmetric ENCRYPT_DECRYPT KMS key/,
    );
  });

  test('refuse a data key KMS did not generate as asked', async () => {
    await assert.rejects(
      bootstrapFieldKeys(
        fieldDatabase({}).pool,
        wrappingKms({
          GenerateDataKeyCommand: () => ({ KeyId: OTHER, Plaintext: new Uint8Array(32) }),
        }).client,
        { kmsKeyId: ARN },
      ),
      /KMS did not generate a valid data key/,
    );
  });

  test('keep the wrapping key they were pinned to', async () => {
    const database = fieldDatabase({
      setup: { installation_id: INSTALLATION, kms_key_id: ARN, creation_started: true },
    });
    const kms = wrappingKms({ DescribeKeyCommand: () => ({ KeyMetadata: { Arn: OTHER } }) });
    await assert.rejects(
      bootstrapFieldKeys(database.pool, kms.client, { kmsKeyId: 'alias/other' }),
      /already pinned to another locator/,
    );
    // The same key again: the pair is made with it, without describing it twice.
    const again = fieldDatabase({
      setup: { installation_id: INSTALLATION, kms_key_id: ARN, creation_started: true },
    });
    const same = wrappingKms();
    assert.equal(
      (await bootstrapFieldKeys(again.pool, same.client, { kmsKeyId: ARN })).created,
      true,
    );
    assert.deepEqual(
      same.sent.map((command) => command.name),
      ['DescribeKeyCommand', 'GenerateDataKeyCommand', 'GenerateDataKeyCommand'],
    );
  });

  test('are not made over data that an earlier key protects', async () => {
    await assert.rejects(
      bootstrapFieldKeys(fieldDatabase({ present: true }).pool, wrappingKms().client, {
        development: true,
      }),
      /requires field-keys import-legacy/,
    );
  });

  test('take over a legacy key that opens every protected field', async () => {
    const legacyKey = Buffer.alloc(32, 5);
    const protection = issuanceProtection(legacyKey);
    const owner = randomUUID();
    const database = fieldDatabase({
      present: true,
      legacy: [{ owner, ciphertext: protection.seal(owner, { name: 'Eva' }) }],
    });
    const kms = wrappingKms();
    await bootstrapFieldKeys(database.pool, kms.client, { development: true, legacyKey });
    // The legacy key becomes the derivation secret, wrapped as it is.
    const encrypt = kms.sent.find((command) => command.name === 'EncryptCommand')!;
    assert.deepEqual(Buffer.from(encrypt.input.Plaintext), legacyKey);
    assert.equal(String(database.state.stored![3]), 'wrapped-legacy:derivation');
    assert.equal(database.state.stored![4], true);
    assert.ok(database.statements.includes('COMMIT'));
  });

  test('refuse a legacy key that opens nothing, opens too little, or is not 32 bytes', async () => {
    const legacyKey = Buffer.alloc(32, 5);
    const owner = randomUUID();
    const foreign = issuanceProtection(Buffer.alloc(32, 6)).seal(owner, { name: 'Eva' });
    const wrong = fieldDatabase({ present: true, legacy: [{ owner, ciphertext: foreign }] });
    await assert.rejects(
      bootstrapFieldKeys(wrong.pool, wrappingKms().client, { development: true, legacyKey }),
      /Legacy key did not authenticate every stored field/,
    );
    assert.ok(wrong.statements.includes('ROLLBACK'));
    await assert.rejects(
      bootstrapFieldKeys(fieldDatabase({ present: true }).pool, wrappingKms().client, {
        development: true,
        legacyKey,
      }),
      /No encrypted evidence authenticated the legacy key/,
    );
    const short = fieldDatabase({});
    await assert.rejects(
      bootstrapFieldKeys(short.pool, wrappingKms().client, { legacyKey: Buffer.alloc(16) }),
      /Expected a 32-byte legacy key/,
    );
    assert.equal(short.state.released, true);
  });

  test('refuse a legacy secret KMS did not wrap', async () => {
    await assert.rejects(
      bootstrapFieldKeys(
        fieldDatabase({}).pool,
        wrappingKms({ EncryptCommand: () => ({ KeyId: ARN }) }).client,
        { development: true, legacyKey: Buffer.alloc(32, 5) },
      ),
      /KMS did not wrap the legacy secret/,
    );
  });

  test('that exist are only verified, through KMS, and never replaced', async () => {
    const database = fieldDatabase({ keys: existing() });
    const kms = wrappingKms();
    assert.deepEqual(await bootstrapFieldKeys(database.pool, kms.client, { kmsKeyId: ARN }), {
      kmsKeyId: ARN,
      created: false,
    });
    assert.deepEqual(
      kms.sent.map((command) => [command.name, command.input.EncryptionContext?.purpose]),
      [
        ['DescribeKeyCommand', undefined],
        ['DecryptCommand', 'encryption'],
        ['DecryptCommand', 'derivation'],
      ],
    );
    assert.equal(database.state.stored, undefined);
  });

  test('that exist refuse another wrapping key, a pair KMS does not open, or another legacy key', async () => {
    await assert.rejects(
      bootstrapFieldKeys(
        fieldDatabase({ keys: existing() }).pool,
        wrappingKms({ DescribeKeyCommand: () => ({ KeyMetadata: { Arn: OTHER } }) }).client,
        { kmsKeyId: OTHER },
      ),
      /conflicts with the stored key/,
    );
    await assert.rejects(
      bootstrapFieldKeys(
        fieldDatabase({ keys: existing() }).pool,
        wrappingKms({ DecryptCommand: () => ({ KeyId: OTHER, Plaintext: new Uint8Array(32) }) })
          .client,
      ),
      /Stored field key cannot be authenticated/,
    );
    await assert.rejects(
      bootstrapFieldKeys(fieldDatabase({ keys: existing() }).pool, wrappingKms().client, {
        legacyKey: Buffer.alloc(32, 5),
      }),
      /Legacy import conflicts with the existing derivation secret/,
    );
    // The same legacy key again, on a pair that took it over: nothing to do.
    assert.equal(
      (
        await bootstrapFieldKeys(
          fieldDatabase({ keys: existing({ legacy_readable: true }) }).pool,
          wrappingKms().client,
          { legacyKey: Buffer.alloc(32, 9) },
        )
      ).created,
      false,
    );
  });
});

describe('an imported signing key', () => {
  const p256 = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const wrapping = generateKeyPairSync('rsa', { modulusLength: 2048 });

  const spki = (key: KeyObject) => createPublicKey(key).export({ type: 'spki', format: 'der' });

  /**
   * A KMS that lists the given keys and imports into a new one.
   * @param keys - The keys it holds: their ids, tags and public keys.
   * @param imported - The public key the new key turns out to have.
   * @param extra - Answers that differ.
   * @returns The fake KMS.
   */
  function importingKms(
    keys: { id: string; label: string; publicKey: Buffer }[],
    imported?: Buffer,
    extra: Record<string, (input: Record<string, any>) => unknown> = {},
  ) {
    return fakeKms({
      ListKeysCommand: () => ({ Keys: keys.map((key) => ({ KeyId: key.id })), Truncated: false }),
      ListResourceTagsCommand: ({ KeyId }) => ({
        Tags: [{ TagKey: 'plr-imported', TagValue: keys.find((key) => key.id === KeyId)!.label }],
      }),
      GetPublicKeyCommand: ({ KeyId }) =>
        KeyId === 'arn:new'
          ? { KeyId, PublicKey: imported }
          : { KeyId, PublicKey: keys.find((key) => key.id === KeyId)!.publicKey },
      CreateKeyCommand: () => ({ KeyMetadata: { Arn: 'arn:new' } }),
      GetParametersForImportCommand: () => ({
        PublicKey: wrapping.publicKey.export({ type: 'spki', format: 'der' }),
        ImportToken: Buffer.from('token'),
      }),
      ImportKeyMaterialCommand: () => ({}),
      ...extra,
    });
  }

  test('is found again by its label, and not imported twice', async () => {
    const key = p256();
    const publicKey = spki(key);
    const kms = importingKms([
      { id: 'arn:other', label: 'org-2:ebsi', publicKey: Buffer.from('x') },
      { id: 'arn:found', label: 'org-1:ebsi', publicKey },
    ]);
    assert.equal(await importSigningKey(kms.client, key, 'org-1:ebsi'), 'arn:found');
    assert.equal(
      kms.sent.some((command) => command.name === 'CreateKeyCommand'),
      false,
    );
  });

  test('is refused when KMS holds another key under its label', async () => {
    const kms = importingKms([
      { id: 'arn:found', label: 'org-1:ebsi', publicKey: Buffer.from('x') },
    ]);
    await assert.rejects(
      importSigningKey(kms.client, p256(), 'org-1:ebsi'),
      /KMS holds another key imported as org-1:ebsi/,
    );
  });

  test('is wrapped with KMS’s import key and checked after the import', async () => {
    const key = generateKeyPairSync('ec', { namedCurve: 'secp256k1' }).privateKey;
    const kms = importingKms([], spki(key));
    assert.equal(await importSigningKey(kms.client, key, 'org-1:ledger'), 'arn:new');
    const create = kms.sent.find((command) => command.name === 'CreateKeyCommand')!;
    assert.equal(create.input.KeySpec, 'ECC_SECG_P256K1');
    assert.equal(create.input.Origin, 'EXTERNAL');
    const upload = kms.sent.find((command) => command.name === 'ImportKeyMaterialCommand')!;
    const material = privateDecrypt(
      { key: wrapping.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      upload.input.EncryptedKeyMaterial,
    );
    assert.deepEqual(material, key.export({ format: 'der', type: 'pkcs8' }));
  });

  test('is refused when KMS does not hold it afterwards, or does not take it', async () => {
    await assert.rejects(
      importSigningKey(importingKms([], Buffer.from('other')).client, p256(), 'org-1:ebsi'),
      /KMS does not hold the imported key/,
    );
    await assert.rejects(
      importSigningKey(
        importingKms([], undefined, { CreateKeyCommand: () => ({ KeyMetadata: {} }) }).client,
        p256(),
        'org-1:ebsi',
      ),
      /KMS created no key/,
    );
    await assert.rejects(
      importSigningKey(
        importingKms([], undefined, { GetParametersForImportCommand: () => ({}) }).client,
        p256(),
        'org-1:ebsi',
      ),
      /KMS gave no import parameters/,
    );
  });

  test('is only a P-256 or secp256k1 key', async () => {
    const ed = generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey;
    await assert.rejects(
      importSigningKey(importingKms([]).client, ed, 'x'),
      /Only P-256 and secp256k1/,
    );
  });
});

describe('the lazy ledger signer', () => {
  // Never reached: the signers here make no request.
  const provider = new JsonRpcProvider('http://127.0.0.1:1', 1, { staticNetwork: true });

  test('finds its key on first use, once, and again after a failure', async () => {
    const wallet = Wallet.createRandom();
    let calls = 0;
    let fail = true;
    const signer = lazyLedgerSigner(provider, async () => {
      calls += 1;
      if (fail) throw new Error('KMS down');
      return wallet as unknown as Signer;
    });
    assert.equal(calls, 0);
    await assert.rejects(signer.getAddress(), /KMS down/);
    fail = false;
    assert.equal(await signer.getAddress(), wallet.address);
    assert.equal(await signer.getAddress(), wallet.address);
    assert.equal(calls, 2);
    const signed = await signer.signTransaction({
      to: wallet.address,
      nonce: 0,
      gasLimit: 21000,
      gasPrice: 1,
      chainId: 1,
    });
    assert.match(signed, /^0x/);
  });

  test('sends through the key it found', async () => {
    const sent: unknown[] = [];
    const signer = lazyLedgerSigner(
      provider,
      async () =>
        ({
          sendTransaction: async (request: unknown) => {
            sent.push(request);
            return { hash: '0x1' };
          },
        }) as unknown as Signer,
    );
    assert.deepEqual(await signer.sendTransaction({ to: Wallet.createRandom().address }), {
      hash: '0x1',
    });
    assert.equal(sent.length, 1);
  });

  test('signs only transactions, and stays on its provider', async () => {
    const signer = lazyLedgerSigner(provider, async () => {
      throw new Error('not needed');
    });
    await assert.rejects(signer.signMessage('hello'), /Only authorized transactions may be signed/);
    await assert.rejects(
      signer.signTypedData({}, {}, {}),
      /Only authorized transactions may be signed/,
    );
    assert.equal(signer.connect(provider), signer);
    const other = new JsonRpcProvider('http://127.0.0.1:2', 1, { staticNetwork: true });
    assert.throws(() => signer.connect(other), /bound to its configured provider/);
  });
});

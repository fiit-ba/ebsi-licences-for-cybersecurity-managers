// The field protection a running back-office uses: the stored key pair unwrapped through KMS on
// first use, envelopes sealed and opened with it, an imported legacy key still opening what it
// sealed, and KMS or the stored pair failing without exposing either.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import pg from 'pg';
import { IssuanceError } from '../issuance/claims.ts';
import { issuanceProtection } from '../issuance/protection.ts';
import { configuredFieldProtection } from './field-protection.ts';

const ARN = 'arn:aws:kms:eu-central-1:000000000000:key/field';
const INSTALLATION = randomUUID();
const ENCRYPTION = randomBytes(32);
const DERIVATION = randomBytes(32);

// The SDK signs its requests; the local KMS below does not check them.
process.env.AWS_ACCESS_KEY_ID = 'fixture-only';
process.env.AWS_SECRET_ACCESS_KEY = 'fixture-only';

/** What the local KMS answers, as a test sets it. */
const kms = { decrypted: 32, keyId: ARN, describes: ARN, decrypts: 0 };

const server = createServer((request, response) => {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const action = String(request.headers['x-amz-target']).split('.').at(-1);
    const input = JSON.parse(Buffer.concat(chunks).toString());
    let body: unknown;
    if (action === 'DescribeKey')
      body = { KeyMetadata: { KeyId: input.KeyId, Arn: kms.describes } };
    else if (action === 'Decrypt') {
      kms.decrypts += 1;
      // A wrapped key is its purpose, then the key: KMS opens it only in its own context.
      const blob = Buffer.from(input.CiphertextBlob, 'base64');
      const purpose = blob.subarray(0, blob.length - 32).toString();
      assert.deepEqual(input.EncryptionContext, {
        application: 'atest-back-office',
        installation: INSTALLATION,
        purpose,
      });
      body = { KeyId: kms.keyId, Plaintext: blob.subarray(-kms.decrypted).toString('base64') };
    } else throw new Error('Unexpected KMS action.');
    response.writeHead(200, { 'content-type': 'application/x-amz-json-1.1' });
    response.end(JSON.stringify(body));
  })().catch(() => {
    response.writeHead(500, { 'content-type': 'application/x-amz-json-1.1' });
    response.end(JSON.stringify({ __type: 'KMSInternalException', message: 'Synthetic failure' }));
  });
});

const database = new pg.Pool();
const schemas: string[] = [];
let endpoint = '';

before(async () => {
  assert.equal(process.env.PGDATABASE, 'atest_back_office_test');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  for (const schema of schemas) await database.query(`DROP SCHEMA ${schema} CASCADE`);
  await database.end();
  server.close();
});

/**
 * A database of its own for one installation: a schema with a copy of the field keys' table, as
 * the stored key pair is immutable.
 * @param legacy - Whether the pair took over a legacy key; no pair is stored when null.
 * @returns A pool whose connections see only that table.
 */
async function installation(legacy: boolean | null) {
  const schema = 'field_protection_' + randomUUID().replaceAll('-', '');
  schemas.push(schema);
  await database.query(`CREATE SCHEMA ${schema}`);
  await database.query(`CREATE TABLE ${schema}.field_keys (LIKE public.field_keys INCLUDING ALL)`);
  if (legacy !== null)
    await database.query(
      `INSERT INTO ${schema}.field_keys(installation_id,kms_key_id,encryption_wrapped,derivation_wrapped,legacy_readable)
      VALUES ($1,$2,$3,$4,$5)`,
      [
        INSTALLATION,
        ARN,
        Buffer.concat([Buffer.from('encryption'), ENCRYPTION]),
        Buffer.concat([Buffer.from('derivation'), DERIVATION]),
        legacy,
      ],
    );
  return new pg.Pool({ options: `-c search_path=${schema}` });
}

/**
 * The protection of an installation, with the local KMS.
 * @param pool - The installation's database.
 * @param env - Settings beyond the KMS location.
 * @returns The protection.
 */
function protection(pool: pg.Pool, env: Record<string, string> = {}) {
  return configuredFieldProtection(pool, {
    AWS_REGION: 'eu-central-1',
    PLR_KMS_ENDPOINT_URL: endpoint,
    PLR_OFFER_PIN_DIGITS: '4',
    ...env,
  });
}

/**
 * Whether a field operation is refused as unavailable.
 * @param promise - The operation.
 * @returns Nothing; the assertion fails otherwise.
 */
async function unavailable(promise: Promise<unknown>) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof IssuanceError);
    assert.equal(error.status, 503);
    assert.equal(error.body.reason, 'FieldEncryptionUnavailable');
    return true;
  });
}

describe('the field protection', () => {
  test('unwraps the stored pair once, and seals and opens envelopes with it', async (context) => {
    kms.decrypts = 0;
    const pool = await installation(false);
    context.after(() => pool.end());
    const fields = protection(pool);
    const owner = randomUUID();
    const envelope = await fields.seal(owner, { name: 'Eva' });
    assert.equal(envelope.subarray(0, 9).toString(), 'ATSTKMS2\0');
    assert.deepEqual(await fields.open(owner, envelope), { name: 'Eva' });
    await assert.rejects(Promise.resolve(fields.open(randomUUID(), envelope)));
    // The derivation key makes the same salts and PIN digests as the protection it unwrapped.
    const local = issuanceProtection(DERIVATION, undefined, ENCRYPTION);
    assert.deepEqual(await fields.commitmentSalt(owner), local.commitmentSalt(owner));
    const offer = await fields.newOffer();
    assert.equal(offer.pin!.length, 4);
    assert.equal(await fields.matchesPin(offer.code, offer.pin!, offer.pinDigest), true);
    assert.equal(kms.decrypts, 2);
    // Data sealed before field keys existed needs the legacy import.
    const unversioned = issuanceProtection(DERIVATION).seal(owner, { name: 'Old' });
    await assert.rejects(
      Promise.resolve(fields.open(owner, unversioned)),
      /Unversioned ciphertext requires explicit legacy key import/,
    );
    fields.close();
    await unavailable(Promise.resolve(fields.seal(owner, {})));
  });

  test('opens what the imported legacy key sealed', async (context) => {
    const pool = await installation(true);
    context.after(() => pool.end());
    const fields = protection(pool, { PLR_FIELD_KMS_KEY_ID: 'alias/field' });
    const owner = randomUUID();
    const unversioned = issuanceProtection(DERIVATION).seal(owner, { name: 'Old' });
    assert.deepEqual(await fields.open(owner, unversioned), { name: 'Old' });
    fields.close();
  });

  test('is unavailable, and tries again later, while no pair is stored', async (context) => {
    const pool = await installation(null);
    context.after(() => pool.end());
    const fields = protection(pool);
    await unavailable(Promise.resolve(fields.commitmentSalt(randomUUID())));
    await unavailable(Promise.resolve(fields.commitmentSalt(randomUUID())));
    fields.close();
  });

  test('is unavailable when KMS names another key, or answers with something else', async (context) => {
    const pool = await installation(false);
    context.after(() => pool.end());
    kms.describes = 'arn:aws:kms:eu-central-1:000000000000:key/other';
    const other = protection(pool, { PLR_FIELD_KMS_KEY_ID: 'alias/other' });
    await unavailable(Promise.resolve(other.newOffer()));
    other.close();
    kms.describes = ARN;

    kms.decrypted = 16;
    const short = protection(pool);
    await unavailable(Promise.resolve(short.newOffer()));
    short.close();
    kms.decrypted = 32;

    kms.keyId = 'arn:aws:kms:eu-central-1:000000000000:key/other';
    const foreign = protection(pool);
    await unavailable(Promise.resolve(foreign.newOffer()));
    foreign.close();
    kms.keyId = ARN;
  });

  test('stops when it is closed while unwrapping', async (context) => {
    const pool = await installation(false);
    context.after(() => pool.end());
    const fields = protection(pool);
    const pending = Promise.resolve(fields.newOffer());
    fields.close();
    await unavailable(pending);
  });

  test('refuses settings it cannot work with', () => {
    assert.throws(
      () => protection(database, { BACK_OFFICE_ISSUANCE_KEY: 'x' }),
      /Remove BACK_OFFICE_ISSUANCE_KEY/,
    );
    assert.throws(
      () => protection(database, { PLR_OFFER_REQUIRE_PIN: 'yes' }),
      /PLR_OFFER_REQUIRE_PIN must be true or false/,
    );
  });
});

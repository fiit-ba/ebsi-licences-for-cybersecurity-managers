import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { exchangeFieldsOf, isLicenceType, licenceQuery } from './licence-requests.ts';
import { defaultExchangeFields } from './exchange.ts';
import type { SchemaField } from '../schemas/types.ts';
import type { DcqlQuery } from './dcql.ts';

const field = (key: string, required = false, requires?: string[]): SchemaField => ({
  key,
  kind: 'text',
  label: { sk: key, en: key },
  hint: { sk: '', en: '' },
  required,
  default: '',
  ...(requires ? { requires } : {}),
});

/** The initial migration's own request for a cybersecurity manager's licence. */
const migrationQuery: DcqlQuery = JSON.parse(
  /'(\{"credentials":\[\{"id":"cybersecurity_manager_licence".*?\})'/s.exec(
    readFileSync(new URL('../../data/migrations/001_initial_schema.sql', import.meta.url), 'utf8'),
  )![1],
);

test('a request built from a schema asks for every attribute, as a licence of it holds them', () => {
  const query = licenceQuery('FirearmsLicence', [
    [field('holderName', true), field('number', true), field('category')],
    [
      field('holderName', true),
      field('number', true),
      field('weapon', true),
      field('trainingName'),
      field('trainingHours', false, ['trainingName']),
      field('remark'),
    ],
  ])!;
  const [credential] = query.credentials;
  assert.deepEqual(credential.meta.type_values, [['FirearmsLicence']]);
  assert.equal(credential.format, 'jwt_vc_json');
  assert.equal(credential.require_cryptographic_holder_binding, true);
  // The newest version's order, then what only an older version has.
  assert.deepEqual(
    credential.claims!.map((claim) => claim.path),
    ['holderName', 'number', 'weapon', 'trainingName', 'trainingHours', 'remark', 'category'].map(
      (key) => ['credentialSubject', key],
    ),
  );
  // Required only where every version requires it: `weapon` is new, so a licence of the first
  // version lacks it. A training goes as a whole: its hours require its name.
  assert.deepEqual(credential.claim_sets, [
    ['holderName', 'number', 'weapon', 'trainingName', 'trainingHours', 'remark', 'category'],
    ['holderName', 'number', 'trainingName', 'trainingHours', 'remark', 'category'],
    ['holderName', 'number', 'weapon', 'remark', 'category'],
    ['holderName', 'number', 'weapon', 'trainingName', 'trainingHours', 'category'],
    ['holderName', 'number', 'weapon', 'trainingName', 'trainingHours', 'remark'],
    ['holderName', 'number'],
  ]);
  assert.deepEqual(exchangeFieldsOf(query), {
    mandatory: ['holderName', 'number'],
    optional: ['weapon', 'trainingName', 'trainingHours', 'remark', 'category'],
  });
});

test('a schema without optional attributes is asked for whole, one with many by all or required', () => {
  const whole = licenceQuery('PilotLicence', [[field('holderName', true), field('rating', true)]])!;
  assert.equal(whole.credentials[0].claim_sets, undefined);
  assert.deepEqual(exchangeFieldsOf(whole), {
    mandatory: ['holderName', 'rating'],
    optional: [],
  });

  const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
  const wide = licenceQuery('WideLicence', [
    [field('number', true), ...many.map((key) => field(key))],
  ])!;
  assert.deepEqual(wide.credentials[0].claim_sets, [['number', ...many], ['number']]);

  // Nothing required: each optional group may be left out, and nothing is mandatory.
  const loose = licenceQuery('LooseLicence', [[field('code'), field('holder')]])!;
  assert.deepEqual(loose.credentials[0].claim_sets, [['code', 'holder'], ['holder'], ['code']]);
  assert.deepEqual(exchangeFieldsOf(loose), { mandatory: [], optional: ['code', 'holder'] });

  assert.equal(licenceQuery('EmptyLicence', []), undefined);
  assert.equal(licenceQuery('EmptyLicence', [[]]), undefined);
});

test("the migration's own request asks phone to phone what the wallets always asked", () => {
  assert.deepEqual(exchangeFieldsOf(migrationQuery), defaultExchangeFields);
});

test('only a name a schema could give is a licence type', () => {
  assert.equal(isLicenceType('CybersecurityManagerLicence'), true);
  for (const value of ['', '1Licence', 'Licence-1', 'a'.repeat(102), undefined, 7])
    assert.equal(isLicenceType(value), false);
});

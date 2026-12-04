import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ebsiSchemaIds, registrySchemaFiles } from './ebsi-schemas.ts';
import { ledgerStatusEntrySchemaId } from './publication.ts';
import { trustedSchemaRegistry } from './tsr.ts';
import {
  tsrCredentialValidation,
  validateVerificationSchema,
} from '../verification/schema-validation.ts';

test('TSR validation checks both schemas and accepts only configured registry documents', async () => {
  const base = 'https://tsr.example/v3';
  const draft = 'https://json-schema.org/draft/2020-12/schema';
  const responses = new Map([
    [
      base + '/schemas/license',
      {
        $schema: draft,
        type: 'object',
        required: ['credentialSubject'],
        properties: {
          credentialSubject: {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'string' }, hours: { type: 'integer', minimum: 1 } },
          },
        },
      },
    ],
    [
      base + '/schemas/ledger',
      {
        $schema: draft,
        required: ['credentialStatus'],
        properties: {
          credentialStatus: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['type'],
              properties: { type: { const: 'PlrLedgerStatusEntry' } },
            },
          },
        },
      },
    ],
    [base + '/schemas/external', { $ref: 'https://untrusted.example/schema' }],
  ]);
  const fetched = [];
  const registry = trustedSchemaRegistry(base, async (url, options) => {
    assert.equal(options.redirect, 'error');
    fetched.push(url);
    return responses.has(url)
      ? Response.json(responses.get(url))
      : new Response(null, { status: 404 });
  });
  const validate = tsrCredentialValidation(registry);
  const schemas = [{ id: registry.address('license') }, { id: registry.address('ledger') }];
  const credential = {
    credentialSubject: { id: 'did:key:example' },
    credentialStatus: [{ type: 'PlrLedgerStatusEntry' }],
  };
  await validate(credential, schemas);
  assert.deepEqual(
    fetched,
    schemas.map((schema) => schema.id),
  );
  await assert.rejects(
    validate(
      { ...credential, credentialSubject: { id: 'did:key:example', hours: 'three' } },
      schemas,
    ),
    { code: 'SchemaMismatch', outcome: 'INDETERMINATE' },
  );
  await assert.rejects(validate({ ...credential, credentialStatus: [] }, schemas), {
    code: 'SchemaMismatch',
  });
  await assert.rejects(
    validate(credential, [{ id: 'https://untrusted.example/schema' }]),
    /outside the configured TSR/,
  );
  await assert.rejects(
    validate(credential, [{ id: registry.address('external') }]),
    /could not be compiled/,
  );
  assert.ok(fetched.every((url) => url.startsWith(base)));
});

test("a presentation may withhold a required attribute; the issuer's whole credential may not", async () => {
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    allOf: [
      {
        properties: {
          credentialSubject: {
            type: 'object',
            properties: { id: { type: 'string' }, number: { type: 'string', minLength: 1 } },
            required: ['id', 'number'],
          },
        },
      },
    ],
  };
  const registry = trustedSchemaRegistry('https://tsr.example/v3', async () =>
    Response.json(schema),
  );
  const references = [{ id: registry.address('license') }];
  const withheld = { credentialSubject: { id: 'did:key:example' } };
  await assert.rejects(tsrCredentialValidation(registry)(withheld, references), {
    code: 'SchemaMismatch',
  });
  await tsrCredentialValidation(registry, { presented: true })(withheld, references);
  // What is disclosed must still match, and the subject's id stays required.
  await assert.rejects(
    tsrCredentialValidation(registry, { presented: true })(
      { credentialSubject: { id: 'did:key:example', number: '' } },
      references,
    ),
    { code: 'SchemaMismatch' },
  );
  await assert.rejects(
    tsrCredentialValidation(registry, { presented: true })({ credentialSubject: {} }, references),
    { code: 'SchemaMismatch' },
  );
  // Domain verification reads a presentation too.
  await validateVerificationSchema(withheld, schema, references[0].id);
  assert.deepEqual(schema.allOf[0].properties.credentialSubject.required, ['id', 'number']);
});

test("a schema extending EBSI's Verifiable Attestation is validated with it, read by id from the configured registry", async () => {
  const licence = registrySchemaFiles.cybersecurityManagerLicence;
  const base = registrySchemaFiles.ebsi[ebsiSchemaIds.attestation];
  // The licence names the base, its status entry and EBSI's IssuanceCertificate extension by
  // their pilot addresses; this registry holds them under the same ids.
  const documents = new Map<string, Record<string, unknown>>([
    ['licence', licence],
    [ebsiSchemaIds.attestationHex, base],
    [ledgerStatusEntrySchemaId, registrySchemaFiles.licenceStatusEntry],
    [
      ebsiSchemaIds.issuanceCertificate,
      registrySchemaFiles.ebsi[ebsiSchemaIds.issuanceCertificate],
    ],
  ]);
  const requested: string[] = [];
  const registry = trustedSchemaRegistry('https://tsr.example/v1/schemas-registry', async (url) => {
    const id = String(url).split('/').pop()!;
    requested.push(id);
    return documents.has(id)
      ? Response.json(documents.get(id))
      : new Response(null, { status: 404 });
  });
  const references = [{ id: registry.address('licence') }];
  const example = JSON.parse(
    readFileSync(
      new URL('../../../schemas/cybersecurity-manager-licence/2.0.0/example.json', import.meta.url),
      'utf8',
    ),
  );
  await tsrCredentialValidation(registry)(example, references);
  // Each is read once: the status entry no longer extends the base.
  assert.deepEqual(requested, [
    'licence',
    ebsiSchemaIds.attestationHex,
    ledgerStatusEntrySchemaId,
    ebsiSchemaIds.issuanceCertificate,
  ]);
  // The base requires `issued`.
  const { issued: _issued, ...withoutIssued } = example;
  await assert.rejects(tsrCredentialValidation(registry)(withoutIssued, references), {
    code: 'SchemaMismatch',
  });
  // The licence requires its expiry, its terms of use and its PlrLedgerStatusEntry, whatever else
  // its status holds, and its status is an array even when the entry is alone.
  const { expirationDate: _expiry, credentialStatus, ...withoutStatus } = example;
  const { termsOfUse: _terms, ...withoutTerms } = example;
  const [entry] = credentialStatus;
  const statusList = {
    id: 'https://status.example/1#5',
    type: 'StatusList2021Entry',
    statusListIndex: '5',
    statusListCredential: 'https://status.example/1',
  };
  const { chainId: _chain, ...withoutChain } = entry;
  const subject = example.credentialSubject;
  const { trainingName: _training, ...withoutTrainingName } = subject;
  for (const refused of [
    { ...withoutStatus, credentialStatus },
    withoutStatus,
    { ...example, credentialStatus: [] },
    { ...example, credentialStatus: [statusList] },
    { ...example, credentialStatus: entry },
    // Every PlrLedgerStatusEntry is well formed, and there is only one.
    { ...example, credentialStatus: [entry, entry] },
    { ...example, credentialStatus: [withoutChain] },
    { ...example, credentialStatus: [{ ...entry, statusKey: '0x' + '00'.repeat(32) }] },
    { ...example, credentialStatus: [{ ...entry, id: 'eip155:6179:not-an-address' }] },
    withoutTerms,
    { ...example, termsOfUse: [{ ...example.termsOfUse[0], type: 'Other' }] },
    // At least three different schemas.
    { ...example, credentialSchema: example.credentialSchema.slice(0, 2) },
    {
      ...example,
      credentialSchema: [...example.credentialSchema.slice(0, 2), example.credentialSchema[0]],
    },
    // A fixed role, and a training's details only with its name.
    { ...example, credentialSubject: { ...subject, role: 'Other' } },
    { ...example, credentialSubject: withoutTrainingName },
  ])
    await assert.rejects(tsrCredentialValidation(registry)(refused, references), {
      code: 'SchemaMismatch',
    });
  await tsrCredentialValidation(registry)(
    { ...example, credentialStatus: [...credentialStatus, statusList] },
    references,
  );
  // A licence without a training is complete.
  const {
    trainingName: _name,
    trainingStart: _start,
    trainingEnd: _end,
    trainingDays: _days,
    teachingHours: _hours,
    funding: _funding,
    ...withoutTraining
  } = subject;
  await tsrCredentialValidation(registry)(
    { ...example, credentialSubject: withoutTraining },
    references,
  );
  // A presentation may withhold the licence's attributes, the training's name among them, but not
  // the base's.
  const { holderName: _holder, ...withheld } = withoutTrainingName;
  await tsrCredentialValidation(registry, { presented: true })(
    { ...example, credentialSubject: withheld },
    references,
  );
  await validateVerificationSchema(
    { ...example, credentialSubject: withheld },
    licence,
    references[0].id,
    (url) => registry.document(url),
  );
  await assert.rejects(
    validateVerificationSchema(withoutIssued, licence, references[0].id, (url) =>
      registry.document(url),
    ),
    { message: /issued/ },
  );
  // The relaxed copy leaves the registry's document as it was.
  assert.ok(JSON.stringify(licence).includes('dependentRequired'));
  // A reference outside a schemas registry is not followed.
  documents.set('outside', { allOf: [{ $ref: 'https://elsewhere.example/base.json' }] });
  await assert.rejects(
    tsrCredentialValidation(registry)(example, [{ id: registry.address('outside') }]),
    /could not be compiled/,
  );
});

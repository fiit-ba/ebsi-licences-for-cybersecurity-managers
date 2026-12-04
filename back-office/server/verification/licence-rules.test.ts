import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { licenceDateProblem, unnamedSchemas } from './licence-rules.ts';
import { ebsiSchemaIds, registrySchemaFiles } from '../schemas/ebsi-schemas.ts';
import { ledgerStatusEntrySchemaId } from '../schemas/publication.ts';

const example = JSON.parse(
  readFileSync(
    new URL('../../../schemas/cybersecurity-manager-licence/2.0.0/example.json', import.meta.url),
    'utf8',
  ),
);
const withSubject = (changes: Record<string, unknown>) => ({
  ...example,
  credentialSubject: { ...example.credentialSubject, ...changes },
});

test("a licence's dates agree as its schema says verifiers check", () => {
  assert.equal(licenceDateProblem(example), undefined);
  // issueDate is the UTC date of validFrom and issuanceDate, at any instant of that day.
  assert.equal(
    licenceDateProblem({
      ...example,
      validFrom: '2026-11-17T23:59:59Z',
      issuanceDate: '2026-11-17T23:59:59Z',
    }),
    undefined,
  );
  assert.equal(
    licenceDateProblem({ ...example, validFrom: '2026-11-18T00:00:00Z' }),
    'issueDate is not the date of validFrom',
  );
  // 00:30 in Bratislava is still the previous day in UTC.
  assert.equal(
    licenceDateProblem({ ...example, issuanceDate: '2026-11-17T00:30:00+01:00' }),
    'issueDate is not the date of issuanceDate',
  );
  assert.equal(
    licenceDateProblem(withSubject({ examDate: '2026-11-18' })),
    'examDate is after issueDate',
  );
  assert.equal(licenceDateProblem(withSubject({ examDate: '2026-11-17' })), undefined);
  assert.equal(
    licenceDateProblem(withSubject({ trainingEnd: '2026-11-18' })),
    'trainingEnd is after issueDate',
  );
  assert.equal(
    licenceDateProblem(withSubject({ trainingStart: '2026-11-08' })),
    'trainingEnd is before trainingStart',
  );
  // Only what the holder disclosed is compared.
  const { issueDate: _issue, ...withheld } = example.credentialSubject;
  assert.equal(
    licenceDateProblem({
      ...example,
      validFrom: '2027-01-01T00:00:00Z',
      credentialSubject: { ...withheld, examDate: '2027-02-01' },
    }),
    undefined,
  );
});

test('a licence names the schemas its own schema includes', () => {
  const licence = registrySchemaFiles.cybersecurityManagerLicence;
  const address = (id: string) => 'https://tsr.example/v3/schemas/' + id;
  const named = [
    address('zPlrCybersecurityManagerV4'),
    address(ledgerStatusEntrySchemaId),
    address(ebsiSchemaIds.issuanceCertificate),
  ];
  assert.deepEqual(unnamedSchemas(licence, named), []);
  // The example names them by EBSI URIs.
  assert.deepEqual(
    unnamedSchemas(
      licence,
      example.credentialSchema.map((schema: { id: string }) => schema.id),
    ),
    [],
  );
  assert.deepEqual(unnamedSchemas(licence, named.slice(0, 2)), [ebsiSchemaIds.issuanceCertificate]);
  assert.deepEqual(unnamedSchemas(licence, [named[0], named[2], address('zOther')]), [
    ledgerStatusEntrySchemaId,
  ]);
  // EBSI's Verifiable Attestation, which every schema extends, is not named; a schema that
  // includes nothing else needs nothing named.
  assert.deepEqual(unnamedSchemas({ type: 'object' }, [named[0]]), []);
});

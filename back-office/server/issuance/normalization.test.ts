import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { normalizeClaims, IssuanceError } from './claims.ts';
import { issuanceInput, IssuanceInputError } from './input.ts';
import { registeredValidity } from './validity.ts';
import { claimCompatibilityCases, issuanceInputCases } from './fixtures/compatibility-cases.ts';
import type { SchemaField } from '../schemas/types.ts';

test('Unicode claim/date/integer normalization and complete request refusals retain the accepted contract', async () => {
  const expected = JSON.parse(
    await readFile(new URL('./fixtures/normalization.json', import.meta.url), 'utf8'),
  );
  const claims = claimCompatibilityCases.map((item) => {
    try {
      return {
        claims: normalizeClaims({ value: item.value }, [
          { key: 'value', kind: item.kind, required: true, default: '' } as SchemaField,
        ]),
      };
    } catch (error) {
      if (error instanceof IssuanceError)
        return { missing: error.body.missing, invalid: error.body.invalid };
      throw error;
    }
  });
  const inputs = issuanceInputCases.map((item) => {
    try {
      const value = issuanceInput(item);
      return {
        ...value,
        valid_from: value.valid_from?.toISOString().replace('.000Z', '+00:00') ?? null,
        valid_until: value.valid_until?.toISOString().replace('.000Z', '+00:00') ?? null,
      };
    } catch (error) {
      if (error instanceof IssuanceInputError) return { errors: error.body };
      throw error;
    }
  });
  assert.deepEqual(claims, expected.claims);
  assert.deepEqual(inputs, expected.inputs);
});

test('a licence is not granted before its examination', () => {
  const fields = ['examDate', 'issueDate'].map(
    (key) => ({ key, kind: 'date', required: true, default: '' }) as SchemaField,
  );
  const granted = { examDate: '2026-11-14', issueDate: '2026-11-17' };
  assert.deepEqual(normalizeClaims(granted, fields), granted);
  assert.deepEqual(normalizeClaims({ ...granted, examDate: '2026-11-17' }, fields), {
    ...granted,
    examDate: '2026-11-17',
  });
  assert.throws(
    () => normalizeClaims({ ...granted, examDate: '2026-11-18' }, fields),
    (error) => error instanceof IssuanceError && error.body.invalid?.[0] === 'examDate',
  );
});

test("a licence's training details come with the training's name, in order", () => {
  const field = (key: string, kind = 'date', extra = {}) =>
    ({ key, kind, required: false, default: '', ...extra }) as SchemaField;
  const fields = [
    field('trainingName', 'text'),
    field('trainingStart', 'date', { requires: ['trainingName'] }),
    field('trainingEnd', 'date', { requires: ['trainingName'] }),
    field('trainingDays', 'integer', { requires: ['trainingName'] }),
    field('issueDate'),
  ];
  const refusal = (claims: Record<string, unknown>) => {
    try {
      normalizeClaims(claims, fields);
    } catch (error) {
      if (error instanceof IssuanceError) return error.body;
      throw error;
    }
    return undefined;
  };
  assert.deepEqual(refusal({ trainingDays: 5, trainingEnd: '2026-11-07' }), {
    reason: 'InvalidClaims',
    detail: 'The certificate does not fit the certificate scheme.',
    missing: ['trainingName'],
    invalid: [],
  });
  assert.equal(refusal({ trainingName: 'Course', trainingDays: 5 }), undefined);
  assert.equal(refusal({ issueDate: '2026-11-17' }), undefined);
  // Each pair of dates is checked on its own, whichever others are given.
  assert.deepEqual(
    refusal({ trainingName: 'Course', trainingStart: '2026-11-08', trainingEnd: '2026-11-07' })
      ?.invalid,
    ['trainingEnd'],
  );
  assert.deepEqual(
    refusal({ trainingName: 'Course', trainingEnd: '2026-11-18', issueDate: '2026-11-17' })
      ?.invalid,
    ['issueDate'],
  );
});

test('a value the schema fixes is the only one accepted, and the form need not send it', () => {
  const fields = [
    {
      key: 'role',
      kind: 'text',
      required: true,
      default: 'Cybersecurity Manager',
      fixed: true,
    } as SchemaField,
  ];
  assert.deepEqual(normalizeClaims({ licenceNumber: '1' }, fields), {
    licenceNumber: '1',
    role: 'Cybersecurity Manager',
  });
  assert.deepEqual(normalizeClaims({ role: ' Cybersecurity Manager ' }, fields), {
    role: 'Cybersecurity Manager',
  });
  assert.throws(
    () => normalizeClaims({ role: 'Manager' }, fields),
    (error) => error instanceof IssuanceError && error.body.invalid?.[0] === 'role',
  );
});

test('a licence is valid from the start of its date of issue, in UTC, for three years', () => {
  const none = { valid_from: null, valid_until: null };
  const now = Date.parse('2026-12-04T10:00:00Z');
  assert.deepEqual(registeredValidity({ issueDate: '2026-11-17' }, none, now), {
    valid_from: new Date('2026-11-17T00:00:00Z'),
    valid_until: new Date('2029-11-17T00:00:00Z'),
  });
  // An instant of that day, or an end of the issuer's own.
  const from = new Date('2026-11-17T09:30:00Z');
  const until = new Date('2027-11-17T00:00:00Z');
  assert.deepEqual(
    registeredValidity({ issueDate: '2026-11-17' }, { valid_from: from, valid_until: until }, now),
    { valid_from: from, valid_until: until },
  );
  assert.deepEqual(
    registeredValidity({ issueDate: '2026-11-17' }, { valid_from: from, valid_until: null }, now)
      .valid_until,
    new Date('2029-11-17T09:30:00Z'),
  );
  assert.throws(
    () =>
      registeredValidity(
        { issueDate: '2026-11-17' },
        { valid_from: new Date('2026-11-16T23:00:00Z'), valid_until: null },
        now,
      ),
    (error) => error instanceof IssuanceInputError && 'valid_from' in error.body,
  );
  assert.throws(
    () =>
      registeredValidity(
        { issueDate: '2026-11-17' },
        { valid_from: null, valid_until: new Date('2026-11-16T00:00:00Z') },
        now,
      ),
    (error) => error instanceof IssuanceInputError && 'non_field_errors' in error.body,
  );
  // A licence that would already have expired is not registered.
  assert.throws(
    () => registeredValidity({ issueDate: '2023-11-17' }, none, now),
    (error) => error instanceof IssuanceError && error.body.invalid?.[0] === 'issueDate',
  );
  // Without a date of issue the issuer's dates stay as they are; signing fills in the rest.
  assert.deepEqual(registeredValidity({ holderName: 'Ada' }, none, now), none);
});

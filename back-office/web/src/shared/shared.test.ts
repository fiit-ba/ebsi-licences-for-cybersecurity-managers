// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The console's shared wording: licence fields, status-change reasons and the reasons an
// organization's accreditation is revoked.
import { describe, expect, it } from 'vitest';
import { setLang } from './i18n/index.ts';
import {
  fieldHint,
  fieldLabel,
  fieldValue,
  inFieldOrder,
  inLang,
  learnLabels,
} from './licences/fields.ts';
import {
  ORGANIZATION_REVOCATION_REASONS,
  revocationReasonLabel,
} from './organizationRevocation.ts';
import { REASONS_FOR, reasonLabel } from './statusReasons.ts';

describe('licence fields', () => {
  it('are named in the language chosen, falling back to Slovak and then to their key', () => {
    expect(inLang({ sk: 'Rola', en: 'Role' })).toBe('Rola');
    setLang('en');
    expect(inLang({ sk: 'Rola', en: 'Role' })).toBe('Role');
    expect(inLang({ sk: 'Rola' })).toBe('Rola');
    expect(inLang(null)).toBe('');
    expect(fieldLabel('holderBirthDate')).toBe('holder Birth Date');
    expect(fieldHint({ key: 'x', hint: { en: 'A hint' } })).toBe('A hint');
    expect(fieldHint()).toBe('');
  });

  it('are named and ordered as the schemas taught, each schema version included', () => {
    learnLabels([
      { fields: [{ key: 'zeta', label: { sk: 'Zeta' } }, { key: 'alpha' }] },
      {
        versions: [
          {
            fields: [
              { key: 'alpha', label: { sk: 'Alfa' } },
              { key: 'zeta', label: { sk: 'Iné' } },
            ],
          },
        ],
      },
      { versions: null, fields: null },
    ]);
    learnLabels(null);
    expect(fieldLabel('zeta')).toBe('Zeta');
    expect(fieldLabel('alpha')).toBe('Alfa');
    expect(fieldLabel('alpha', { key: 'alpha', label: { sk: 'Vlastné' } })).toBe('Vlastné');
    expect(
      inFieldOrder([
        ['unknown', 1],
        ['alpha', 2],
        ['zeta', 3],
      ]).map(([key]) => key),
    ).toEqual(['zeta', 'alpha', 'unknown']);
  });

  it('show dates as dates and anything else as text', () => {
    expect(fieldValue('2026-10-03')).toBe(new Date('2026-10-03').toLocaleDateString('sk-SK'));
    expect(fieldValue({ a: 1 })).toBe('{"a":1}');
    expect(fieldValue(7)).toBe('7');
    expect(fieldValue('text')).toBe('text');
  });
});

describe('reasons', () => {
  it('name each status-change reason, and keep a code they do not know', () => {
    for (const code of new Set(Object.values(REASONS_FOR).flat())) {
      expect(reasonLabel(code)).not.toBe(code);
    }
    expect(reasonLabel('issuer_revoked')).toBe('akreditácia TI, ktorý ho vydal, bola odňatá');
    expect(reasonLabel('new_reason')).toBe('new_reason');
    expect(REASONS_FOR.emergency).toBe(REASONS_FOR.suspend);
  });

  it('name each reason an accreditation is revoked for', () => {
    for (const code of ORGANIZATION_REVOCATION_REASONS) {
      expect(revocationReasonLabel(code)).not.toBe(code);
    }
    expect(revocationReasonLabel('new_reason')).toBe('new_reason');
  });
});

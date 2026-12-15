// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// How the governance screens word the contract: roles, rules, proposals, rule changes and
// the contract's and back-office's refusals.
import { describe, expect, it, vi } from 'vitest';
import {
  explainVoteError,
  loosenReason,
  proposalStateLabel,
  rolesIn,
  saltBytes32,
  sharedKeyText,
} from '../../blockchain/governance.ts';
import {
  accreditationLossText,
  actionLabel,
  adminDoneMessage,
  doneMessage,
  endedEarly,
  kindLabel,
  lifetimeNote,
  loosensRule,
  policyText,
  quorumHolds,
  roleName,
  roleOfSigner,
  same,
  short,
  tiKey,
  vetoRefusal,
} from './governanceFormat.ts';
import { changeFrom, formFor, verdictNotice } from './rules/ruleChange.ts';

const policy = { threshold: 2, requiredRoles: ['A'], vetoRoles: ['C'], timelock: 86400 };
const info = {
  signers: [
    { address: '0xAAAA000000000000000000000000000000000001', role: 'A' },
    { address: '0xBBBB000000000000000000000000000000000002', role: 'B', live: false },
  ],
  cosignerKeys: [{ address: '0xCCCC000000000000000000000000000000000003', role: 'C' }],
  policies: { revoke: policy, suspend: { ...policy, timelock: 0 } },
  proposalTtl: 7 * 86400,
};

describe('the wording of roles, actions and messages', () => {
  it('names roles, actions, kinds and what a vote did', () => {
    expect(roleName('C')).toBe('orgán dohľadu');
    expect(roleName('D')).toBeUndefined();
    expect(tiKey({ did: 'did:ebsi:z1' })).toBe('|did:ebsi:z1');
    expect(tiKey({ did: 'did:ebsi:z1', contract: '0x1' })).toBe('0x1|did:ebsi:z1');
    expect(actionLabel('revoke')).toBe('odňatie');
    expect(actionLabel('other')).toBe('other');
    expect(kindLabel('admin')).toBe('zmena pravidiel');
    expect(kindLabel('suspend')).toBe('pozastavenie');
    expect(doneMessage('expire')).toBe('Návrh je uvoľnený; licenciu je možné navrhnúť znova.');
    expect(adminDoneMessage('propose')).toBe('Zmena pravidiel je navrhnutá.');
    expect(adminDoneMessage('sign', { executed: true })).toMatch(/zmena pravidiel platí/);
    expect(adminDoneMessage('sign', { executed: false, executableAt: 0 })).toMatch(
      /vykonať ju treba po/,
    );
    expect(proposalStateLabel('EXECUTED')).toBe('vykonaný');
    expect(proposalStateLabel('ODD')).toBe('ODD');
  });

  it('compares and shortens addresses, and finds whose they are', () => {
    expect(same('0xAb', '0xaB')).toBe(true);
    expect(same('', '')).toBe(false);
    expect(short('0x1234567890abcdef')).toBe('0x1234…cdef');
    expect(roleOfSigner(info, '0xaaaa000000000000000000000000000000000001')).toBe('A');
    expect(roleOfSigner(info, info.signers[1].address)).toBeUndefined();
    expect(roleOfSigner(info, info.cosignerKeys[0].address)).toBe('C');
    expect(roleOfSigner(null, '0x1')).toBeUndefined();
  });

  it('says when a quorum holds', () => {
    expect(quorumHolds({ rolesSigned: ['A', 'B'] }, policy)).toBe(true);
    expect(quorumHolds({ rolesSigned: ['B', 'C'] }, policy)).toBe(false);
    expect(quorumHolds({ rolesSigned: ['A'] }, policy)).toBe(false);
    expect(quorumHolds({ rolesSigned: [] }, undefined)).toBe(true);
  });

  it.each([
    ['tao', /TAO tejto TI stratil akreditáciu/],
    ['withdrawn', /TI bola odňatá akreditácia/],
    ['ended', /Keď ju TAO predĺži, všetko pokračuje./],
    [null, /Kontrakt TI teraz nepovažuje za akreditovanú./],
  ])('explains a lost accreditation (%s)', (loss, text) => {
    expect(accreditationLossText(loss)).toMatch(text);
  });

  it('words a rule', () => {
    expect(policyText(policy, 3)).toBe('2 z 3 rolí · vrátane A · veto C · časový zámok 24 h');
    expect(policyText({ threshold: 2, requiredRoles: [], timelock: 0 }, 2)).toBe(
      '2 z 2 rolí · bez časového zámku',
    );
  });

  it('says when a role may not veto', () => {
    const p = { proposer: info.signers[0].address, state: 'PROPOSED' };
    expect(vetoRefusal(policy, 'B', p, '0x9')).toBe(
      'Rola B nemá podľa pravidla právo veta; stiahnuť návrh môže len kľúč, ktorý ho otvoril.',
    );
    expect(vetoRefusal(policy, ['B'], p, '0x9', info)).toMatch(/Rola B/);
    expect(vetoRefusal(policy, 'C', p, '0x9')).toBe('');
    expect(vetoRefusal(policy, 'B', p, info.signers[0].address)).toBe('');
    expect(vetoRefusal(policy, 'B', { ...p, state: 'APPROVED' }, '0x9')).toBe('');
    expect(vetoRefusal(policy, 'B', { ...p, proposer: '0x7' }, '0x9', info)).toBe('');
    expect(vetoRefusal(undefined, 'B', p, '0x9')).toBe('');
    expect(vetoRefusal(policy, '', p, '0x9')).toBe('');
  });

  it('says when a rule change loosens the rule', () => {
    const change = {
      action: 'set_policy',
      kind: 'revoke',
      threshold: 2,
      required_roles: ['A'],
      veto_roles: ['C'],
      timelock: 86400,
    };
    expect(loosensRule(change, info)).toBe(false);
    expect(loosensRule({ ...change, threshold: 1 }, info)).toBe(true);
    expect(loosensRule({ ...change, required_roles: [] }, info)).toBe(true);
    expect(loosensRule({ ...change, veto_roles: [] }, info)).toBe(true);
    expect(loosensRule({ ...change, timelock: 1 }, info)).toBe(true);
    expect(loosensRule({ ...change, kind: 'reinstate' }, info)).toBe(false);
    expect(loosensRule({ action: 'add_signer' }, info)).toBe(false);
  });

  it('tells how long a proposal stays open', () => {
    const now = 1_000_000;
    expect(endedEarly({ state: 'EXPIRED', expiresAt: now + 10 }, now)).toBe(true);
    expect(endedEarly({ state: 'EXPIRED', expiresAt: 0 }, now)).toBe(false);
    expect(lifetimeNote({ state: 'EXPIRED', expiresAt: now + 10 }, 0, now)!.text).toBe(
      'ukončený pred lehotou',
    );
    expect(lifetimeNote({ state: 'EXECUTED', expiresAt: now + 10 }, 0, now)).toBeNull();
    expect(lifetimeNote({ state: 'PROPOSED', expiresAt: 0 }, 0, now)).toBeNull();
    const soon = lifetimeNote(
      { state: 'PROPOSED', proposedAt: now, expiresAt: now + 100 },
      3600,
      now,
    )!;
    expect(soon.text).toMatch(/^platný do/);
    expect(soon.soon).toBe(true);
    expect(soon.title).toMatch(/čoskoro uplynie/);
    const extended = lifetimeNote(
      { state: 'APPROVED', proposedAt: now, expiresAt: now + 5 * 86400 },
      86400,
      now,
    )!;
    expect(extended.text).toMatch(/^predĺžený do/);
    expect(extended.title).toMatch(/aspoň deň po tom/);
    expect(
      lifetimeNote(
        { state: 'PROPOSED', proposedAt: now, expiresAt: now + 5 * 86400 },
        86400 * 7,
        now,
      )!.title,
    ).toBe('');
  });
});

describe('a rule change', () => {
  const base = formFor('set_policy', info);

  it('starts from the rule as it is', () => {
    expect(base).toMatchObject({
      kind: 'revoke',
      threshold: '2',
      required: ['A'],
      veto: ['C'],
      timelockHours: '24',
      ttlDays: '7',
    });
    expect(formFor('set_policy', info, 'suspend').timelockHours).toBe('0');
  });

  it.each([
    [{ ...base, threshold: '' }, 'Doplňte prah a časový zámok.'],
    [{ ...base, timelockHours: '' }, 'Doplňte prah a časový zámok.'],
    [{ ...base, veto: [] }, 'Zvoľte aspoň jednu rolu s právom veta.'],
    [{ ...base, action: 'add_signer', subject: 'nope' }, 'Zadajte adresu nového kľúča.'],
    [{ ...base, action: 'remove_signer' }, 'Zvoľte kľúč.'],
    [{ ...base, action: 'replace_signer' }, 'Zvoľte kľúč, ktorý sa vymení.'],
    [
      { ...base, action: 'replace_signer', subject: '0x1', replacement: 'x' },
      'Zadajte adresu nového kľúča.',
    ],
    [{ ...base, action: 'set_proposal_ttl', ttlDays: '' }, 'Zadajte platnosť v dňoch.'],
    [{ ...base, action: 'other' }, ''],
  ])('says what is missing (%#)', (form, missing) => {
    expect(changeFrom(form)).toEqual({ missing });
  });

  it('is built from a complete form', () => {
    const key = '0x' + 'ab'.repeat(20);
    expect(
      changeFrom({ ...base, required: ['B', 'A'], veto: ['C', 'A'], timelockHours: '1.5' }).change,
    ).toEqual({
      action: 'set_policy',
      kind: 'revoke',
      threshold: 2,
      required_roles: ['A', 'B'],
      veto_roles: ['A', 'C'],
      timelock: 5400,
    });
    expect(
      changeFrom({ ...base, action: 'add_signer', subject: ` ${key} `, signerRole: 'B' }).change,
    ).toEqual({
      action: 'add_signer',
      subject: key,
      signer_role: 'B',
    });
    expect(changeFrom({ ...base, action: 'remove_signer', subject: key }).change).toEqual({
      action: 'remove_signer',
      subject: key,
    });
    expect(
      changeFrom({ ...base, action: 'replace_signer', subject: key, replacement: ` ${key} ` })
        .change,
    ).toEqual({
      action: 'replace_signer',
      subject: key,
      replacement: key,
    });
    expect(changeFrom({ ...base, action: 'set_proposal_ttl', ttlDays: '3' }).change).toEqual({
      action: 'set_proposal_ttl',
      ttl: 259200,
    });
  });

  it('is judged before it is proposed', () => {
    expect(verdictNotice(null)).toBeNull();
    expect(verdictNotice({ error: 'Down.' })).toEqual({ tone: 'err', text: 'Down.' });
    expect(verdictNotice({ allowed: true })).toEqual({
      tone: 'ok',
      text: 'Certifikačný orgán môže túto zmenu navrhnúť sám.',
    });
    expect(verdictNotice({ allowed: true, loosens: ['LowerThreshold', 'Odd'] })!.text).toMatch(
      /\(nižší prah uvoľňuje multisig; Odd\)/,
    );
    expect(verdictNotice({ allowed: false, reason: 'NoChange' })).toEqual({
      tone: 'info',
      text: 'Pravidlo už má túto hodnotu.',
    });
    expect(verdictNotice({ allowed: false, reason: 'ThresholdTooLow' })!.tone).toBe('err');
    expect(verdictNotice({ allowed: false, reason: 'Unknown', detail: 'Because.' })).toEqual({
      tone: 'err',
      text: 'Because.',
    });
  });
});

describe('the contract’s and the back-office’s refusals', () => {
  it('are explained', () => {
    expect(explainVoteError({ reason: 'FourEyes' })).toMatch(/štvor-oký princíp/);
    expect(explainVoteError({ reason: 'Nope', status: 502 })).toMatch(/nedostupný/);
    expect(explainVoteError({ revert: { name: 'AlreadySigned' } })).toBe(
      'Tento signatár už návrh podpísal.',
    );
    expect(explainVoteError({ code: 'BAD_DATA' })).toMatch(/Na zadanej adrese nie je kontrakt/);
    expect(explainVoteError({ shortMessage: 'short', message: 'long' })).toBe('short');
    expect(explainVoteError({ message: 'long' })).toBe('long');
    expect(explainVoteError('plain')).toBe('plain');
    expect(
      explainVoteError({
        reason: 'CosignerSharesSignerKey',
        payload: { shared_keys: [{ cosigner: 'did:ebsi:zA', role: 'C', key: '0xK' }] },
      }),
    ).toMatch(/uvádza kľúč 0xK.*Potom zmenu navrhnite znova\./);
    expect(explainVoteError({ reason: 'CosignerSharesSignerKey', payload: {} })).toMatch(
      /Kľúč nemôže byť zároveň/,
    );
  });

  it('name what loosens a rule', () => {
    for (const code of [
      'DroppedRole',
      'ShorterTimelock',
      'DroppedVeto',
      'Unanimity',
      'NewSigner',
      'RemovedSigner',
      'SupervisorKey',
    ])
      expect(loosenReason(code)).not.toBe(code);
    expect(sharedKeyText({ cosigner: 'd', role: 'C', key: 'k', throughController: 'c' })).toMatch(
      /revokeController/,
    );
  });
});

describe('the contract’s values', () => {
  it('turn a role mask into role letters, and check a salt', () => {
    expect(rolesIn(0b101)).toEqual(['A', 'C']);
    expect(rolesIn(0)).toEqual([]);
    expect(saltBytes32('0x' + 'AB'.repeat(32))).toBe('0x' + 'ab'.repeat(32));
    expect(() => saltBytes32('12')).toThrow('Soľ má 64 hex znakov (32 bajtov).');
  });

  it('link an address to the block explorer when one is set', async () => {
    vi.stubEnv('VITE_LEDGER_EXPLORER', 'https://explorer.example/');
    vi.resetModules();
    const { explorerUrl } = await import('../../blockchain/governance.ts');
    expect(explorerUrl('0x1')).toBe('https://explorer.example/address/0x1?tab=txs');
    expect(explorerUrl('')).toBe('');
    vi.unstubAllEnvs();
  });
});

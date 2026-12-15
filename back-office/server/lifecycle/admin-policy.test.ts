// The rule changes a TI's keys may propose on its governance contract: the console's input read
// into a change, and the change weighed against the contract's rules and the installation's
// bounds, refused or flagged as one that loosens the rules.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { IssuanceError } from '../issuance/claims.ts';
import {
  adminChange,
  assessAdminChange,
  governanceBounds,
  type AdminChange,
  type GovernanceConfiguration,
  type GovernancePolicy,
} from './admin-policy.ts';

const A = '0x' + 'a'.repeat(40);
const B = '0x' + 'b'.repeat(40);
const C = '0x' + 'c'.repeat(40);
const D = '0x' + 'd'.repeat(40);

const policy = (
  threshold: number,
  requiredRoles: string[],
  vetoRoles: string[],
  timelock: number,
): GovernancePolicy => ({ threshold, requiredRoles, vetoRoles, timelock });

/**
 * A TI with keys A and B, the supervisor as cosigner C, and the usual rules.
 * @param extra - Fields that differ.
 * @returns The configuration as the contract reads.
 */
function config(extra: Partial<GovernanceConfiguration> = {}): GovernanceConfiguration {
  return {
    signers: [
      { address: A, role: 'A', live: true },
      { address: B, role: 'B', live: true },
    ],
    cosignerRoles: ['C'],
    policies: {
      suspend: policy(2, [], ['C'], 0),
      revoke: policy(2, ['A'], ['A', 'B', 'C'], 86400),
      reinstate: policy(2, [], ['C'], 0),
      admin: policy(2, ['A'], ['A', 'B', 'C'], 86400),
    },
    rolesPresent: ['A', 'B', 'C'],
    proposalTtl: 7 * 86400,
    version: 1,
    ...extra,
  };
}

/**
 * Whether a function refuses with a reason.
 * @param run - What to run.
 * @param reason - The refusal's code.
 * @param status - The HTTP status it answers with.
 * @returns Nothing; the assertion fails otherwise.
 */
function refuses(run: () => unknown, reason: string, status = 403) {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof IssuanceError);
    assert.equal(error.body.reason, reason);
    assert.equal(error.status, status);
    return true;
  });
}

const revoke = (extra: Record<string, unknown> = {}) =>
  adminChange({
    action: 'set_policy',
    kind: 'revoke',
    threshold: 2,
    required_roles: ['A'],
    veto_roles: ['A', 'B', 'C'],
    timelock: 86400,
    ...extra,
  });

describe('a rule change from the console', () => {
  test('is read field by field, its roles unique and sorted', () => {
    assert.deepEqual(revoke({ threshold: '3', required_roles: ['B', 'A', 'B'] }), {
      action: 'set_policy',
      kind: 'revoke',
      threshold: 3,
      required_roles: ['A', 'B'],
      veto_roles: ['A', 'B', 'C'],
      timelock: 86400,
    });
    assert.deepEqual(revoke({ required_roles: undefined }), {
      action: 'set_policy',
      kind: 'revoke',
      threshold: 2,
      required_roles: [],
      veto_roles: ['A', 'B', 'C'],
      timelock: 86400,
    });
    assert.deepEqual(adminChange({ action: 'add_signer', subject: D, role: 'B' }), {
      action: 'add_signer',
      subject: D,
      role: 'B',
    });
    assert.deepEqual(adminChange({ action: 'add_signer', subject: D, signer_role: 'A' }), {
      action: 'add_signer',
      subject: D,
      role: 'A',
    });
    assert.deepEqual(adminChange({ action: 'remove_signer', subject: B }), {
      action: 'remove_signer',
      subject: B,
    });
    assert.deepEqual(adminChange({ action: 'replace_signer', subject: B, replacement: D }), {
      action: 'replace_signer',
      subject: B,
      replacement: D,
    });
    assert.deepEqual(adminChange({ action: 'set_proposal_ttl', ttl: 86400 }), {
      action: 'set_proposal_ttl',
      ttl: 86400,
    });
  });

  test('is refused when a field is malformed', () => {
    for (const input of [
      { threshold: 9 },
      { threshold: -1 },
      { threshold: '2.5' },
      { kind: 'other' },
      { required_roles: 'A' },
      { veto_roles: ['Z'] },
    ])
      refuses(() => revoke(input), 'InvalidFields', 400);
    refuses(
      () => adminChange({ action: 'add_signer', subject: D, role: 'Z' }),
      'InvalidFields',
      400,
    );
    refuses(() => adminChange({ action: 'remove_signer', subject: '0x12' }), 'InvalidFields', 400);
    refuses(() => adminChange({ action: 'rename' }), 'InvalidFields', 400);
  });
});

describe('a change of a rule', () => {
  const assess = (change: AdminChange, extra: Partial<GovernanceConfiguration> = {}) =>
    assessAdminChange(change, config(extra), governanceBounds({}));

  test('that tightens it needs no supervisor', () => {
    assert.deepEqual(assess(revoke({ required_roles: ['A', 'B'] })), []);
  });

  test('that loosens it says how', () => {
    const codes = (change: AdminChange) => assess(change).map((reason) => reason.code);
    // The admin rule may only loosen as far as it still covers the status decisions.
    assert.deepEqual(
      codes(
        adminChange({
          action: 'set_policy',
          kind: 'suspend',
          threshold: 2,
          required_roles: [],
          veto_roles: ['A'],
          timelock: 0,
        }),
      ),
      ['DroppedVeto'],
    );
    assert.deepEqual(codes(revoke({ required_roles: [], veto_roles: ['A', 'B', 'C'] })), [
      'DroppedRole',
    ]);
    assert.deepEqual(codes(revoke({ threshold: 3 })), ['Unanimity']);
    const lower = assessAdminChange(
      revoke({ threshold: 2 }),
      config({
        policies: { ...config().policies, revoke: policy(3, ['A'], ['A', 'B', 'C'], 172800) },
      }),
      governanceBounds({}),
    );
    assert.deepEqual(
      lower.map((reason) => reason.code),
      ['LowerThreshold', 'ShorterTimelock'],
    );
  });

  test('is refused when it breaks what the contract demands of a rule', () => {
    refuses(() => assess(revoke({ threshold: 1 })), 'ThresholdTooLow');
    refuses(
      () => assess(revoke({ threshold: 2 }), { cosignerRoles: ['C', 'D'] }),
      'CosignersMeetAQuorum',
    );
    refuses(() => assess(revoke({ threshold: 4 })), 'InvalidThreshold');
    refuses(() => assess(revoke({ required_roles: ['D'] })), 'RoleWithoutKey');
    refuses(() => assess(revoke({ required_roles: ['A', 'B', 'C'] })), 'InvalidPolicy');
    refuses(() => assess(revoke({ veto_roles: ['D'] })), 'NoVetoRole');
    refuses(() => assess(revoke({ timelock: 60 })), 'TimelockOutOfRange');
    refuses(() => assess(revoke()), 'NoChange');
    // A revocation that waits longer than a rule change could be undone by one first.
    refuses(() => assess(revoke({ timelock: 172800 })), 'AdminPolicyTooWeak');
    refuses(
      () => assess({ ...revoke(), kind: 'other' } as unknown as AdminChange),
      'UnsupportedChange',
    );
  });
});

describe('a change of how long proposals stay open', () => {
  const ttl = (seconds: number) =>
    assessAdminChange(
      adminChange({ action: 'set_proposal_ttl', ttl: seconds }),
      config(),
      governanceBounds({}),
    );

  test('is taken within the bounds', () => {
    assert.deepEqual(ttl(10 * 86400), []);
  });

  test('is refused outside the bounds, or when it changes nothing', () => {
    refuses(() => ttl(60), 'TtlOutOfRange');
    refuses(() => ttl(7 * 86400), 'NoChange');
  });
});

describe('a change of the keys', () => {
  const assess = (input: Record<string, unknown>, extra: Partial<GovernanceConfiguration> = {}) =>
    assessAdminChange(adminChange(input), config(extra), governanceBounds({}));

  test('adding a key is a new way to reach quorum', () => {
    assert.deepEqual(
      assess({ action: 'add_signer', subject: D, role: 'B' }).map((reason) => reason.code),
      ['NewSigner'],
    );
    refuses(
      () =>
        assess({ action: 'add_signer', subject: A.toUpperCase().replace('0X', '0x'), role: 'B' }),
      'DuplicateSigner',
    );
    refuses(
      () => assess({ action: 'add_signer', subject: D, role: 'C' }),
      'CosignerHoldsSignerRole',
    );
    refuses(
      () =>
        assessAdminChange(
          { action: 'add_signer', subject: D, role: 'Z' },
          config(),
          governanceBounds({}),
        ),
      'InvalidRole',
    );
  });

  test('replacing a key needs a new one', () => {
    assert.deepEqual(assess({ action: 'replace_signer', subject: B, replacement: D }), []);
    refuses(
      () => assess({ action: 'replace_signer', subject: B, replacement: A }),
      'DuplicateSigner',
    );
    refuses(
      () =>
        assess({
          action: 'replace_signer',
          subject: B,
          replacement: '0x0000000000000000000000000000000000000000',
        }),
      'DuplicateSigner',
    );
    refuses(
      () => assess({ action: 'replace_signer', subject: D, replacement: C }),
      'InvalidSigner',
    );
    // The supervisory authority's own key, where it is one of the TI's signers.
    const supervised = { signers: [...config().signers, { address: C, role: 'C', live: true }] };
    assert.deepEqual(
      assess({ action: 'replace_signer', subject: C, replacement: D }, supervised).map(
        (reason) => reason.code,
      ),
      ['SupervisorKey'],
    );
  });

  test('removing a key must leave every rule one the remaining keys can meet', () => {
    const three = {
      signers: [...config().signers, { address: D, role: 'B', live: true }],
    };
    assert.deepEqual(
      assess({ action: 'remove_signer', subject: D }, three).map((reason) => reason.code),
      ['RemovedSigner'],
    );
    refuses(() => assess({ action: 'remove_signer', subject: A }), 'Unsatisfiable');
    // A key the DID Registry no longer lists holds no role, so removing it changes none.
    assert.deepEqual(
      assess(
        { action: 'remove_signer', subject: B },
        { signers: [config().signers[0], { address: B, role: 'B', live: false }] },
      ),
      [],
    );
    refuses(
      () =>
        assess(
          { action: 'remove_signer', subject: C },
          { cosignerRoles: [], signers: [...config().signers, { address: C, role: 'C' }] },
        ),
      'SupervisorRemoval',
    );
    refuses(
      () =>
        assessAdminChange(
          { action: 'rotate', subject: A } as unknown as AdminChange,
          config(),
          governanceBounds({}),
        ),
      'UnsupportedChange',
    );
  });
});

describe('the bounds', () => {
  test('come from the environment, and refuse a range that is not one', () => {
    assert.deepEqual(
      governanceBounds({ PLR_GOVERNANCE_TTL_MIN_SECONDS: '3600' }).ttl,
      [3600, 7776000],
    );
    assert.throws(
      () =>
        governanceBounds({
          PLR_GOVERNANCE_TIMELOCK_MIN_SECONDS: '9',
          PLR_GOVERNANCE_TIMELOCK_MAX_SECONDS: '3',
        }),
      /Invalid governance policy bounds/,
    );
  });
});

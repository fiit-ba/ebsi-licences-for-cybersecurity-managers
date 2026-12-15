// A TI's governance rules, read from the contracts' configuration files and checked the way the
// contract's addTi checks them, so a configuration it would refuse fails at startup.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkTiRules, pilotRules, tiRules, type TiRules } from './ti-governance.ts';

const directory = mkdtempSync(join(tmpdir(), 'ti-rules-'));
after(() => rmSync(directory, { recursive: true, force: true }));

/**
 * The pilot rules with some changed.
 * @param change - What to change in a copy of them.
 * @returns The changed copy.
 */
function rules(change: (copy: TiRules) => void): TiRules {
  const copy = structuredClone(pilotRules);
  change(copy);
  return copy;
}

/**
 * A configuration file holding the given text.
 * @param content - The file's content, as JSON or raw text.
 * @returns The file's path.
 */
function file(content: unknown) {
  const path = join(directory, `${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
  return path;
}

describe('a TI’s rules', () => {
  test('are the pilot’s unless a file names others', () => {
    assert.equal(tiRules(), pilotRules);
  });

  test('are read from the contracts’ own configuration files', () => {
    for (const name of ['pilot', 'production']) {
      const path = fileURLToPath(
        new URL(`../../../contracts/config/${name}.json`, import.meta.url),
      );
      assert.ok(Number.isSafeInteger(tiRules(path).proposalTtl));
    }
    const policies = rules(() => {}).policies;
    // Fields a file may leave out: no required roles, no timelock.
    const sparse = file({
      policies: { ...policies, suspend: { threshold: 2, vetoRoles: ['C'] } },
      proposalTtl: pilotRules.proposalTtl,
    });
    assert.deepEqual(tiRules(sparse).policies.suspend, { threshold: 2, vetoRoles: ['C'] });
  });

  test('from a file need every policy with its veto roles, and a proposal lifetime', () => {
    const { policies, proposalTtl } = pilotRules;
    assert.throws(
      () => tiRules(file({ policies: { ...policies, revoke: undefined }, proposalTtl })),
      /names no revoke policy with veto roles/,
    );
    assert.throws(
      () => tiRules(file({ policies: { ...policies, admin: { threshold: 2 } }, proposalTtl })),
      /names no admin policy with veto roles/,
    );
    assert.throws(() => tiRules(file({ policies })), /names no proposalTtl/);
    assert.throws(() => tiRules(file('not json')));
  });

  test('are refused where the contract would refuse them', () => {
    const refused: [(copy: TiRules) => void, RegExp][] = [
      [
        (copy) => (copy.policies.suspend.threshold = 1),
        /the suspend policy needs at least 2 roles/,
      ],
      [
        (copy) => (copy.policies.revoke.threshold = 2.5),
        /the revoke policy needs at least 2 roles/,
      ],
      [
        (copy) => (copy.policies.reinstate.requiredRoles = ['A', 'B', 'C']),
        /the reinstate policy requires more roles than its threshold/,
      ],
      [(copy) => (copy.policies.revoke.timelock = -1), /the revoke timelock is out of range/],
      [(copy) => (copy.policies.admin.timelock = 7776001), /the admin timelock is out of range/],
      [(copy) => (copy.policies.revoke.timelock = 172800), /AdminPolicyTooWeak/],
      [(copy) => (copy.proposalTtl = 86400), /at least a day longer than the longest timelock/],
      [(copy) => (copy.proposalTtl = 31536001), /at most a year/],
    ];
    for (const [change, message] of refused)
      assert.throws(() => checkTiRules(rules(change), 'test rules'), message);
    assert.throws(
      () => checkTiRules(rules((copy) => (copy.policies.suspend.threshold = 1))),
      /^Error: The TI governance rules: /,
    );
  });
});

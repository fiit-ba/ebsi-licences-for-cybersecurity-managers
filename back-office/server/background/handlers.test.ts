import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { backgroundHandlers } from './handlers.ts';
import type { Domains } from '../runtime.ts';
import { ProposalPending, type BackgroundTask } from './types.ts';

test('issuer onboarding is a known identifier-only task, attributed to the TI account', async () => {
  const organization = randomUUID();
  const calls: unknown[][] = [];
  const database = {
    async query(sql: string, values: unknown[]) {
      assert.match(sql, /SELECT account_id FROM accredited_organizations/);
      assert.deepEqual(values, [organization]);
      return { rows: [{ account_id: 42 }] };
    },
  } as unknown as Pool;
  const domains = {
    organizations: { onboarding: { onboard: async (...args: unknown[]) => calls.push(args) } },
  } as unknown as Domains;
  const handle = backgroundHandlers(database, domains, undefined as never);

  await handle({ operation: 'onboard-issuer', organizationId: organization });
  assert.deepEqual(calls, [[organization, 42]]);

  // The payload stays identifier-only: the registering account is read, never carried.
  await assert.rejects(
    handle({ operation: 'onboard-issuer', organizationId: organization, actor: 7 } as never),
    /Unexpected background payload/,
  );
  await assert.rejects(
    handle({ operation: 'onboard-issuer', organizationId: 'not-a-uuid' } as BackgroundTask),
    /Invalid background identifier/,
  );
});

/** A database answering each query by the first pattern it matches, and a queue that records. */
function harness(answers: [RegExp, unknown[]][] = [], domainOverrides: Record<string, any> = {}) {
  const queries: string[] = [];
  const database = {
    async query(sql: string) {
      queries.push(sql);
      return { rows: answers.find(([pattern]) => pattern.test(sql))?.[1] ?? [] };
    },
  } as unknown as Pool;
  const added: { name: string; data: any; options: any }[] = [];
  const queue = {
    async add(name: string, data: unknown, options: any) {
      added.push({ name, data, options });
      return { id: options.jobId ?? name };
    },
  };
  const calls: string[] = [];
  const record =
    (name: string, value?: unknown) =>
    async (...args: unknown[]) => {
      calls.push([name, ...args].join(' '));
      return value;
    };
  const domains = {
    organizations: {
      onboarding: { onboard: record('onboard') },
      withdrawals: { deliver: record('withdraw') },
      accreditation: { revalidateAll: record('revalidate') },
    },
    issuer: {
      deliverRegistrations: record('registrations'),
      deliverEmergencySuspensions: record('emergency'),
      deliverApprovedCases: record('cases'),
      refreshStanding: record('refresh'),
      watchGovernance: record('watch'),
      verification: { purgeAttributes: record('purge-attributes') },
      governance: { reconcileSignatures: record('reconcile-signatures') },
    },
    timestamp: { deliver: record('timestamp') },
    passwordRecovery: { deliver: record('recovery'), purgeExpired: record('purge-recovery') },
    ...domainOverrides,
  } as unknown as Domains;
  const handle = backgroundHandlers(database, domains, queue as never);
  return { handle, queries, added, calls, domains };
}

const id = () => randomUUID();

test('a task is refused unless it is a known operation with only its identifier', async () => {
  const { handle } = harness();
  await assert.rejects(handle({ operation: 'nope' } as never), /Unknown background operation/);
  await assert.rejects(handle(undefined as never), /Unknown background operation/);
  for (const accountId of [0, -1, 1.5, '7'])
    await assert.rejects(
      handle({ operation: 'send-recovery', accountId } as never),
      /Invalid background identifier/,
    );
  await assert.rejects(
    handle({ operation: 'sweep-standing', licenceId: id() } as never),
    /Unexpected background payload/,
  );
});

test('each identifier task goes to its domain', async () => {
  const { handle, calls } = harness([[/account_id FROM accredited_organizations/, []]]);
  const [anchor, organization, other] = [id(), id(), id()];
  await handle({ operation: 'submit-timestamp', anchorId: anchor });
  await handle({ operation: 'send-recovery', accountId: 7 });
  await handle({ operation: 'withdraw-accreditation', organizationId: organization });
  await handle({ operation: 'onboard-issuer', organizationId: other });
  await handle({ operation: 'purge-presentation-attributes' });
  await handle({ operation: 'revalidate-accreditation' });
  await handle({ operation: 'watch-governance' });
  assert.deepEqual(calls, [
    `timestamp ${anchor}`,
    'recovery 7',
    `withdraw ${organization}`,
    // An organization without its account row is onboarded without one.
    `onboard ${other} `,
    'purge-attributes',
    'revalidate',
    'watch',
  ]);
});

test("a licence's standing is recorded, and a failure other than governance's is final", async () => {
  const licenceId = id();
  const { handle, calls } = harness();
  await handle({ operation: 'record-standing', licenceId });
  assert.deepEqual(calls, [`registrations ${licenceId}`, `emergency ${licenceId}`]);
  const { GovernanceUnavailable } = await import('../lifecycle/governance.ts');
  for (const [error, expected] of [
    [new GovernanceUnavailable(), GovernanceUnavailable],
    [new Error('mismatch'), /Licence standing integrity check failed/],
  ] as const) {
    const failing = harness([], {
      issuer: {
        deliverRegistrations: async () => {
          throw error;
        },
      },
    });
    await assert.rejects(failing.handle({ operation: 'record-standing', licenceId }), expected);
  }
});

test('a governance case is delivered in its phase, and the next phase queued', async () => {
  const proposalId = id();
  const row = { id: proposalId, requires_governance: true, decision: 'approved' };
  const deliver = (result: unknown, current: Record<string, unknown> = row) => {
    const phases: string[] = [];
    const h = harness(
      [
        [/SELECT \* FROM licence_status_proposals/, [current]],
        [/SELECT decision FROM licence_status_proposals/, [current]],
      ],
      {
        issuer: {
          deliverApprovedCases: async (_id: string, phase: string) => {
            phases.push(phase);
            return result;
          },
        },
      },
    );
    return { ...h, phases };
  };

  // Proposed but not signed: the signature follows.
  const proposed = deliver({ state: 'proposed', approverSigned: false });
  await proposed.handle({ operation: 'submit-governance-proposal', proposalId });
  assert.deepEqual(proposed.phases, ['propose']);
  assert.deepEqual(
    proposed.added.map((job) => job.name),
    ['submit-governance-signature'],
  );

  // Signed: reconciled when the timelock allows.
  const signed = deliver(
    { state: 'approved', executableAt: 1 },
    { ...row, onchain_proposal_id: '1' },
  );
  await signed.handle({ operation: 'submit-governance-signature', proposalId });
  assert.deepEqual(signed.phases, ['sign']);
  assert.equal(signed.added[0].name, 'reconcile-governance-proposal');
  assert.equal(signed.added[0].options.delay, 0);

  // Executed at once: reconciled.
  const executed = deliver({ state: 'executed' });
  await executed.handle({ operation: 'submit-governance-proposal', proposalId });
  assert.equal(executed.added[0].name, 'reconcile-governance-proposal');

  // Reconciled and still waiting: nothing more.
  const waiting = deliver({ state: 'proposed', approverSigned: true });
  await waiting.handle({ operation: 'reconcile-governance-proposal', proposalId });
  assert.deepEqual(waiting.phases, ['reconcile']);
  assert.deepEqual(waiting.added, []);

  // A withdrawal is delivered, and nothing follows it.
  const withdrawn = deliver({ state: 'withdrawn' }, { ...row, applied_at: new Date() });
  await withdrawn.handle({ operation: 'withdraw-governance-proposal', proposalId });
  assert.deepEqual(withdrawn.phases, ['withdraw']);
  assert.deepEqual(withdrawn.added, []);

  // No result, or a decision changed meanwhile: nothing follows.
  const nothing = deliver(undefined);
  await nothing.handle({ operation: 'submit-governance-proposal', proposalId });
  assert.deepEqual(nothing.added, []);
  const changed = deliver({ state: 'proposed', approverSigned: false });
  changed.domains.issuer!.deliverApprovedCases = (async () => ({
    state: 'proposed',
    approverSigned: false,
  })) as never;
  const reread = harness(
    [
      [/SELECT \* FROM licence_status_proposals/, [row]],
      [/SELECT decision FROM licence_status_proposals/, [{ decision: 'rejected' }]],
    ],
    {
      issuer: { deliverApprovedCases: async () => ({ state: 'proposed', approverSigned: false }) },
    },
  );
  await reread.handle({ operation: 'submit-governance-proposal', proposalId });
  assert.deepEqual(reread.added, []);
});

test('a governance case that is closed, not governed or not approved is left alone', async () => {
  const proposalId = id();
  for (const [operation, current] of [
    ['submit-governance-proposal', undefined],
    ['submit-governance-proposal', { requires_governance: false }],
    ['submit-governance-proposal', { requires_governance: true, closed_at: new Date() }],
    ['submit-governance-signature', { requires_governance: true, decision: 'pending' }],
  ] as const) {
    const h = harness([[/SELECT \* FROM licence_status_proposals/, current ? [current] : []]]);
    await h.handle({ operation, proposalId } as BackgroundTask);
    assert.deepEqual(h.calls, []);
  }
  // Without a governance domain, nothing at all.
  const none = harness([], { issuer: {} });
  await none.handle({ operation: 'submit-governance-proposal', proposalId });
  assert.equal(none.queries.length, 0);
});

test('a signature for a proposal not yet on chain waits for its proposal', async () => {
  const proposalId = id();
  const h = harness([
    [
      /SELECT \* FROM licence_status_proposals/,
      [{ requires_governance: true, decision: 'approved', onchain_proposal_id: null }],
    ],
  ]);
  await assert.rejects(
    h.handle({ operation: 'submit-governance-signature', proposalId }),
    ProposalPending,
  );
  assert.deepEqual(
    h.added.map((job) => job.name),
    ['submit-governance-proposal'],
  );
});

test('a failed governance delivery retries only when governance is unavailable', async () => {
  const { GovernanceUnavailable } = await import('../lifecycle/governance.ts');
  const proposalId = id();
  for (const [error, expected] of [
    [new GovernanceUnavailable(), GovernanceUnavailable],
    [new Error('mismatch'), /Governance decision integrity check failed/],
  ] as const) {
    const h = harness(
      [
        [
          /SELECT \* FROM licence_status_proposals/,
          [{ requires_governance: true, decision: 'approved' }],
        ],
      ],
      {
        issuer: {
          deliverApprovedCases: async () => {
            throw error;
          },
        },
      },
    );
    await assert.rejects(
      h.handle({ operation: 'submit-governance-proposal', proposalId }),
      expected,
    );
  }
});

test('the governance sweep queues each open case in its phase, and the recovery work', async () => {
  const [pending, onchain, withdrawing, account, organization] = [id(), id(), id(), 7, id()];
  const h = harness([
    [
      /FROM licence_status_proposals p/,
      [
        { id: pending },
        { id: onchain, onchain_proposal_id: '1' },
        { id: withdrawing, withdrawal_requested_at: new Date() },
      ],
    ],
    [/operator_password_resets/, [{ account_id: account }]],
    [/accreditation_withdrawals/, [{ revoked_organization_id: organization }]],
  ]);
  await h.handle({ operation: 'sweep-governance' });
  assert.deepEqual(
    h.added.map((job) => [job.name, Object.values(job.data)[1]]),
    [
      ['submit-governance-proposal', pending],
      ['reconcile-governance-proposal', onchain],
      ['withdraw-governance-proposal', withdrawing],
      ['send-recovery', account],
      ['withdraw-accreditation', organization],
    ],
  );
  assert.deepEqual(h.calls, ['purge-recovery', 'reconcile-signatures']);
  // Without governance or recovery, only the withdrawals.
  const bare = harness([[/accreditation_withdrawals/, []]], {
    issuer: undefined,
    passwordRecovery: undefined,
  });
  await bare.handle({ operation: 'sweep-governance' });
  assert.equal(bare.queries.length, 1);
});

test('the standing sweep queues at most 200 licences, each once, then refreshes', async () => {
  const rows = Array.from({ length: 250 }, () => ({ id: id() }));
  const h = harness([[/FROM registered_licences/, rows]]);
  await h.handle({ operation: 'sweep-standing' });
  assert.equal(h.added.length, 200);
  assert.equal(h.added[0].options.priority, 2);
  assert.equal(h.added[0].options.deduplication.id, 'standing-' + rows[0].id);
  assert.deepEqual(h.calls, ['refresh']);
  // A licence already queued is not counted.
  const deduplicated = harness([[/FROM registered_licences/, rows.slice(0, 3)]]);
  (deduplicated as any).added.length = 0;
  const queue = { add: async () => ({ id: 'existing' }) };
  const handle = backgroundHandlers(
    { query: async () => ({ rows: rows.slice(0, 3) }) } as unknown as Pool,
    deduplicated.domains,
    queue as never,
  );
  await handle({ operation: 'sweep-standing' });
  assert.deepEqual(deduplicated.calls, ['refresh']);
  // Without an issuer, nothing.
  const none = harness([], { issuer: undefined });
  await none.handle({ operation: 'sweep-standing' });
  assert.equal(none.queries.length, 0);
});

test('the timestamp sweep queues each unconfirmed anchor', async () => {
  const anchors = [{ id: id() }, { id: id() }];
  const h = harness([[/FROM audit_anchors/, anchors]]);
  await h.handle({ operation: 'sweep-timestamps' });
  assert.deepEqual(
    h.added.map((job) => job.data.anchorId),
    anchors.map((anchor) => anchor.id),
  );
  const none = harness([], { timestamp: undefined });
  await none.handle({ operation: 'sweep-timestamps' });
  assert.equal(none.queries.length, 0);
});

test('unused signing intents are purged', async () => {
  const h = harness();
  await h.handle({ operation: 'purge-signing-intents' });
  assert.ok(h.queries.some((sql) => /DELETE|signing/i.test(sql)));
});

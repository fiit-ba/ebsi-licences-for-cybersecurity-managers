import { expect, test } from '@playwright/test';
import { apiFixture, credentialId, proposalId, signIn } from './api-fixture.ts';

test('sign-in retains the existing tab session and dismissible governance notice link', async ({
  page,
}) => {
  const state = await apiFixture(page, { authenticated: false });
  state.notices = {
    items: [
      {
        proposal_id: proposalId,
        onchain_proposal_id: '7',
        approved: true,
        action: 'suspend',
        reference: 'AT-2026-0142',
        proposed_by: 'bob',
        proposed_at: '2026-11-03T10:00:00Z',
      },
    ],
    total: 1,
    waiting: 0,
  };
  await page.goto('/');
  await signIn(page);
  await expect(page.locator('.signin-notices')).toContainText('AT-2026-0142');
  await page.locator('.signin-notice').click();
  await expect(page).toHaveURL(/\/governance\?proposal=7$/);
  await page.getByRole('button', { name: 'Zavrieť', exact: true }).click();
  await expect(page.locator('.signin-notices')).toHaveCount(0);
  expect(state.reads.filter((path) => path === '/registry/notifications')).toHaveLength(1);
  expect(
    await page.evaluate(() => ({
      token: sessionStorage.getItem('plr.token'),
      user: sessionStorage.getItem('plr.user'),
      refresh: sessionStorage.getItem('plr.refresh'),
    })),
  ).toEqual({ token: 'test-access-token', user: 'alice', refresh: null });
  expect(state.calls[0]).toMatchObject({
    path: '/api/api-token-auth',
    body: { username: 'alice', password: 'Q7!Vx2#Bm9@Kp4$Zs8%Fj6&Wy3' },
    authorization: undefined,
  });
});

test('governance alerts tell what changed in the registries, in both languages', async ({
  page,
}) => {
  const state = await apiFixture(page);
  const ti = 'did:ebsi:zTestovaciaTi';
  const key = '0x1111111111111111111111111111111111111111';
  const alert = (id: number, kind: string, detail: Record<string, unknown>) => ({
    id: String(id),
    kind,
    organization: 'Odborná akadémia',
    audience: ['ti'],
    detail: { ti_did: ti, signer: key, ...detail },
    raised_at: '2026-11-03T10:00:00Z',
    acknowledged_at: null,
  });
  const shared = { cosigner_did: 'did:ebsi:zAudit', cosigner_role: 'D' };
  state.alerts = {
    items: [
      alert(1, 'accreditation_lost', { cause: 'tao', tao_did: 'did:ebsi:zTao' }),
      alert(2, 'signer_key_expiring', {
        role: 'B',
        expires_at: '2026-12-01T10:00:00Z',
        last_of_role: true,
      }),
      alert(3, 'signer_key_lapsed', { role: 'B', role_present: false }),
      alert(4, 'cosigner_key_shared', {
        ...shared,
        owner: 'cosigner',
        owner_did: 'did:ebsi:zNbu',
        owner_role: 'C',
      }),
      alert(5, 'signature_role_mismatch', {
        ballot_id: 7,
        role: 'D',
        listed_by: [
          { did: 'did:ebsi:zAudit', role: 'D' },
          { did: 'did:ebsi:zNbu', role: 'C' },
        ],
      }),
      alert(6, 'proposal_blocked', {
        action: 'revoke',
        credential_id: credentialId,
        blocking_proposal: 9,
        proposer: key,
      }),
      alert(7, 'case_executed', {
        action: 'suspend',
        credential_id: credentialId,
        onchain_proposal_id: 11,
        stopped: false,
      }),
    ],
    open: 7,
  };
  await page.goto('/lifecycle');
  const text = (kind: string) => page.locator(`.alert-item[data-kind="${kind}"]`);
  await expect(text('accreditation_lost')).toContainText('jeho kontrakt dobieha');
  await expect(text('signer_key_expiring')).toContainText('posledný platný kľúč tejto roly');
  await expect(text('signer_key_lapsed')).toContainText('Za rolu teraz nepodpíše nikto');
  await expect(text('cosigner_key_shared')).toContainText('podpisuje v role D, nie C');
  await expect(text('signature_role_mismatch')).toContainText('na návrhu #7');
  await expect(text('proposal_blocked')).toContainText('drží na kontrakte návrh #9');
  await expect(text('case_executed')).toContainText('bez schválenia druhým správcom statusov');
  await page.goto('/lifecycle?lang=en');
  await expect(text('case_executed')).toContainText('without the approval of a second status');
  await expect(text('accreditation_lost')).not.toContainText('dobieha');
  await expect(text('proposal_blocked')).not.toContainText('drží');
  // No fact is left out of a sentence.
  await expect(page.locator('.alerts-panel')).not.toContainText(/undefined|\{\d\}/);
  await text('signer_key_lapsed').getByRole('button').click();
  await expect
    .poll(() => state.calls.find((call) => call.path === '/registry/alerts/acknowledge')?.body)
    .toEqual({ ids: ['3'] });
  await expect(text('signer_key_lapsed')).toHaveCount(0);
});

test('token expiry and revoked accreditation keep their existing sign-out behavior', async ({
  page,
}) => {
  let revoked = false;
  await apiFixture(page, {
    override: async (path) =>
      path === '/registry/licences'
        ? {
            status: 403,
            json: revoked
              ? { reason: 'AccreditationRevoked', detail: 'The accreditation was revoked.' }
              : { code: 'token_not_valid', detail: 'Expired' },
          }
        : undefined,
  });
  await page.goto('/lifecycle');
  await expect(page.getByRole('button', { name: 'Prihlásiť', exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('plr.token'))).toBeNull();
  revoked = true;
  await page.goto('/issue');
  await signIn(page);
  await page.locator('a[data-tab="lifecycle"]').click();
  await expect(page.getByRole('button', { name: 'Prihlásiť', exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('plr.token'))).toBeNull();
});

test('role navigation, direct routes and English switching preserve the previous layout', async ({
  page,
}) => {
  const state = await apiFixture(page, { roles: ['plr_verifier'] });
  await page.goto('/issue?lang=en');
  await expect(page).toHaveURL(/\/verify\?lang=en$/);
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(page.locator('a[data-tab="issue"]')).toHaveCount(0);
  await expect(page.locator('a[data-tab="governance"]')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('a[data-tab="verify"]')).toBeVisible();
  expect(state.calls).toHaveLength(0);
});

test('sidebar groups account controls and copies the complete contract address', async ({
  page,
}) => {
  const state = await apiFixture(page);
  const contract = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
  state.profile.governance_contract = contract;
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (value: string) => sessionStorage.setItem('atest.copied', value),
      },
    });
  });

  await page.goto('/issue');
  const account = page.locator('.account-panel');
  await expect(account.getByRole('radiogroup', { name: 'Jazyk' })).toBeVisible();
  await expect(account.getByRole('button', { name: 'Odhlásiť', exact: true })).toBeVisible();

  const blockchain = page.locator('.statusbar');
  const copy = page.getByRole('button', { name: 'Kopírovať adresu kontraktu' });
  const before = await blockchain.boundingBox();
  const copyBefore = await copy.boundingBox();
  await copy.click();
  await expect(page.getByText('Skopírované', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('atest.copied'))).toBe(contract);
  expect(await blockchain.boundingBox()).toEqual(before);
  expect(await copy.boundingBox()).toEqual(copyBefore);
});

test("a RootTAO's sidebar shows no contract: each TAO's is in Accreditation", async ({ page }) => {
  const state = await apiFixture(page);
  state.profile.organization_kind = 'rtao';
  state.profile.governance_contract = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

  await page.goto('/issue');
  const blockchain = page.locator('.statusbar');
  await expect(blockchain).toContainText('Besu');
  await expect(blockchain.locator('.contract-status')).toHaveCount(0);
  await expect(blockchain.getByText('Kontrakt', { exact: true })).toHaveCount(0);
  await expect(blockchain.getByRole('button', { name: 'Kopírovať adresu kontraktu' })).toHaveCount(
    0,
  );
  await expect(blockchain.getByText('Kontrakt riadenia')).toHaveCount(0);
});

test('issuance preserves schema fields, schema defaults, validity and separate QR/PIN handoff', async ({
  page,
}) => {
  const state = await apiFixture(page);
  await page.goto('/issue');
  await page.getByLabel('Interná referencia držiteľa', { exact: true }).fill(' HOLDER-0142 ');
  await page.getByLabel('Číslo licencie', { exact: true }).fill('AT-2026-0142');
  await page.getByLabel('Meno a priezvisko', { exact: true }).fill('Test Holder');
  await expect(page.getByLabel('Vydavateľ licencie', { exact: true })).toHaveValue(
    'Odborná akadémia',
  );
  // A value the schema fixes is shown, not edited.
  const role = page.getByLabel('Rola', { exact: true });
  await expect(role).toHaveValue('Cybersecurity Manager');
  await expect(role).toHaveAttribute('readonly', '');
  await page.getByLabel('Platnosť do (voliteľné)').fill('2030-10-03');
  await page.getByRole('button', { name: 'Vydať licenciu', exact: true }).click();
  await expect(page.getByText('928417', { exact: true })).toBeVisible();
  await expect(page.locator('img.offer-qr')).toHaveAttribute('src', /^data:image\/png;base64,/);
  expect(state.calls.find((call) => call.path === '/registry/issue')).toMatchObject({
    body: {
      credential_type: 'TrainingLicence',
      holder_reference: 'HOLDER-0142',
      claims: {
        licenceNumber: 'AT-2026-0142',
        holderName: 'Test Holder',
        certificationBody: 'Odborná akadémia',
        role: 'Cybersecurity Manager',
      },
      valid_until: '2030-10-03T21:59:59.000Z',
    },
    authorization: 'Bearer test-access-token',
  });
  expect(
    await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage })),
  ).not.toContain('928417');
});

test('lifecycle keeps independent approval and highlighted deep links', async ({ page }) => {
  const state = await apiFixture(page, { roles: ['plr_status_manager'] });
  state.proposals = [
    {
      proposal_id: proposalId,
      credential_id: credentialId,
      reference: 'AT-2026-0142',
      action: 'suspend',
      proposed_by: 'alice',
      approved: false,
      can_approve: false,
      reason_code: 'key_compromise',
    },
  ];
  await page.goto('/lifecycle?case=' + proposalId);
  const row = page.locator('#case-' + proposalId);
  await expect(row).toHaveClass(/row-highlight/);
  await expect(row.getByRole('button', { name: 'Schváliť', exact: true })).toBeDisabled();
  state.proposals[0].can_approve = true;
  state.proposals[0].proposed_by = 'bob';
  await page.reload();
  await row.getByRole('button', { name: 'Schváliť', exact: true }).click();
  await expect
    .poll(() => state.calls.filter((call) => call.path === '/registry/approve').length)
    .toBe(1);
  expect(state.calls.find((call) => call.path === '/registry/approve')?.body).toEqual({
    proposal_id: proposalId,
  });
  await expect(page.getByText(/Schválené.*kontrakt/).first()).toBeVisible();
});

test('lifecycle automatically reconciles phone issuance and collection without a reload', async ({
  page,
}) => {
  const state = await apiFixture(page);
  await page.goto('/lifecycle');
  await expect(page.getByText('AT-2026-0142', { exact: true })).toBeVisible();

  await page.getByLabel('Vyhľadať licenciu', { exact: true }).fill('rozpísaný filter');
  const phoneLicence = {
    credential_id: 'urn:uuid:33333333-3333-4333-8333-333333333333',
    holder_reference: 'PHONE-0171',
    reference: 'AT-2026-0171',
    certification_body: 'Odborná akadémia',
    state: 'active',
    effective_state: 'active',
    collected: false,
    issued_at: '2026-11-05T16:19:00Z',
    valid_until: '2030-11-05T16:19:00Z',
    allowed_actions: [],
    has_open_proposal: false,
    can_emergency_suspend: false,
  };
  state.licences.unshift(phoneLicence);

  const phoneRow = page.locator('tbody tr').filter({ hasText: 'AT-2026-0171' });
  await expect(phoneRow).toContainText('nevyzdvihnutá', { timeout: 7000 });
  await expect(page.getByLabel('Vyhľadať licenciu', { exact: true })).toHaveValue(
    'rozpísaný filter',
  );

  phoneLicence.collected = true;
  await expect(phoneRow).toContainText('platná', { timeout: 7000 });
  expect(state.reads.filter((path) => path === '/registry/licences').length).toBeGreaterThan(2);
});

test('proposal creation and emergency suspension retain their reason payloads', async ({
  page,
}) => {
  const state = await apiFixture(page);
  await page.goto('/lifecycle');
  await page.getByRole('button', { name: 'Pozastaviť', exact: true }).click();
  await page.getByLabel('Dôvod', { exact: true }).selectOption('other');
  await expect(page.locator('.decision button[type="submit"]')).toBeDisabled();
  await page.getByLabel('Poznámka (povinná)', { exact: true }).fill('Existing reason');
  await page.locator('.decision button[type="submit"]').click();
  await expect
    .poll(() => state.calls.filter((call) => call.path === '/registry/propose').length)
    .toBe(1);
  expect(state.calls.find((call) => call.path === '/registry/propose')?.body).toMatchObject({
    credential_id: credentialId,
    action: 'suspend',
    reason_code: 'other',
    reason_note: 'Existing reason',
  });
  state.proposals = [];
  await page.reload();
  await page.getByRole('button', { name: 'Núdzovo pozastaviť', exact: true }).click();
  await page.locator('.decision button[type="submit"]').click();
  await expect
    .poll(() => state.calls.filter((call) => call.path === '/registry/emergency-suspend').length)
    .toBe(1);
  expect(
    state.calls.find((call) => call.path === '/registry/emergency-suspend')?.body,
  ).toMatchObject({ credential_id: credentialId, reason_code: 'key_compromise', reason_note: '' });
});

test('verification preserves request QR, evidence, disclosure deadline and reset on navigation', async ({
  page,
}) => {
  const state = await apiFixture(page, { roles: ['plr_verifier'] });
  state.presentation = {
    status: 'done',
    verified: true,
    outcome: 'VALID',
    created_at: '2026-11-03T10:00:00Z',
    credential_types: ['TrainingLicence'],
    checks: {},
    attributes_until: new Date(Date.now() + 6000).toISOString(),
    credentials: [
      {
        state: 'VALID',
        issuer: 'did:ebsi:test',
        credential_type: 'TrainingLicence',
        attributes: { holderName: 'Private Holder' },
        checks: {},
      },
    ],
  };
  await page.goto('/verify');
  await page.locator('.panel').first().getByRole('button').first().click();
  await expect(page.locator('img.qr-preview')).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(page.getByText('Private Holder', { exact: true })).toBeVisible();
  await expect(page.getByText(/Zobrazené do/)).toBeVisible();
  await page.locator('a[data-tab="governance"]').click();
  await page.locator('a[data-tab="verify"]').click();
  await expect(page.getByText('Private Holder', { exact: true })).toHaveCount(0);
  expect(state.reads).toContain('/registry/presentation-result');
});

test('holder-initiated exchange preserves the existing request endpoint', async ({ page }) => {
  const state = await apiFixture(page, { roles: ['plr_verifier'] });
  state.presentation = {
    status: 'done',
    verified: false,
    outcome: 'INVALID_SIGNATURE',
    checks: {},
    credentials: [],
    created_at: '2026-11-03T10:00:00Z',
  };
  await page.goto('/verify');
  await page
    .getByLabel('Obsah QR kódu', { exact: true })
    .fill('openid-vc://existing-holder-invitation');
  await page
    .locator('.panel')
    .filter({ has: page.locator('#holder-invitation') })
    .getByRole('button')
    .last()
    .click();
  await expect(page.getByText('INVALID_SIGNATURE', { exact: true })).toBeVisible();
  expect(state.calls.find((call) => call.path === '/registry/presentation-exchange')?.body).toEqual(
    { invitation: 'openid-vc://existing-holder-invitation' },
  );
});

test("a verifier's request or a licence offer pasted for the holder's exchange is named, and nothing is sent", async ({
  page,
}) => {
  const state = await apiFixture(page, { roles: ['plr_verifier'] });
  await page.goto('/verify');
  const panel = page.locator('.panel').filter({ has: page.locator('#holder-invitation') });
  for (const [code, message] of [
    [
      'openid4vp://?client_id=decentralized_identifier%3Adid%3Aebsi%3Az1&request_uri=https%3A%2F%2Fregistry.example%2Fx',
      'Toto je žiadosť overovateľa (openid4vp)',
    ],
    [
      'openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fregistry.example%2Fo',
      'Toto je ponuka licencie',
    ],
  ]) {
    await page.getByLabel('Obsah QR kódu', { exact: true }).fill(code);
    await panel.getByRole('button', { name: 'Pripojiť sa k peňaženke', exact: true }).click();
    await expect(panel.getByText(message, { exact: false })).toBeVisible();
  }
  expect(state.calls.some((call) => call.path === '/registry/presentation-exchange')).toBe(false);
});

test('organization, schema and audit routes keep their existing API consumers', async ({
  page,
}) => {
  const state = await apiFixture(page, { roles: ['plr_rtao', 'plr_auditor'] });
  await page.goto('/accreditation');
  await expect(page.getByText('RootTAO', { exact: true }).first()).toBeVisible();
  await page.locator('a[data-tab="schemas"]').click();
  await expect(page.getByText('TrainingLicence', { exact: true }).first()).toBeVisible();
  await page.locator('a[data-tab="audit"]').click();
  await expect(page.getByRole('heading', { name: 'Auditný záznam', exact: true })).toBeVisible();
  expect(state.reads).toEqual(
    expect.arrayContaining(['/registry/trust-chain', '/registry/schemas', '/registry/audit']),
  );
  expect(state.calls).toHaveLength(0);
});

test('untrusted schema labels render as text and retain the previous shell', async ({ page }) => {
  await apiFixture(page, {
    roles: ['plr_auditor'],
    override: async (path) =>
      path === '/registry/schemas'
        ? {
            json: {
              can_manage: false,
              schemas: [
                {
                  credential_type: '<script>alert(1)</script>',
                  name: { sk: '<img src=x onerror=alert(1)>' },
                  versions: [],
                  retired_at: null,
                },
              ],
            },
          }
        : undefined,
  });
  await page.goto('/schemas');
  await expect(page.getByText('<img src=x onerror=alert(1)>', { exact: true })).toBeVisible();
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator('.sidebar')).toBeVisible();
});

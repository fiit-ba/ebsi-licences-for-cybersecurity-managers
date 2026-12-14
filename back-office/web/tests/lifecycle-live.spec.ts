import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';

const password = 'Q7!Vx2#Bm9@Kp4$Zs8%Fj6&Wy3';
const database = new pg.Pool();
test.describe.configure({ mode: 'serial' });
test.afterAll(() => database.end());
let proposal = '';
let onchain = '';
let credential = '';

/**
 * Sign into the actual replacement identity API through the unchanged browser form.
 * @param page - Isolated headless Chromium page.
 * @param suffix - Synthetic lifecycle account suffix.
 * @returns Completion once the form has submitted a real session.
 */
async function login(page: Page, suffix: string) {
  await page.goto('/governance');
  await page.getByLabel('Používateľ', { exact: true }).fill('browser.lifecycle.' + suffix);
  await page.getByLabel('Heslo', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Prihlásiť', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Odhlásiť', exact: true })).toBeVisible();
}

/**
 * Execute a real browser API request using the tab's current authenticated session.
 * @param page - Browser page with a real API session.
 * @param path - Existing API path.
 * @param body - Optional existing JSON request body.
 * @returns Actual HTTP status and JSON body.
 */
async function api(page: Page, path: string, body?: object) {
  return page.evaluate(
    async ({ path, body }) => {
      const response = await fetch('/api-backend' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          authorization: 'Bearer ' + sessionStorage.getItem('plr.token'),
          'content-type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: response.status, body: await response.json() };
    },
    { path, body },
  );
}

test('existing lifecycle form opens an auditable case and A proposal before approval', async ({
  page,
}) => {
  await login(page, 'proposer');
  await page.goto('/lifecycle');
  await expect(page.getByRole('cell', { name: 'STAGE5', exact: true })).toBeVisible();
  const licences = await api(page, '/registry/licences/');
  credential = licences.body.results[0].credential_id;
  await page.getByRole('button', { name: 'Odňať', exact: true }).click();
  await page.getByLabel('Dôvod', { exact: true }).selectOption('other');
  await page.getByLabel('Poznámka (povinná)', { exact: true }).fill('private browser evidence');
  await page.getByRole('button', { name: 'Navrhnúť', exact: true }).click();
  await expect.poll(async () => (await api(page, '/registry/proposals/')).body.total).toBe(1);
  proposal = (await api(page, '/registry/proposals/')).body.results[0].proposal_id;
  await expect
    .poll(
      async () =>
        (
          await database.query(
            'SELECT onchain_proposal_id FROM licence_status_proposals WHERE id=$1',
            [proposal],
          )
        ).rows[0].onchain_proposal_id,
    )
    .not.toBeNull();
  onchain = (
    await database.query('SELECT onchain_proposal_id FROM licence_status_proposals WHERE id=$1', [
      proposal,
    ])
  ).rows[0].onchain_proposal_id;
  const self = await api(page, '/registry/governance/vote/', {
    proposal_id: onchain,
    vote: 'sign',
    role: 'B',
  });
  expect(self.status).toBe(403);
  expect(self.body.reason).toBe('FourEyes');
});

test('signer-only B uses the existing governance screen and waits for actual revocation timelock', async ({
  page,
}) => {
  await login(page, 'second');
  await page.goto('/governance?proposal=' + onchain);
  const row = page.locator('#proposal-' + onchain);
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Podpísať', exact: true }).click();
  await expect
    .poll(
      async () =>
        (
          await database.query('SELECT decision FROM licence_status_proposals WHERE id=$1', [
            proposal,
          ])
        ).rows[0].decision,
    )
    .toBe('approved');
  await expect
    .poll(
      async () =>
        (
          await database.query('SELECT onchain_state FROM licence_status_proposals WHERE id=$1', [
            proposal,
          ])
        ).rows[0].onchain_state,
    )
    // Approved by A and B; executable once the revocation timelock has passed.
    .toBe('approved');
  expect((await api(page, '/registry/licences/')).status).toBe(403);
  expect((await api(page, '/registry/audit/')).status).toBe(403);
  expect(
    (
      await api(page, '/registry/governance/vote/', {
        proposal_id: onchain,
        vote: 'execute',
        role: 'B',
      })
    ).body.reason,
  ).toBe('TimelockNotElapsed');
});

test('existing rule form enforces separate humans against the actual administration contract', async ({
  page,
  browser,
}) => {
  await login(page, 'mixed');
  await page.goto('/governance');
  // The journal keeps earlier runs' entries: look only at what this proposal adds.
  const before = (await database.query('SELECT coalesce(max(id),0) AS id FROM audit_entries'))
    .rows[0].id;
  const proposed = async () =>
    (
      await database.query(
        "SELECT detail->>'admin_proposal_id' AS id FROM audit_entries WHERE event='governance.admin_proposed' AND actor_username='browser.lifecycle.mixed' AND id>$1 ORDER BY id DESC LIMIT 1",
        [before],
      )
    ).rows[0]?.id;
  await page.getByLabel('Zmena', { exact: true }).selectOption('set_proposal_ttl');
  await page.locator('#r-ttl').fill('31');
  await page.getByRole('button', { name: 'Navrhnúť zmenu', exact: true }).click();
  await expect.poll(proposed).toBeTruthy();
  const id = await proposed();
  expect(
    (
      await api(page, '/registry/governance/admin/', {
        vote: 'sign',
        role: 'B',
        admin_proposal_id: id,
      })
    ).body.reason,
  ).toBe('FourEyes');
  const second = await browser.newContext();
  const other = await second.newPage();
  await login(other, 'second');
  expect(
    (
      await api(other, '/registry/governance/admin/', {
        vote: 'sign',
        role: 'B',
        admin_proposal_id: id,
      })
    ).status,
  ).toBe(200);
  await second.close();
});

test('audit screen and source preimages retain reason privacy and recorded disclosure', async ({
  page,
}) => {
  await login(page, 'auditor');
  await page.goto('/audit');
  await expect(page.getByRole('heading', { name: 'Audit licencie', exact: true })).toBeVisible();
  const history = await api(
    page,
    '/registry/audit/?credential_id=' + encodeURIComponent(credential),
  );
  expect(history.status).toBe(200);
  expect(history.body.chain_intact).toBe(true);
  expect(JSON.stringify(history.body.results)).not.toContain('private browser evidence');
  const reason = await api(page, '/registry/audit/reason-preimage/', {
    onchain_proposal_id: onchain,
  });
  expect(reason.status).toBe(200);
  expect(reason.body.reason_note).toBe('private browser evidence');
  expect(reason.body.reason_hash).toMatch(/^[0-9a-f]{64}$/);
  await page.getByPlaceholder('napr. 12').fill(onchain);
  await page.getByRole('button', { name: 'Overiť dôvod', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Sprístupniť', exact: true })
    .click();
  await expect(page.getByText('0x' + reason.body.reason_hash, { exact: true })).toBeVisible();
  await expect(
    page.getByText('Zhoda — návrh na chaine bol otvorený práve s týmto dôvodom.', { exact: true }),
  ).toBeVisible();
  const preimage = await api(page, '/registry/audit/commitment-preimage/', {
    credential_id: credential,
  });
  expect(preimage.status).toBe(200);
  // What the record key is computed from: the TI and the collected credential's id.
  expect(preimage.body.licence_id).toBe(credential);
  expect(preimage.body.status_key).toMatch(/^0x[0-9a-f]{64}$/);
  const events = await api(
    page,
    '/registry/audit/?credential_id=' + encodeURIComponent(credential),
  );
  expect(
    events.body.results.some((row: { event: string }) => row.event === 'audit.reason_disclosed'),
  ).toBe(true);
  expect(
    events.body.results.some((row: { event: string }) => row.event === 'audit.preimage_disclosed'),
  ).toBe(true);
});

test('the root, cosigner in role C, vetoes through the console; the real contract and backend reconciliation follow', async ({
  page,
}) => {
  await login(page, 'root');
  await page.goto('/governance?proposal=' + onchain);
  // The root's DID is the TI's cosigner in role C: the console votes in it with the root's key.
  await expect(page.getByLabel('Hlasovať ako', { exact: true })).toHaveValue('C');
  const row = page.locator('#proposal-' + onchain);
  await row.getByRole('button', { name: 'Vetovať', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Vetovať návrh', exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await database.query('SELECT onchain_state FROM licence_status_proposals WHERE id=$1', [
            proposal,
          ])
        ).rows[0].onchain_state,
    )
    .toBe('cancelled');
  const record = (
    await database.query('SELECT applied_at,closed_at FROM licence_status_proposals WHERE id=$1', [
      proposal,
    ])
  ).rows[0];
  expect(record.applied_at).toBeNull();
  expect(record.closed_at).not.toBeNull();
  const veto = (
    await database.query(
      "SELECT detail FROM audit_entries WHERE event='governance.cancelled' AND proposal_id=$1 AND actor_id IS NOT NULL",
      [proposal],
    )
  ).rows[0];
  expect(veto.detail.signer_role).toBe('C');
  await expect(row.locator('.vote.vetoed')).toHaveText('✕ C', { timeout: 30_000 });
});

test('the supervisory authority asks the TI to revoke; the TI opens a case and the authority is alerted', async ({
  browser,
}) => {
  const root = await browser.newPage();
  await login(root, 'root');
  await root.goto('/lifecycle');
  await root.getByRole('button', { name: 'Požiadať TI o odňatie', exact: true }).click();
  await root.getByLabel('Dôvod', { exact: true }).selectOption('other');
  await root.getByLabel('Poznámka (povinná)', { exact: true }).fill('reported misuse');
  await root.getByRole('button', { name: 'Požiadať TI', exact: true }).click();
  await expect(root.locator('.supervisor-requests')).toContainText('čaká na odpoveď TI');

  const ti = await browser.newPage();
  await login(ti, 'proposer');
  await ti.goto('/lifecycle');
  // The TI hears of it, and answers from the list.
  await expect(ti.locator('.alerts-panel')).toContainText('Dozorný orgán žiada odňatie');
  const row = ti.locator('.supervisor-requests tr', { hasText: 'reported misuse' });
  await row.getByRole('button', { name: 'Otvoriť konanie', exact: true }).click();
  await expect(
    ti.getByText('Konanie je otvorené. Schváliť ho musí iný správca statusov.'),
  ).toBeVisible();
  const opened = (
    await database.query(
      'SELECT proposal_id FROM supervisor_requests WHERE answered_at IS NOT NULL AND NOT declined ORDER BY answered_at DESC LIMIT 1',
    )
  ).rows[0].proposal_id;
  const created = (
    await database.query('SELECT action, decision FROM licence_status_proposals WHERE id=$1', [
      opened,
    ])
  ).rows[0];
  expect(created).toEqual({ action: 'revoke', decision: null });

  // The supervisory authority is told, and marks it read.
  await root.reload();
  const alert = root.locator('.alert-item', {
    hasText: 'TI otvorila konanie o odňatie',
  });
  await expect(alert).toBeVisible();
  await alert.getByRole('button', { name: 'Prečítané', exact: true }).click();
  await expect(alert).toHaveCount(0);
  // The case is rejected again, so the licence is free for what follows.
  expect((await api(ti, '/registry/reject/', { proposal_id: opened })).status).toBe(200);
  await root.close();
  await ti.close();
});

test('a TAO asks its TI to suspend; the TI declines and the TAO is alerted', async ({
  browser,
}) => {
  const tao = await browser.newPage();
  await login(tao, 'tao');
  await tao.goto('/lifecycle');
  await tao.getByRole('button', { name: 'Požiadať TI o pozastavenie', exact: true }).click();
  await tao.getByLabel('Dôvod', { exact: true }).selectOption('other');
  await tao.getByLabel('Poznámka (povinná)', { exact: true }).fill('client complaint');
  await tao.getByRole('button', { name: 'Požiadať TI', exact: true }).click();
  const asked = tao.locator('.supervisor-requests tr', { hasText: 'client complaint' });
  await expect(asked).toContainText('čaká na odpoveď TI');
  await expect(asked).toContainText('TAO ·');

  const ti = await browser.newPage();
  await login(ti, 'proposer');
  await ti.goto('/lifecycle');
  await expect(ti.locator('.alerts-panel')).toContainText('TAO žiada pozastavenie');
  const row = ti.locator('.supervisor-requests tr', { hasText: 'client complaint' });
  await row.getByRole('button', { name: 'Odmietnuť…', exact: true }).click();
  await row.getByLabel('Prečo', { exact: true }).fill('handled with the client');
  await row.getByRole('button', { name: 'Odmietnuť', exact: true }).click();
  await expect(ti.getByText('Žiadosť je odmietnutá; TAO dostane upozornenie.')).toBeVisible();

  // The TAO, not the supervisory authority, hears the answer.
  await tao.reload();
  await expect(
    tao.locator('.alert-item', { hasText: 'TI odmietla žiadosť TAO o pozastavenie' }),
  ).toBeVisible();
  await expect(
    tao.locator('.supervisor-requests tr', { hasText: 'client complaint' }),
  ).toContainText('TI odmietla: handled with the client');
  await tao.close();
  await ti.close();
});

test('a TAO sees what a cosigner change ends, confirms it, and the ended proposal closes', async ({
  browser,
}) => {
  // The TI opens a suspension: an open proposal on the governance contract.
  const ti = await browser.newPage();
  await login(ti, 'proposer');
  await ti.goto('/lifecycle');
  await ti.getByRole('button', { name: 'Pozastaviť', exact: true }).click();
  await ti.getByLabel('Dôvod', { exact: true }).selectOption('other');
  await ti.getByLabel('Poznámka (povinná)', { exact: true }).fill('cosigner change ends this');
  await ti.getByRole('button', { name: 'Navrhnúť', exact: true }).click();
  await expect.poll(async () => (await api(ti, '/registry/proposals/')).body.total).toBe(1);
  const suspension = (await api(ti, '/registry/proposals/')).body.results[0].proposal_id;
  await expect
    .poll(
      async () =>
        (
          await database.query(
            'SELECT onchain_proposal_id FROM licence_status_proposals WHERE id=$1',
            [suspension],
          )
        ).rows[0].onchain_proposal_id,
    )
    .not.toBeNull();
  const ending = (
    await database.query('SELECT onchain_proposal_id FROM licence_status_proposals WHERE id=$1', [
      suspension,
    ])
  ).rows[0].onchain_proposal_id;
  await ti.close();

  const tao = await browser.newPage();
  await login(tao, 'tao');
  await tao.goto('/accreditation');
  const row = tao.locator('tr', { hasText: 'Lifecycle TI' }).first();
  await row.getByRole('button', { name: 'Spolupodpisovatelia', exact: true }).click();
  const panel = tao.locator('.cosigners-panel');
  await expect(panel.getByLabel('DID spolupodpisovateľa', { exact: true })).toHaveValue(
    /did:ebsi:/,
  );
  await expect(panel.getByLabel('Rola', { exact: true })).toHaveValue('C');
  const change = panel.getByRole('button', { name: 'Zmeniť spolupodpisovateľov', exact: true });
  await expect(change).toBeDisabled();
  // The supervisory authority moved from C to D: a change, which ends the suspension.
  await panel.getByLabel('Rola', { exact: true }).selectOption('D');
  await expect(panel).toContainText('Rolu C by nemal dozorný orgán');
  await expect(panel).toContainText('Zmena ukončí otvorené návrhy TI');
  await change.click();
  const dialog = tao.getByRole('alertdialog');
  await expect(dialog).toContainText(`návrh #${ending}: pozastavenie, navrhnutý`);
  await dialog.getByRole('button', { name: 'Zmeniť a ukončiť návrhy', exact: true }).click();
  await expect(panel).toContainText('Spolupodpisovatelia sú zmenení');
  await expect(panel.getByLabel('Rola', { exact: true })).toHaveValue('D');
  // The ended proposal reads EXPIRED; the delivery, which retries a case after 15 seconds,
  // closes its case, and the TI hears of it.
  await expect
    .poll(
      async () =>
        (
          await database.query('SELECT onchain_state FROM licence_status_proposals WHERE id=$1', [
            suspension,
          ])
        ).rows[0].onchain_state,
      { timeout: 30_000 },
    )
    .toBe('expired');
  const told = await database.query(
    "SELECT 1 FROM governance_alerts WHERE kind='case_expired' AND detail->>'onchain_proposal_id'=$1",
    [String(ending)],
  );
  expect(told.rowCount).toBe(1);
  const journal = await database.query(
    "SELECT detail FROM audit_entries WHERE event='organization.cosigners_changed' ORDER BY id DESC LIMIT 1",
  );
  expect(journal.rows[0].detail.ended_proposals).toContain(String(ending));
  await tao.close();
});

test('audit screen renders detected tampering from damaged PostgreSQL copies without a rendering failure', async ({
  page,
}) => {
  await database.query(`BEGIN;
    DROP VIEW stage5_browser_audit.audit_entries;
    DROP VIEW stage5_browser_audit.audit_head;
    CREATE TABLE stage5_browser_audit.audit_entries AS SELECT * FROM public.audit_entries;
    CREATE TABLE stage5_browser_audit.audit_head AS SELECT * FROM public.audit_head;
    UPDATE stage5_browser_audit.audit_entries SET detail='{}' WHERE id=(SELECT min(id) FROM stage5_browser_audit.audit_entries);
    COMMIT`);
  await login(page, 'auditor');
  await page.goto('/audit');
  await expect(page.getByText('Zásah do audit logu:', { exact: false })).toBeVisible();
  const response = await api(page, '/registry/audit/');
  expect(response.status).toBe(200);
  expect(response.body.chain_intact).toBe(false);
  expect(response.body.chain.tampered).toBe(true);
  expect(response.body.chain.altered.length).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: 'Audit licencie', exact: true })).toBeVisible();
});

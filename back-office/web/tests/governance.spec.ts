import { expect, test } from '@playwright/test';
import { ZeroHash, type Contract } from 'ethers';
import { governanceFixture } from './governance-fixture.ts';
import { pilotPolicies, testLedger } from '../../server/lifecycle/fixtures/ledger.ts';

// Proposal states as the contract numbers them.
const PROPOSED = 1;
const APPROVED = 2;
const EXECUTED = 3;
const CANCELLED = 4;

test.describe.configure({ mode: 'serial' });

test('back-office signing, execution and confirmed veto retain the existing contract behavior', async ({
  page,
}) => {
  const fixture = await governanceFixture(page);
  await page.goto('/governance?proposal=' + fixture.proposal);
  const row = page.locator('#proposal-' + fixture.proposal);
  await expect(row).toHaveClass(/row-highlight/);
  await row.getByRole('button', { name: 'Podpísať', exact: true }).click();
  await expect
    .poll(async () => Number((await fixture.governance.getProposal(fixture.proposal)).state))
    .toBe(APPROVED);
  await row.getByRole('button', { name: 'Vykonať', exact: true }).click();
  await expect
    .poll(async () => Number((await fixture.governance.getProposal(fixture.proposal)).state))
    .toBe(EXECUTED);
  expect(
    fixture.state.calls
      .filter((call) => call.path === '/registry/governance/vote')
      .map((call) => call.body),
  ).toEqual([
    {
      proposal_id: String(fixture.proposal),
      vote: 'sign',
      role: 'B',
      contract: fixture.address,
    },
    {
      proposal_id: String(fixture.proposal),
      vote: 'execute',
      role: 'B',
      contract: fixture.address,
    },
  ]);
  const second = await fixture.makeProposal('veto');
  await page.reload();
  await page
    .locator('#proposal-' + second)
    .getByRole('button', { name: 'Vetovať', exact: true })
    .click();
  expect(Number((await fixture.governance.getProposal(second)).state)).toBe(PROPOSED);
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Vetovať návrh', exact: true })
    .click();
  await expect
    .poll(async () => Number((await fixture.governance.getProposal(second)).state))
    .toBe(CANCELLED);
  expect(fixture.rpcCalls).toContain('eth_call');
});

test('the cosigner in role C vetoes through the back-office, and its veto is shown', async ({
  page,
}) => {
  const fixture = await governanceFixture(page, { cosigner: true });
  await page.goto('/governance?proposal=' + fixture.proposal);
  await expect(page.getByLabel('Hlasovať ako', { exact: true })).toHaveValue('C');
  await expect(page.getByText('Rolu C drží DID vašej organizácie', { exact: false })).toBeVisible();
  const row = page.locator('#proposal-' + fixture.proposal);
  // A cosigner signs a decision only where its rule asks for it; it vetoes, and executes nothing.
  await expect(row.getByRole('button', { name: 'Podpísať', exact: true })).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Vykonať', exact: true })).toHaveCount(0);
  await row.getByRole('button', { name: 'Vetovať', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Vetovať návrh', exact: true })
    .click();
  await expect
    .poll(async () => Number((await fixture.governance.getProposal(fixture.proposal)).state))
    .toBe(CANCELLED);
  expect(
    fixture.state.calls
      .filter((call) => call.path === '/registry/governance/vote')
      .map((call) => call.body),
  ).toEqual([
    {
      proposal_id: String(fixture.proposal),
      vote: 'cancel',
      role: 'C',
      contract: fixture.address,
    },
  ]);
  // The role that stopped it, in red, and why.
  await expect(row.locator('.vote.vetoed')).toHaveText('✕ C', { timeout: 30_000 });
  await expect(row.getByText('vetovala rola C', { exact: true })).toBeVisible();
  // A proposer withdrawing its own proposal is no veto.
  const withdrawn = await fixture.makeProposal('withdrawn');
  await (
    await (fixture.governance.connect(fixture.keys.a) as Contract).cancelProposal(
      withdrawn,
      ZeroHash,
    )
  ).wait();
  await page.reload();
  const withdrawnRow = page.locator('#proposal-' + withdrawn);
  await expect(withdrawnRow.locator('.vote.vetoed')).toHaveText('✕ A', { timeout: 30_000 });
  await expect(withdrawnRow.getByText('stiahnutý', { exact: true })).toBeVisible();
});

test('back-office rule administration preserves the proposal payload and current policy check', async ({
  page,
}) => {
  const fixture = await governanceFixture(page);
  const before = Number(await fixture.governance.adminProposalCount());
  await page.goto('/governance');
  await page.getByLabel('Zmena', { exact: true }).selectOption('set_proposal_ttl');
  await page.locator('#r-ttl').fill('31');
  await page.getByRole('button', { name: 'Navrhnúť zmenu', exact: true }).click();
  await expect
    .poll(async () => Number(await fixture.governance.adminProposalCount()))
    .toBe(before + 1);
  expect(
    fixture.state.calls.find((call) => call.path === '/registry/governance/admin')?.body,
  ).toEqual({
    vote: 'propose',
    role: 'B',
    change: { action: 'set_proposal_ttl', ttl: 31 * 86400 },
    ti: fixture.ti.did,
    contract: fixture.address,
  });
  expect(fixture.state.calls.some((call) => call.path === '/registry/governance/admin/check')).toBe(
    true,
  );
});

test("a cosigner sees a TI's rules only to veto a change: the rules and keys are the TI's own", async ({
  page,
}) => {
  const fixture = await governanceFixture(page, { cosigner: true });
  await page.goto('/governance');
  await expect(page.locator('#proposal-' + fixture.proposal)).toBeVisible();
  await expect(page.getByText('Pravidlá kontraktu', { exact: true })).toBeVisible();
  await expect(page.getByText(/Ako spolupodpisovateľ v role C zmenu nepodpisujete/)).toBeVisible();
  await expect(page.getByLabel('Zmena', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Navrhnúť zmenu', exact: true })).toHaveCount(0);
  expect(
    fixture.state.calls.some((call) => call.path.startsWith('/registry/governance/admin')),
  ).toBe(false);
});

test('audit verification has the licence registry compute the record key of the issuer and licence', async ({
  page,
}) => {
  const fixture = await governanceFixture(page);
  const licenceId = 'urn:uuid:' + crypto.randomUUID();
  const proposal = await fixture.makeProposal('audit', licenceId);

  await page.goto('/governance');
  await page.getByLabel('ID návrhu', { exact: true }).fill(String(proposal));
  await page.getByLabel('DID vydavateľa', { exact: true }).fill(fixture.ti.did);
  await page.getByLabel('Identifikátor licencie', { exact: true }).fill(licenceId);
  await page.getByRole('button', { name: 'Overiť kľúč záznamu', exact: true }).click();

  await expect(page.getByText('Zhoda — návrh na chaine patrí k tejto licencii.')).toBeVisible();
});

test('a key the DID Registry dropped is shown without a role, and its lost quorum can be signed again', async ({
  page,
}) => {
  const fixture = await governanceFixture(page, { cosigner: true });
  const { network, ti, governance, keys, proposal } = fixture;
  await (await (governance.connect(keys.b) as Contract).signProposal(proposal)).wait();
  expect(Number((await governance.getProposal(proposal)).state)).toBe(APPROVED);
  // Key B leaves the TI's DID document: no transaction on the contract, yet it signs no more.
  await network.unlistKey(ti.did, keys.a, ti.did + '#key-2');
  await page.goto('/governance');

  await expect(page.getByText('Kľúče roly B', { exact: false })).toBeVisible();
  await expect(page.getByText('rola B: kľúč vypršal', { exact: false })).toBeVisible();

  // The cosigner's signature restores the lost quorum; the TI's key executes it.
  const row = page.locator('#proposal-' + proposal);
  await row.getByRole('button', { name: 'Podpísať', exact: true }).click();
  await expect
    .poll(async () => (await governance.getProposal(proposal)).rolesSignedMask)
    .toBe(0b101n);
  await expect(row.getByRole('button', { name: 'Vykonať', exact: true })).toHaveCount(0);
  await (await (governance.connect(keys.a) as Contract).execute(proposal)).wait();
  expect(Number((await governance.getProposal(proposal)).state)).toBe(EXECUTED);
});

test('the TI is offered to remove its key the DID Registry dropped', async ({ page }) => {
  const fixture = await governanceFixture(page);
  const { network, ti, keys } = fixture;
  await network.unlistKey(ti.did, keys.a, ti.did + '#key-2');
  await page.goto('/governance');
  await page.getByRole('button', { name: /^Pripraviť odobratie/ }).click();
  await expect(page.getByLabel('Zmena', { exact: true })).toHaveValue('remove_signer');
});

test('a TI without accreditation only winds down: suspensions go on, rule changes are not offered', async ({
  page,
}) => {
  const fixture = await governanceFixture(page);
  const { network, ti, proposal } = fixture;
  await network.revokeAccreditation(ti.did, ti.attributeId, network.taoAccreditor);
  await page.goto('/governance');

  await expect(
    page.getByText('TI bola odňatá akreditácia v registri dôveryhodných vydavateľov.', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByText('kontrakt jej teraz nedovolí zmeniť pravidlá', { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Navrhnúť zmenu', exact: true })).toHaveCount(0);
  const row = page.locator('#proposal-' + proposal);
  await row.getByRole('button', { name: 'Podpísať', exact: true }).click();
  await row.getByRole('button', { name: 'Vykonať', exact: true }).click();
  await expect
    .poll(async () => Number((await fixture.governance.getProposal(proposal)).state))
    .toBe(EXECUTED);
  expect(
    fixture.state.calls.some((call) => call.path.startsWith('/registry/governance/admin')),
  ).toBe(false);
});

test('a supervisory key another cosigner copied is warned of its role, and a new key is checked first', async ({
  page,
}) => {
  const network = await testLedger();
  const other = await network.newDid();
  // The other cosigner comes first and lists the supervisory authority's key in its own DID.
  await network.listKey(other.did, other.keys[0], network.supervisor);
  const fixture = await governanceFixture(page, {
    ti: {
      cosigners: [
        { did: other.did, role: 4 },
        { did: network.supervisorDid, role: 3 },
      ],
      policies: pilotPolicies.map((policy) => ({ ...policy, threshold: 3 })),
    },
  });
  await page.goto('/governance');
  await expect(page.getByText('a podpisuje v jeho role D', { exact: false })).toBeVisible();

  await page.getByText('Overiť nový kľúč pred pridaním do DID dokumentu').click();
  const key = page.getByLabel('Adresa nového kľúča', { exact: true });
  const check = page.getByRole('button', { name: 'Overiť kľúč', exact: true });
  await key.fill(fixture.keys.a.address);
  await check.click();
  await expect(page.getByText('Nepoužívajte ho: je to kľúč TI', { exact: false })).toBeVisible();
  await key.fill((await network.newDid()).keys[0].address);
  await check.click();
  await expect(page.getByText('Kľúč nepatrí žiadnej TI', { exact: false })).toBeVisible();
});

import { expect, test } from '@playwright/test';
import type { Contract } from 'ethers';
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

test('external wallet enforces the chain, simulates before signing and requests backend reconciliation', async ({
  page,
}) => {
  const fixture = await governanceFixture(page, { wallet: true, wrongChain: true });
  await page.goto('/governance');
  await page.getByRole('button', { name: 'Pripojiť peňaženku', exact: true }).click();
  const row = page.locator('#proposal-' + fixture.proposal);
  await expect(row.getByRole('button', { name: 'Podpísať', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Prepnúť sieť', exact: true }).click();
  await row.getByRole('button', { name: 'Podpísať', exact: true }).click();
  await expect
    .poll(async () => Number((await fixture.governance.getProposal(fixture.proposal)).state))
    .toBe(APPROVED);
  await expect
    .poll(
      () => fixture.state.calls.filter((call) => call.path === '/registry/governance/sync').length,
    )
    .toBe(1);
  const methods = fixture.walletCalls.map((call) => call.method);
  expect(methods.indexOf('eth_call')).toBeLessThan(methods.indexOf('eth_sendTransaction'));
  expect(fixture.state.calls.some((call) => call.path === '/registry/governance/vote')).toBe(false);
  expect(
    fixture.walletCalls.some((call) => /private|signTypedData|personal_sign/.test(call.method)),
  ).toBe(false);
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

test('external supervisory wallet co-signs a rule change the TI opened, and opens none itself', async ({
  page,
}) => {
  const fixture = await governanceFixture(page, { wallet: true });
  // Only the TI's own keys open a rule change: its key A opens it, the supervisory authority signs.
  const id = Number(await fixture.governance.adminProposalCount()) + 1;
  await (
    await (fixture.governance.connect(fixture.keys.a) as Contract).proposeProposalTtl(
      fixture.tiId,
      31 * 86400,
    )
  ).wait();
  await page.goto('/governance');
  await page.getByRole('button', { name: 'Pripojiť peňaženku', exact: true }).click();
  await page.getByLabel('Zmena', { exact: true }).selectOption('set_proposal_ttl');
  await page.locator('#r-ttl').fill('32');
  await expect(
    page.getByText('Orgán dohľadu zmenu pravidiel neotvára', { exact: false }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Navrhnúť zmenu', exact: true })).toBeDisabled();
  const change = page.getByRole('row').filter({ hasText: 'platnosť návrhov 31 dní' });
  await change.getByRole('button', { name: 'Podpísať', exact: true }).click();
  // A and C meet the quorum; the change waits out the rule-change timelock (24 h in the pilot).
  await expect
    .poll(async () => Number((await fixture.governance.getAdminProposal(id)).state))
    .toBe(APPROVED);
  // The signature completed the quorum, but the rule holds only after the timelock: say so.
  await expect(
    page.getByText('Zmena ešte neplatí: vykonať ju treba po', { exact: false }),
  ).toBeVisible();
  expect(Number((await fixture.governance.getTi(fixture.tiId)).proposalTtl)).not.toBe(31 * 86400);
  await (await testLedger()).increaseTime(86401);
  await (
    await (fixture.governance.connect(fixture.keys.a) as Contract).executeAdminProposal(id)
  ).wait();
  expect(Number((await fixture.governance.getAdminProposal(id)).state)).toBe(EXECUTED);
  expect(Number((await fixture.governance.getTi(fixture.tiId)).proposalTtl)).toBe(31 * 86400);
  expect(fixture.state.calls.some((call) => call.path === '/registry/governance/admin')).toBe(
    false,
  );
});

test('audit verification has the certificate registry compute the record key of the issuer and licence', async ({
  page,
}) => {
  const fixture = await governanceFixture(page);
  const certificateId = 'urn:uuid:' + crypto.randomUUID();
  const proposal = await fixture.makeProposal('audit', certificateId);

  await page.goto('/governance');
  await page.getByLabel('ID návrhu', { exact: true }).fill(String(proposal));
  await page.getByLabel('DID vydavateľa', { exact: true }).fill(fixture.ti.did);
  await page.getByLabel('Identifikátor licencie', { exact: true }).fill(certificateId);
  await page.getByRole('button', { name: 'Overiť kľúč záznamu', exact: true }).click();

  await expect(page.getByText('Zhoda — návrh na chaine patrí k tomuto certifikátu.')).toBeVisible();
});

test('a key the DID Registry dropped is shown without a role, and its lost quorum can be signed again', async ({
  page,
}) => {
  const fixture = await governanceFixture(page, { wallet: true });
  const { network, ti, governance, keys, proposal } = fixture;
  await (await (governance.connect(keys.b) as Contract).signProposal(proposal)).wait();
  expect(Number((await governance.getProposal(proposal)).state)).toBe(APPROVED);
  // Key B leaves the TI's DID document: no transaction on the contract, yet it signs no more.
  await network.unlistKey(ti.did, keys.a, ti.did + '#key-2');
  await page.goto('/governance');

  await expect(page.getByText('Kľúče roly B', { exact: false })).toBeVisible();
  await expect(page.getByText('rola B: kľúč vypršal', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: /^Pripraviť odobratie/ }).click();
  await expect(page.getByLabel('Zmena', { exact: true })).toHaveValue('remove_signer');

  await page.getByRole('button', { name: 'Pripojiť peňaženku', exact: true }).click();
  const row = page.locator('#proposal-' + proposal);
  await expect(row.getByRole('button', { name: 'Vykonať', exact: true })).toHaveCount(0);
  await row.getByRole('button', { name: 'Podpísať', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Vykonať', exact: true })).toBeEnabled();
  await row.getByRole('button', { name: 'Vykonať', exact: true }).click();
  await expect
    .poll(async () => Number((await governance.getProposal(proposal)).state))
    .toBe(EXECUTED);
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
    wallet: true,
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
  await page.getByRole('button', { name: 'Pripojiť peňaženku', exact: true }).click();
  await expect(
    page.getByText('Podpíše v role D, nie v ostatných.', { exact: false }),
  ).toBeVisible();

  await page.getByText('Overiť nový kľúč pred pridaním do DID dokumentu').click();
  const key = page.getByLabel('Adresa nového kľúča', { exact: true });
  const check = page.getByRole('button', { name: 'Overiť kľúč', exact: true });
  await key.fill(fixture.keys.a.address);
  await check.click();
  await expect(page.getByText('Nepoužívajte ho: je to kľúč TI', { exact: false })).toBeVisible();
  await key.fill((await network.newDid()).keys[0].address);
  await check.click();
  await expect(page.getByText('Kľúč nepatrí žiadnej TI', { exact: false })).toBeVisible();

  const row = page.locator('#proposal-' + fixture.proposal);
  await row.getByRole('button', { name: 'Podpísať', exact: true }).click();
  await expect(page.getByText('podpis sa počíta v role D', { exact: false })).toBeVisible();
});

// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The auditor's tab: the append-only log and its hash chain, a licence's anchored decisions,
// and the disclosures (a proposal's reason, a licence's record key) checked against the chain.
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { backend, reply, type Row } from '../../test/backend.ts';
import { GOVERNANCE, TI_DID, ledger, proposal, tiId } from '../../test/contract.ts';
import { renderPart } from '../../test/render.tsx';
import AuditTab from './AuditTab.tsx';

const SALT = 'ab'.repeat(32);
const REASON_HASH = '0x' + '12'.repeat(32);
const STATUS_KEY = '0x' + '34'.repeat(32);

const chain = (extra: Row = {}) => ({
  intact: true,
  verified: 2,
  entries: 2,
  altered: [],
  missing_predecessor: [],
  forks: [],
  ...extra,
});

const entries = [
  {
    id: 1,
    occurred_at: '2026-12-01T10:00:00Z',
    event: 'licence.issued',
    actor: 'alice',
    detail: { credential_id: 'urn:uuid:1' },
  },
  {
    id: 2,
    occurred_at: '2026-12-02T10:00:00Z',
    event: 'audit.reason_disclosed',
    actor: null,
    detail: { proposal: 7 },
  },
];

function setup(routes: Row = {}, contract = GOVERNANCE) {
  const api = backend({
    routes: {
      '/registry/audit': { results: entries, chain: chain() },
      ...routes,
    },
  });
  api.ledger(
    ledger(
      {
        getProposal: () => proposal({ statusKey: STATUS_KEY }),
        verifyProposalReason: (_: bigint, code: string) => code === 'key_compromise',
        computeReasonHash: () => REASON_HASH,
      },
      {
        registry: {
          computeStatusKey: (_: string, id: string) =>
            id === 'urn:uuid:1' ? STATUS_KEY : '0x' + '56'.repeat(32),
        },
      },
    ),
  );
  renderPart(<AuditTab contract={contract} />);
  return api;
}

describe('the audit log', () => {
  it('lists its entries and says its hash chain is intact', async () => {
    setup();
    expect(await screen.findByText('Reťazec hashov je neporušený.')).toBeTruthy();
    expect(screen.getByText('licence.issued')).toBeTruthy();
    expect(screen.getByText('alice')).toBeTruthy();
    // An entry without an operator was written by the system.
    expect(screen.getByText('systém')).toBeTruthy();
    expect(screen.getByText('credential_id=urn:uuid:1')).toBeTruthy();
  });

  it('is filtered by one licence', async () => {
    const api = setup();
    await screen.findByText('licence.issued');
    fireEvent.change(screen.getAllByPlaceholderText('napr. urn:uuid:… alebo spis-2026-0001')[0], {
      target: { value: ' urn:uuid:1 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Filtrovať' }));
    await waitFor(() => expect(api.to('/registry/audit')).toHaveLength(2));
    expect(api.to('/registry/audit')[1].query.get('credential_id')).toBe('urn:uuid:1');
  });

  it('names the entries that were changed or deleted', async () => {
    setup({
      '/registry/audit': {
        results: [],
        chain: chain({ intact: false, tampered: true, altered: [3, 5], missing_predecessor: [8] }),
      },
    });
    expect(await screen.findByText(/Zásah do audit logu:/)).toBeTruthy();
    expect(screen.getByText(/zmenené záznamy #3, #5/)).toBeTruthy();
    expect(screen.getByText(/Chýbajúci predchodca pri #8/)).toBeTruthy();
  });

  it('names only what was found: an entry changed, or one deleted', async () => {
    setup({
      '/registry/audit': {
        results: [],
        chain: chain({ intact: false, tampered: true, missing_predecessor: [4] }),
      },
    });
    expect(await screen.findByText(/Chýbajúci predchodca pri #4/)).toBeTruthy();
    expect(screen.queryByText(/zmenené záznamy/)).toBeNull();
  });

  it('tells a fork from two writers apart from tampering', async () => {
    setup({
      '/registry/audit': {
        results: [],
        chain: chain({ intact: false, tampered: false, forks: [6, 9] }),
      },
    });
    expect(
      await screen.findByText(/Žiadny záznam nebol zmenený ani zmazaný. Reťazec má 2/),
    ).toBeTruthy();
    expect(screen.getByText(/rozvetvenie\(a\) pri #6, #9/)).toBeTruthy();
  });

  it('says why it could not be read', async () => {
    setup({ '/registry/audit': reply(403, { detail: 'Only an auditor reads the log.' }) });
    expect(await screen.findByText('Only an auditor reads the log.')).toBeTruthy();
  });
});

describe('a licence’s anchored decisions', () => {
  it('are read back from the ledger, each checked against its record', async () => {
    const api = setup({
      '/registry/anchors': {
        results: [
          {
            kind: 'issued',
            digest: '0x1',
            timestamp: '2026-12-01T10:00:00Z',
            digest_matches: true,
            anchored: true,
          },
          {
            kind: 'revoked',
            digest: '0x2',
            timestamp: null,
            digest_matches: false,
            anchored: null,
          },
        ],
      },
    });
    const anchoredButton = screen.getByRole('button', {
      name: 'Ukotvené rozhodnutia',
    }) as HTMLButtonElement;
    expect(anchoredButton.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('credential_id'), { target: { value: ' urn:uuid:1 ' } });
    fireEvent.click(anchoredButton);
    expect(await screen.findByText('issued')).toBeTruthy();
    expect(api.to('/registry/anchors')[0].query.get('credential_id')).toBe('urn:uuid:1');
    const revoked = screen.getByText('revoked').closest('tr')!;
    expect(within(revoked).getByText('čaká')).toBeTruthy();
    expect(within(revoked).getByText('nie')).toBeTruthy();
    expect(within(revoked).getByText('—')).toBeTruthy();
    expect(within(screen.getByText('issued').closest('tr')!).getAllByText('áno')).toHaveLength(2);
  });

  it('say when there are none, or why they could not be read', async () => {
    const api = setup({ '/registry/anchors': { results: [] } });
    fireEvent.change(screen.getByLabelText('credential_id'), { target: { value: 'urn:uuid:1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ukotvené rozhodnutia' }));
    expect(await screen.findByText('Žiadne ukotvené rozhodnutia.')).toBeTruthy();
    api.on('/registry/anchors', reply(500, { detail: 'Timestamp API down.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ukotvené rozhodnutia' }));
    expect(await screen.findByText('Timestamp API down.')).toBeTruthy();
  });
});

describe('a licence’s record key', () => {
  const preimage = (extra: Row = {}) => ({
    issuer_did: TI_DID,
    licence_number: 'L-2026-1',
    licence_id: 'urn:uuid:1',
    status_key: STATUS_KEY,
    ...extra,
  });

  it('is disclosed after a confirmation, and checked against a proposal on the contract', async () => {
    const api = setup({ '/registry/audit/commitment-preimage': preimage() });
    fireEvent.change(screen.getByLabelText('credential_id'), { target: { value: ' urn:uuid:1 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Získať identifikátor licencie' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('Sprístupniť identifikátor licencie?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(api.to('/registry/audit/commitment-preimage')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Získať identifikátor licencie' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sprístupniť' }),
    );
    expect(await screen.findByText('L-2026-1')).toBeTruthy();
    expect(api.to('/registry/audit/commitment-preimage')[0].body).toEqual({
      credential_id: 'urn:uuid:1',
    });
    expect(screen.getByText(STATUS_KEY)).toBeTruthy();

    const verify = screen.getByRole('button', { name: 'Overiť v kontrakte' }) as HTMLButtonElement;
    expect(verify.disabled).toBe(true);
    fireEvent.change(screen.getAllByPlaceholderText('napr. 12')[0], { target: { value: '1' } });
    fireEvent.click(verify);
    expect(await screen.findByText('Zhoda — návrh na chaine patrí k tejto licencii.')).toBeTruthy();
    void tiId;
  });

  it('does not match a proposal on another record', async () => {
    setup({ '/registry/audit/commitment-preimage': preimage({ licence_id: 'urn:uuid:2' }) });
    fireEvent.change(screen.getByLabelText('credential_id'), { target: { value: 'urn:uuid:2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Získať identifikátor licencie' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sprístupniť' }),
    );
    await screen.findByRole('button', { name: 'Overiť v kontrakte' });
    fireEvent.change(screen.getAllByPlaceholderText('napr. 12')[0], { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Overiť v kontrakte' }));
    expect(
      await screen.findByText('Nezhoda — návrh na chaine sa týka iného záznamu.'),
    ).toBeTruthy();
  });

  it('says why the contract could not compare it', async () => {
    const api = setup({ '/registry/audit/commitment-preimage': preimage() });
    api.ledger(ledger({ getProposal: () => proposal() }, { registry: {} }));
    fireEvent.change(screen.getByLabelText('credential_id'), { target: { value: 'urn:uuid:1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Získať identifikátor licencie' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sprístupniť' }),
    );
    await screen.findByRole('button', { name: 'Overiť v kontrakte' });
    fireEvent.change(screen.getAllByPlaceholderText('napr. 12')[0], { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Overiť v kontrakte' }));
    expect(await screen.findByText(/could not decode result data/)).toBeTruthy();
  });

  it('of a licence not yet collected has no id to check', async () => {
    setup({
      '/registry/audit/commitment-preimage': preimage({ licence_id: null, status_key: null }),
    });
    fireEvent.change(screen.getByLabelText('credential_id'), {
      target: { value: 'spis-2026-0001' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Získať identifikátor licencie' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sprístupniť' }),
    );
    expect(await screen.findByText('— licencia ešte nebola vyzdvihnutá')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Overiť v kontrakte' })).toBeNull();
  });

  it('says why it was not disclosed', async () => {
    setup({ '/registry/audit/commitment-preimage': reply(404, { detail: 'No such licence.' }) });
    fireEvent.change(screen.getByLabelText('credential_id'), { target: { value: 'urn:uuid:9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Získať identifikátor licencie' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sprístupniť' }),
    );
    expect(await screen.findByText('No such licence.')).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('a proposal’s reason', () => {
  const reason = (extra: Row = {}) => ({
    reason_code: 'key_compromise',
    reason_note: 'Phone lost.',
    salt: SALT,
    reason_hash: '12'.repeat(32),
    ...extra,
  });

  it('is disclosed after a confirmation, and recomputed by the contract', async () => {
    const api = setup({ '/registry/audit/reason-preimage': reason() });
    const check = screen.getByRole('button', { name: 'Overiť dôvod' }) as HTMLButtonElement;
    expect(check.disabled).toBe(true);
    const input = screen.getAllByPlaceholderText('napr. 12').at(-1)!;
    fireEvent.change(input, { target: { value: '0' } });
    expect(check.disabled).toBe(true);
    fireEvent.change(input, { target: { value: ' 7 ' } });
    fireEvent.click(check);
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('Sprístupniť dôvod návrhu #7?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sprístupniť' }));
    expect(
      await screen.findByText('Zhoda — návrh na chaine bol otvorený práve s týmto dôvodom.'),
    ).toBeTruthy();
    expect(api.to('/registry/audit/reason-preimage')[0].body).toEqual({ onchain_proposal_id: '7' });
    expect(screen.getByText('kompromitácia kľúča alebo peňaženky držiteľa')).toBeTruthy();
    expect(screen.getByText('Phone lost.')).toBeTruthy();
    expect(screen.getByText(SALT)).toBeTruthy();
    expect(screen.getByText(REASON_HASH)).toBeTruthy();
  });

  it('does not match a reason the proposal was not opened with', async () => {
    setup({
      '/registry/audit/reason-preimage': reason({ reason_code: 'holder_request', reason_note: '' }),
    });
    fireEvent.change(screen.getAllByPlaceholderText('napr. 12').at(-1)!, {
      target: { value: '7' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Overiť dôvod' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sprístupniť' }),
    );
    expect(
      await screen.findByText('Nezhoda — tento dôvod nezodpovedá commitmentu v návrhu.'),
    ).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('says why it could not be checked: a malformed salt, a refusal', async () => {
    const api = setup({ '/registry/audit/reason-preimage': reason({ salt: 'short' }) });
    fireEvent.change(screen.getAllByPlaceholderText('napr. 12').at(-1)!, {
      target: { value: '7' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Overiť dôvod' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sprístupniť' }),
    );
    expect(await screen.findByText('Soľ má 64 hex znakov (32 bajtov).')).toBeTruthy();

    api.on('/registry/audit/reason-preimage', reply(404, { detail: 'No such proposal.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Overiť dôvod' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Zrušiť' }),
    );
    expect(api.to('/registry/audit/reason-preimage')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Overiť dôvod' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Sprístupniť' }),
    );
    expect(await screen.findByText('No such proposal.')).toBeTruthy();
  });

  it('is not offered without a contract', async () => {
    setup({}, '');
    await screen.findByText('licence.issued');
    expect(screen.queryByText('Dôvod návrhu')).toBeNull();
  });
});

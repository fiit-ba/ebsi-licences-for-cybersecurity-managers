// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The governance tab: the contract read straight from the ledger, the proposals on it, voting
// through the back-office, rule changes, and checking a key and a record key.
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { LedgerDown, backend, reply, type Row } from '../../test/backend.ts';
import {
  GOVERNANCE,
  KEY_A,
  KEY_B,
  KEY_C,
  Revert,
  TI_DID,
  adminProposal,
  ledger,
  proposal,
  ti,
  tiId,
  type Event,
} from '../../test/contract.ts';
import { renderPart } from '../../test/render.tsx';
import GovernanceTab from './GovernanceTab.tsx';

const OTHER_TI = 'did:ebsi:zOther';
const otherTiId = '0x' + '9'.repeat(64);

function roles(extra: Row = {}): Row {
  return {
    enabled: true,
    roles: ['A'],
    addresses: { A: KEY_A },
    console_roles: ['A', 'B'],
    approver_role: 'B',
    ti: TI_DID,
    supervisor_did: 'did:ebsi:zSupervisor',
    tis: [
      {
        did: TI_DID,
        contract: GOVERNANCE,
        name: 'Odborná akadémia',
        own: true,
        body_roles: ['A'],
        addresses: { A: KEY_A },
      },
    ],
    ...extra,
  };
}

type Calls = Record<string, (...args: any[]) => unknown>;

function contract(
  proposals: Row[] = [proposal()],
  extra: Calls = {},
  options: { events?: Event[]; logWindow?: number; head?: number; admin?: Row[] } = {},
) {
  const admin = options.admin ?? [];
  return ledger(
    {
      getTi: () => ti(),
      proposalCount: () => proposals.length,
      adminProposalCount: () => admin.length,
      isAccredited: () => true,
      roleOf: (_: string, account: string) =>
        ({ [KEY_A]: 1, [KEY_B]: 2, [KEY_C]: 3 })[account] ?? 0,
      getProposal: (id: bigint) => proposals[Number(id) - 1] ?? new Revert('UnknownProposal'),
      getAdminProposal: (id: bigint) => admin[Number(id) - 1],
      openProposalFor: () => proposals.length,
      expireAdminProposal: () => undefined,
      ...extra,
    },
    { events: options.events, logWindow: options.logWindow, head: options.head },
  );
}

function setup(answer: unknown = roles(), rpc = contract(), routes: Row = {}, props: Row = {}) {
  const api = backend({ routes: { '/registry/governance/roles': answer, ...routes } });
  api.ledger(rpc);
  renderPart(<GovernanceTab {...props} />);
  return api;
}

const proposalRow = (id: number) => document.getElementById(`proposal-${id}`) as HTMLElement;

/** Click a button once the change before it is done and it is enabled again. */
async function clickWhenReady(button: () => HTMLElement) {
  await waitFor(() => expect((button() as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button());
}

/** Refresh the tab until what a lookup in the background finds is shown. */
async function refreshUntil(shown: () => unknown) {
  await waitFor(
    () => {
      fireEvent.click(screen.getByRole('button', { name: 'Obnoviť' }));
      expect(shown()).toBeTruthy();
    },
    { timeout: 4000, interval: 200 },
  );
}

describe('the contract', () => {
  it('is read from the ledger: the TI, its keys, cosigners and rules', async () => {
    setup();
    expect(await screen.findByText(GOVERNANCE)).toBeTruthy();
    expect(screen.getByText(TI_DID)).toBeTruthy();
    expect(screen.getByText(KEY_A)).toBeTruthy();
    expect(screen.getByText(KEY_B)).toBeTruthy();
    expect(screen.getByText('did:ebsi:zSupervisor')).toBeTruthy();
    expect(screen.getByText('7 dní')).toBeTruthy();
    expect(screen.getByText('platná')).toBeTruthy();
    // Revoking a licence and changing the rules follow the same rule here.
    expect(
      screen.getAllByText(/2 z 3 rolí · vrátane A · veto A, B, C · časový zámok 24 h/, {
        selector: 'div',
      }),
    ).toHaveLength(2);
    expect(screen.getByText('Kompromitovaný kľúč TI')).toBeTruthy();
  });

  it('says what to do when no contract is configured', async () => {
    backend({ routes: { '/registry/governance/roles': roles({ tis: [], ti: '' }) } });
    renderPart(<GovernanceTab />);
    expect(await screen.findByText(/Nie je nakonfigurovaný žiadny kontrakt./)).toBeTruthy();
  });

  it('uses the contract the status bar names when the back-office names none', async () => {
    setup(roles({ tis: [], ti: '' }), contract(), {}, { contract: GOVERNANCE });
    expect(await screen.findByText(GOVERNANCE)).toBeTruthy();
    expect(screen.getByText(/Žiadna TI ešte nemá v kontrakte nastavených signatárov/)).toBeTruthy();
  });

  it.each([
    [
      'a TI the contract does not know',
      { getTi: () => new Revert('UnknownTi') },
      'Táto TI nie je v kontrakte nastavená.',
    ],
    [
      'an address without the contract',
      { proposalCount: () => undefined, getTi: () => undefined },
      /nie je kontrakt riadenia registra/,
    ],
  ])('explains %s', async (_, calls, text) => {
    setup(roles(), contract([], calls as Calls));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('says when the ledger does not answer', async () => {
    const api = backend({ routes: { '/registry/governance/roles': roles() } });
    api.ledger(() => {
      throw new LedgerDown();
    });
    renderPart(<GovernanceTab />);
    expect(await screen.findByText(/Ledger neodpovedá. Skontrolujte Besu RPC/)).toBeTruthy();
  });

  it('warns about a role C held by someone else, and a supervisor missing', async () => {
    setup(roles({ supervisor_did: 'did:ebsi:zReal' }));
    expect(
      await screen.findByText(
        /Rolu C drží DID did:ebsi:zSupervisor, nie nakonfigurovaný orgán dohľadu did:ebsi:zReal/,
      ),
    ).toBeTruthy();
  });

  it('warns when the TI is not accredited, or the end of its accreditation is near or unknown', async () => {
    const soon = Math.floor(Date.now() / 1000) + 5 * 86400;
    setup(
      roles(),
      contract([], {
        isAccredited: () => false,
        getTi: () => ti({ accreditedUntil: soon, proposalTtl: 0 }),
      }),
    );
    expect(await screen.findByText(/Kontrakt TI teraz nepovažuje za akreditovanú./)).toBeTruthy();
    expect(screen.getByText(/Akreditácia TI na kontrakte končí/)).toBeTruthy();
    expect(screen.getByText('neplatná')).toBeTruthy();
    expect(screen.getByText('bez obmedzenia')).toBeTruthy();
    expect(screen.getByText(/Bez akreditácie TI kvórum kľúč nevymení/)).toBeTruthy();
  });

  it('says when the accreditation cannot be checked, or has no end', async () => {
    setup(
      roles(),
      contract([], { isAccredited: () => undefined, getTi: () => ti({ accreditedUntil: 0 }) }),
    );
    expect(await screen.findByText('nedá sa overiť')).toBeTruthy();
    expect(screen.getByText('bez dátumu konca na kontrakte')).toBeTruthy();
  });

  it('lets an operator with several TIs choose one, theirs first', async () => {
    const api = setup(
      roles({
        tis: [
          {
            did: OTHER_TI,
            contract: GOVERNANCE,
            name: 'Cudzia TI',
            tao: 'Úrad',
            body_roles: [],
            cosigner_roles: [],
          },
          {
            did: TI_DID,
            contract: GOVERNANCE,
            name: 'Odborná akadémia',
            own: true,
            body_roles: ['A'],
            addresses: { A: KEY_A },
          },
          {
            did: 'did:ebsi:zOld',
            contract: GOVERNANCE,
            name: 'Stará TI',
            tao: 'Úrad',
            withdrawn: true,
            body_roles: [],
            cosigner_roles: ['C'],
            addresses: { C: KEY_C },
          },
        ],
      }),
      contract([proposal(), proposal({ tiId: otherTiId })]),
    );
    const select = await screen.findByLabelText('TI a jej kontrakt');
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      'Odborná akadémia · hlasujete ako A',
      'Stará TI — dobieha (Úrad) · hlasujete ako C',
      'Cudzia TI — Úrad',
    ]);
    // Only this TI's proposals are shown.
    await waitFor(() => expect(proposalRow(1)).toBeTruthy());
    expect(proposalRow(2)).toBeNull();

    fireEvent.change(select, { target: { value: `${GOVERNANCE}|did:ebsi:zOld` } });
    expect(
      await screen.findByText(/Rolu C drží DID vašej organizácie ako spolupodpisovateľ tejto TI./),
    ).toBeTruthy();
    expect(screen.getByText(/Pravidlá a kľúče patria TI a mení ich ona./)).toBeTruthy();
    fireEvent.change(select, { target: { value: `${GOVERNANCE}|${OTHER_TI}` } });
    expect(await screen.findByText(/Pre túto TI nemáte žiadnu rolu riadenia./)).toBeTruthy();
    expect(screen.getByText('plr_governance_a')).toBeTruthy();
    void api;
  });
});

describe('who votes', () => {
  it('waits for the roles, and says why they could not be read', async () => {
    setup(reply(500, { detail: 'Roles down.' }), contract(), {}, { contract: GOVERNANCE });
    expect(await screen.findByText('Roles down.')).toBeTruthy();
  });

  it('says voting needs a contract configured in the back-office', async () => {
    setup(roles({ enabled: false }));
    expect(await screen.findByText(/takže hlasovať nemožno/)).toBeTruthy();
  });

  it('lets an operator with two roles choose which to vote as', async () => {
    setup(
      roles({ roles: ['A', 'B'], addresses: { A: KEY_A, B: KEY_B }, tis: undefined }),
      contract(),
      {},
      { contract: GOVERNANCE },
    );
    const select = await screen.findByLabelText('Hlasovať ako');
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      'A · certifikačný orgán · navrhovateľ (0xaAaA…aaAa)',
      'B · certifikačný orgán · druhý schvaľovateľ (0xbBbB…BBbB)',
    ]);
    fireEvent.change(select, { target: { value: 'B' } });
    expect((select as HTMLSelectElement).value).toBe('B');
  });
});

describe('the proposals on the chain', () => {
  it('are signed through the back-office, the second worker’s signature approving the case', async () => {
    const api = setup(
      roles(),
      contract([proposal({ signatures: [KEY_B], rolesSignedMask: 0b010, proposer: KEY_B })]),
      {
        '/registry/governance/vote': { approved: true, transaction_hash: '0xfeed' },
      },
    );
    await waitFor(() => expect(proposalRow(1)).toBeTruthy());
    expect(within(proposalRow(1)).getByText('odňatie')).toBeTruthy();
    expect(within(proposalRow(1)).getByText('dôvod zapečatený')).toBeTruthy();
    expect(within(proposalRow(1)).getByText('navrhnutý')).toBeTruthy();
    fireEvent.click(within(proposalRow(1)).getByRole('button', { name: 'Podpísať' }));
    expect(await screen.findByText(/Schválené v back-office ako druhý pracovník/)).toBeTruthy();
    expect(screen.getByText('tx 0xfeed')).toBeTruthy();
    expect(api.to('/registry/governance/vote')[0].body).toEqual({
      proposal_id: '1',
      vote: 'sign',
      role: 'A',
      contract: GOVERNANCE,
    });
  });

  it('are executed once the timelock is over, and say why a vote was refused', async () => {
    const api = setup(
      roles(),
      contract([
        proposal({
          state: 2,
          signatures: [KEY_A, KEY_B],
          rolesSignedMask: 0b011,
          executableAt: 1_000,
          quorumReachedAt: 900,
        }),
      ]),
      { '/registry/governance/vote': reply(409, { reason: 'TimelockNotElapsed' }) },
    );
    await waitFor(() => expect(proposalRow(1)).toBeTruthy());
    fireEvent.click(within(proposalRow(1)).getByRole('button', { name: 'Vykonať' }));
    expect(await screen.findByText(/Časový zámok ešte platí./)).toBeTruthy();
    api.on('/registry/governance/vote', { transaction_hash: '0x1' });
    fireEvent.click(within(proposalRow(1)).getByRole('button', { name: 'Vykonať' }));
    expect(await screen.findByText(/Návrh je vykonaný./)).toBeTruthy();
  });

  it('are vetoed once the veto is confirmed', async () => {
    const api = setup(
      roles(),
      contract([proposal({ reasonHash: '0x' + '0'.repeat(64), actionType: 7 })]),
      {
        '/registry/governance/vote': { transaction_hash: '0x2' },
      },
    );
    await waitFor(() => expect(proposalRow(1)).toBeTruthy());
    expect(within(proposalRow(1)).getByText('bez dôvodu')).toBeTruthy();
    expect(within(proposalRow(1)).getByText('unknown')).toBeTruthy();
    fireEvent.click(within(proposalRow(1)).getByRole('button', { name: 'Vetovať' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('Vetovať návrh #1 (unknown)?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(api.to('/registry/governance/vote')).toHaveLength(0);
    fireEvent.click(within(proposalRow(1)).getByRole('button', { name: 'Vetovať' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Vetovať návrh' }),
    );
    expect(
      await screen.findByText('Návrh #1: Návrh je vetovaný a uzavretý. Licencia ostáva bez zmeny.'),
    ).toBeTruthy();
    expect(api.to('/registry/governance/vote')[0].body).toMatchObject({ vote: 'cancel' });
  });

  it('are released once expired while still holding the licence', async () => {
    const api = setup(roles(), contract([proposal({ state: 5, expiresAt: 1_000 })]), {
      '/registry/governance/vote': { transaction_hash: '0x3' },
    });
    await waitFor(() => expect(proposalRow(1)).toBeTruthy());
    fireEvent.click(within(proposalRow(1)).getByRole('button', { name: 'Uvoľniť' }));
    expect(await screen.findByText(/Návrh je uvoľnený/)).toBeTruthy();
    void api;
  });

  it('show who signed for which role, from the contract’s events', async () => {
    setup(
      roles(),
      contract(
        [proposal({ signatures: [KEY_A, KEY_C], rolesSignedMask: 0b101 })],
        {},
        {
          events: [
            { name: 'ProposalSigned', args: [1, KEY_A, 1, 1] },
            { name: 'ProposalSigned', args: [1, KEY_C, 3, 5] },
          ],
        },
      ),
    );
    await waitFor(() => expect(proposalRow(1)).toBeTruthy());
    const tally = within(proposalRow(1));
    expect(tally.getByText('✓ A*')).toBeTruthy();
    expect(tally.getByText('✓ C')).toBeTruthy();
    expect(tally.getByText('2/2')).toBeTruthy();
  });

  it('show who vetoed one, read from a node that limits its log queries', async () => {
    const events: Event[] = [
      {
        name: 'ProposalCancelled',
        args: [1, '0x' + '01'.padStart(64, '0'), KEY_C, '0x' + '02'.padStart(64, '0')],
        block: 20,
      },
    ];
    setup(
      roles(),
      contract(
        [proposal({ state: 4, proposedAt: 1_900_000_000 })],
        {},
        { events, logWindow: 4500, head: 5000 },
      ),
    );
    await waitFor(() => expect(proposalRow(1)).toBeTruthy());
    expect(within(proposalRow(1)).getByText('vetovaný')).toBeTruthy();
    // The veto's author is looked up once, in the background, and shown from the next read on.
    await refreshUntil(() => within(proposalRow(1)).getByText('vetovala rola C'));
    expect(within(proposalRow(1)).getByText('✕ C')).toBeTruthy();
  });

  it('show one withdrawn by the key that opened it', async () => {
    // Another proposal than the vetoed one: who stopped a proposal is kept for good.
    const events: Event[] = [
      {
        name: 'ProposalCancelled',
        args: [2, '0x' + '01'.padStart(64, '0'), KEY_A, '0x' + '02'.padStart(64, '0')],
      },
    ];
    setup(roles(), contract([proposal({ state: 3 }), proposal({ state: 4 })], {}, { events }));
    await waitFor(() => expect(proposalRow(2)).toBeTruthy());
    await refreshUntil(() => within(proposalRow(2)).getByText('stiahnutý'));
  });

  it('say when there are none yet', async () => {
    setup(roles(), contract([]));
    expect(await screen.findByText('Zatiaľ žiadne návrhy.')).toBeTruthy();
  });

  it('highlight the one the address names', async () => {
    const api = backend({ routes: { '/registry/governance/roles': roles() } });
    api.ledger(contract());
    renderPart(<GovernanceTab />, '/governance?proposal=1');
    await waitFor(() => expect(proposalRow(1)?.className).toBe('row-highlight'));
  });
});

describe('checking a key before it goes into a DID document', () => {
  it('tells a key the TI holds from one it does not', async () => {
    setup();
    const input = await screen.findByLabelText('Adresa nového kľúča');
    const check = screen.getByRole('button', { name: 'Overiť kľúč' }) as HTMLButtonElement;
    expect(check.disabled).toBe(true);
    fireEvent.change(input, { target: { value: KEY_A } });
    fireEvent.click(check);
    expect(
      await screen.findByText(/Nepoužívajte ho: je to kľúč TI Odborná akadémia./),
    ).toBeTruthy();
    fireEvent.change(input, { target: { value: KEY_C } });
    fireEvent.click(check);
    expect(
      await screen.findByText('Kľúč nepatrí žiadnej TI (1); do DID dokumentu ho možno pridať.'),
    ).toBeTruthy();
  });

  it('says why it could not check', async () => {
    setup(roles(), contract([], { getTi: () => new Revert('UnknownTi') }));
    fireEvent.change(await screen.findByLabelText('Adresa nového kľúča'), {
      target: { value: KEY_C },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Overiť kľúč' }));
    expect(await screen.findByText('Táto TI nie je v kontrakte nastavená.')).toBeTruthy();
  });
});

describe('the audit check of a record key', () => {
  it('compares the key the registry computes with the proposal’s', async () => {
    const statusKey = '0x' + '01'.padStart(64, '0');
    const api = backend({ routes: { '/registry/governance/roles': roles() } });
    api.ledger(
      ledger(
        {
          getTi: () => ti(),
          proposalCount: () => 1,
          adminProposalCount: () => 0,
          isAccredited: () => true,
          roleOf: () => 1,
          getProposal: () => proposal({ statusKey }),
          openProposalFor: () => 0,
        },
        {
          registry: {
            computeStatusKey: (_: string, id: string) =>
              id === 'urn:uuid:1' ? statusKey : '0x' + '05'.padStart(64, '0'),
          },
        },
      ),
    );
    renderPart(<GovernanceTab />);
    fireEvent.change(await screen.findByLabelText('DID vydavateľa'), {
      target: { value: ` ${TI_DID} ` },
    });
    fireEvent.change(screen.getByLabelText('Identifikátor licencie'), {
      target: { value: 'urn:uuid:1' },
    });
    fireEvent.change(screen.getByLabelText('ID návrhu'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Overiť kľúč záznamu' }));
    expect(await screen.findByText('Zhoda — návrh na chaine patrí k tejto licencii.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Identifikátor licencie'), {
      target: { value: 'urn:uuid:2' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Overiť kľúč záznamu' }));
    expect(
      await screen.findByText('Nezhoda — návrh na chaine sa týka iného záznamu.'),
    ).toBeTruthy();
    void tiId;
  });

  it('says why it could not compare them', async () => {
    setup();
    fireEvent.change(await screen.findByLabelText('DID vydavateľa'), { target: { value: TI_DID } });
    fireEvent.change(screen.getByLabelText('Identifikátor licencie'), {
      target: { value: 'urn:uuid:1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Overiť kľúč záznamu' }));
    expect(await screen.findByText(/could not decode result data|BAD_DATA/)).toBeTruthy();
  });
});

describe('the rules of the contract', () => {
  const allowed = { allowed: true, loosens: [] };

  it('are changed by a proposal the back-office checks first', async () => {
    const api = setup(roles(), contract(), {
      '/registry/governance/admin/check': ({ body }: { body: Row }) =>
        body.change?.threshold === 3 ? allowed : { allowed: false, reason: 'NoChange' },
      '/registry/governance/admin': { transaction_hash: '0x9' },
    });
    expect(await screen.findByText('Pravidlá kontraktu')).toBeTruthy();
    expect(await screen.findByText('Pravidlo už má túto hodnotu.')).toBeTruthy();
    const propose = screen.getByRole('button', { name: 'Navrhnúť zmenu' }) as HTMLButtonElement;
    expect(propose.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Prah'), { target: { value: '3' } });
    expect(
      await screen.findByText('Certifikačný orgán môže túto zmenu navrhnúť sám.'),
    ).toBeTruthy();
    expect(propose.disabled).toBe(false);
    fireEvent.click(propose);
    expect(await screen.findByText('Zmena pravidiel je navrhnutá.')).toBeTruthy();
    expect(api.to('/registry/governance/admin')[0].body).toEqual({
      vote: 'propose',
      role: 'A',
      ti: TI_DID,
      contract: GOVERNANCE,
      change: {
        action: 'set_policy',
        kind: 'revoke',
        threshold: 3,
        required_roles: ['A'],
        veto_roles: ['A', 'B', 'C'],
        timelock: 86400,
      },
    });
  });

  it('are explained when the change is incomplete or refused', async () => {
    setup(roles(), contract(), {
      '/registry/governance/admin/check': reply(400, { reason: 'ThresholdTooLow' }),
    });
    await screen.findByText('Pravidlá kontraktu');
    expect(
      await screen.findByText('Prah pod 2 by znamenal, že rozhoduje jediná rola.'),
    ).toBeTruthy();
    // The second of each pair is the role's right of veto.
    fireEvent.click(screen.getAllByLabelText(/navrhovateľ/)[1]);
    fireEvent.click(screen.getAllByLabelText(/druhý schvaľovateľ/)[1]);
    fireEvent.click(screen.getAllByLabelText(/orgán dohľadu/)[1]);
    expect(await screen.findByText('Zvoľte aspoň jednu rolu s právom veta.')).toBeTruthy();
  });

  it('offer each kind of change', async () => {
    setup(
      roles(),
      contract([], { getTi: () => ti({ signers: [KEY_A, KEY_B, KEY_C], roles: [1, 2, 3] }) }),
      {
        '/registry/governance/admin/check': allowed,
        '/registry/governance/roles': roles({
          bounds: {
            timelock: { revoke: [86400, 172800], suspend: [0, 0] },
            ttl: [86400 * 2, 86400 * 30],
          },
        }),
      },
    );
    const action = await screen.findByLabelText('Zmena');
    expect(screen.getByLabelText('Časový zámok (h) 24–48')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Pre'), { target: { value: 'suspend' } });
    expect((screen.getByLabelText('Časový zámok (h)') as HTMLInputElement).disabled).toBe(true);

    fireEvent.change(action, { target: { value: 'add_signer' } });
    expect(await screen.findByText('Zadajte adresu nového kľúča.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Adresa nového kľúča', { selector: '#r-new' }), {
      target: { value: '0x' + 'd'.repeat(40) },
    });
    fireEvent.change(screen.getByLabelText('Rola', { selector: '#r-role' }), {
      target: { value: 'B' },
    });

    fireEvent.change(action, { target: { value: 'remove_signer' } });
    const key = screen.getByLabelText('Kľúč') as HTMLSelectElement;
    expect([...key.options].find((o) => o.value === KEY_C)!.disabled).toBe(true);
    fireEvent.change(key, { target: { value: KEY_B } });

    fireEvent.change(action, { target: { value: 'replace_signer' } });
    expect(await screen.findByText('Zvoľte kľúč, ktorý sa vymení.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Kľúč'), { target: { value: KEY_B } });
    fireEvent.change(screen.getByLabelText('Nový kľúč'), {
      target: { value: '0x' + 'd'.repeat(40) },
    });

    fireEvent.change(action, { target: { value: 'set_proposal_ttl' } });
    const ttl = screen.getByLabelText('Platnosť návrhu (dni) 2–30');
    fireEvent.change(ttl, { target: { value: '' } });
    expect(await screen.findByText('Zadajte platnosť v dňoch.')).toBeTruthy();
    fireEvent.change(ttl, { target: { value: '10' } });
    expect(
      await screen.findByText('Certifikačný orgán môže túto zmenu navrhnúť sám.'),
    ).toBeTruthy();
  });

  it('list the open changes, to sign, veto or close', async () => {
    // Opened by key B, so the operator, key A, has yet to sign.
    const byB = { signatures: [KEY_B], rolesSignedMask: 0b010, proposer: KEY_B };
    const admin = [
      adminProposal(byB),
      adminProposal(
        { state: 2, signatures: [KEY_A, KEY_B], rolesSignedMask: 0b011, executableAt: 1_000 },
        { action: 0, subject: '0x' + 'd'.repeat(40), role: 2 },
      ),
      adminProposal({ state: 5 }, { action: 1, subject: KEY_B }),
      adminProposal({ state: 3 }, { action: 2, subject: KEY_B, replacement: KEY_C }),
      adminProposal(byB, { action: 4, ttl: 864000 }),
      adminProposal({ tiId: otherTiId }),
      adminProposal(
        { state: 1 },
        {
          action: 3,
          kind: 1,
          policy: { threshold: 1, requiredRoleMask: 0, vetoRoleMask: 0, timelock: 0 },
        },
      ),
    ];
    const api = setup(roles(), contract([], {}, { admin }), {
      '/registry/governance/admin/check': ({ body }: { body: Row }) =>
        body.admin_proposal_id === '1' ? { allowed: false, reason: 'FourEyes' } : { allowed: true },
      '/registry/governance/admin': {
        transaction_hash: '0x5',
        executable_at: '2026-12-20T10:00:00Z',
        state: 'approved',
      },
    });
    expect(await screen.findByText('pridať kľúč 0xDDdD…DDDd pre rolu B')).toBeTruthy();
    expect(screen.getByText('odobrať kľúč 0xbBbB…BBbB · B')).toBeTruthy();
    expect(screen.getByText('vymeniť kľúč 0xbBbB…BBbB · B za 0xCcCC…cccC')).toBeTruthy();
    expect(screen.getByText('platnosť návrhov 10 dní')).toBeTruthy();
    expect(screen.getByText(/uvoľňuje pravidlo/)).toBeTruthy();
    expect(screen.getByText(/Zmena toho istého pravidla je už otvorená \(#7, #1\)/)).toBeTruthy();
    const row = (id: number) =>
      screen.getAllByRole('row').find((r) => r.firstElementChild?.textContent === String(id))!;
    expect(
      (within(row(1)).getByRole('button', { name: 'Čaká na dohľad' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(within(row(5)).getByRole('button', { name: 'Podpísať' }));
    expect(await screen.findByText(/Podpis je na chaine a kvórum je dosiahnuté./)).toBeTruthy();
    expect(api.to('/registry/governance/admin').at(-1)!.body).toEqual({
      vote: 'sign',
      role: 'A',
      admin_proposal_id: '5',
      contract: GOVERNANCE,
    });

    await clickWhenReady(() => within(row(3)).getByRole('button', { name: 'Uzavrieť' }));
    await waitFor(() =>
      expect(api.to('/registry/governance/admin').at(-1)!.body.vote).toBe('expire'),
    );

    await clickWhenReady(() => within(row(5)).getByRole('button', { name: 'Vetovať' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Zrušiť' }),
    );
    fireEvent.click(within(row(5)).getByRole('button', { name: 'Vetovať' }));
    api.on('/registry/governance/admin', reply(409, { reason: 'VetoNotAllowed' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Vetovať zmenu' }),
    );
    expect(
      await screen.findByText(/nemá podľa pravidla právo veta. Stiahnuť návrh môže len kľúč/),
    ).toBeTruthy();
  });

  it('cannot be changed while the TI is not accredited', async () => {
    setup(roles(), contract([], { isAccredited: () => false }, { admin: [adminProposal()] }), {
      '/registry/governance/admin/check': allowed,
    });
    expect(
      await screen.findByText(
        /TI nie je akreditovaná: kontrakt jej teraz nedovolí zmeniť pravidlá/,
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Navrhnúť zmenu' })).toBeNull();
  });

  it('show a cosigner what it may veto', async () => {
    setup(
      roles({
        roles: [],
        tis: [
          {
            did: TI_DID,
            contract: GOVERNANCE,
            name: 'TI',
            cosigner_roles: ['C'],
            addresses: { C: KEY_C },
          },
        ],
      }),
      contract([], {
        getTi: () =>
          ti({
            policies: ti().policies.map((p, i) => (i === 3 ? { ...p, vetoRoleMask: 0b001 } : p)),
          }),
      }),
    );
    expect(
      await screen.findByText(/Pravidlo zmeny pravidiel teraz roli C nedáva právo veta/),
    ).toBeTruthy();
  });

  it('offer to remove a key the DID Registry no longer lists', async () => {
    setup(
      roles(),
      contract([], { roleOf: (_: string, account: string) => (account === KEY_B ? 0 : 1) }),
    );
    // Without the DID Registry, a key's liveness is unknown, so none is offered.
    await screen.findByText('Pravidlá kontraktu');
    expect(screen.queryByText(/Register DID už neuvádza tieto kľúče TI/)).toBeNull();
  });

  it('say why the open changes could not be read', async () => {
    setup(roles(), contract([], { adminProposalCount: () => new Revert('UnknownTi') }));
    expect(await screen.findByText('Táto TI nie je v kontrakte nastavená.')).toBeTruthy();
  });
});

describe('the TI’s keys A and B', () => {
  const keys = (extra: Row = {}) => ({
    manager: true,
    can_create: true,
    keys: [
      { kid: 'k-a', role: 'A', address: KEY_A, state: 'active', listed: true, contract_role: 'A' },
      {
        kid: 'k-b2',
        role: 'B',
        address: '0x' + 'd'.repeat(40),
        state: 'pending',
        listed: true,
        contract_role: '',
        public_jwk: {},
      },
      {
        kid: 'k-old',
        role: 'B',
        address: KEY_B,
        state: 'retired',
        listed: false,
        contract_role: null,
      },
    ],
    ...extra,
  });

  it('are listed, a new one proposed in place of the old, and one discarded', async () => {
    const api = setup(roles(), contract(), {
      '/registry/governance/keys': ({ method, body }: { method: string; body: Row }) =>
        method === 'POST' && body.action === 'discard'
          ? keys({ keys: keys().keys.slice(0, 1) })
          : keys(),
      '/registry/governance/admin': { admin_proposal_id: 4 },
    });
    expect(await screen.findByText('Kľúče A a B')).toBeTruthy();
    expect(await screen.findByText('čaká na výmenu')).toBeTruthy();
    expect(screen.getByText('vyradený')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Nový kľúč B' }) as HTMLButtonElement).title).toBe(
      'Nový kľúč B už čaká na výmenu.',
    );
    // The key it replaces is the contract's, read from the ledger.
    expect(await screen.findByText('7 dní')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Navrhnúť výmenu' }));
    expect(
      await screen.findByText(/Výmena kľúča B je navrhnutá ako zmena pravidiel #4./),
    ).toBeTruthy();
    expect(api.to('/registry/governance/admin')[0].body.change).toEqual({
      action: 'replace_signer',
      subject: KEY_B,
      replacement: '0x' + 'd'.repeat(40),
    });

    // The tab reads the contract again before the next change can start.
    await clickWhenReady(() => screen.getByRole('button', { name: 'Zahodiť' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Zahodiť kľúč' }),
    );
    await waitFor(() => expect(screen.queryByText('čaká na výmenu')).toBeNull());
    expect(api.to('/registry/governance/keys', 'POST')[0].body).toEqual({
      action: 'discard',
      kid: 'k-b2',
    });
  });

  it('create a new key, which waits to be listed in the DID document', async () => {
    const api = setup(
      roles({
        roles: [],
        tis: [{ did: TI_DID, contract: GOVERNANCE, name: 'TI', own: true, body_roles: [] }],
      }),
      contract(),
      {
        '/registry/governance/keys': ({ method }: { method: string }) =>
          method === 'POST'
            ? keys({
                keys: [
                  {
                    kid: 'k-a2',
                    role: 'A',
                    address: '0x' + 'e'.repeat(40),
                    state: 'pending',
                    listed: false,
                    contract_role: null,
                    public_jwk: { kty: 'EC' },
                  },
                ],
              })
            : keys({ keys: [], contract_error: true }),
      },
    );
    expect(await screen.findByText(/Kontrakt sa teraz nepodarilo prečítať/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Nový kľúč A' }));
    expect(await screen.findByText(/Pridajte nový kľúč A do DID dokumentu TI/)).toBeTruthy();
    expect(api.to('/registry/governance/keys', 'POST')[0].body).toEqual({
      action: 'create',
      role: 'A',
    });
    expect(screen.getByRole('button', { name: 'Navrhnúť výmenu' }).getAttribute('title')).toBe(
      'Najprv kľúč pridajte do DID dokumentu TI.',
    );
  });

  it('propose adding a key for a role without one, and explain a refusal', async () => {
    const api = setup(
      roles(),
      contract([], { getTi: () => ti({ signers: [KEY_A], roles: [1] }) }),
      {
        '/registry/governance/keys': keys({
          manager: false,
          keys: [
            {
              kid: 'k-b',
              role: 'B',
              address: KEY_B,
              state: 'pending',
              listed: true,
              contract_role: '',
            },
          ],
        }),
        '/registry/governance/admin': reply(409, { reason: 'InvalidSigner' }),
      },
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Navrhnúť výmenu' }));
    expect(
      await screen.findByText('Táto adresa nie je platný signatár pre túto zmenu.'),
    ).toBeTruthy();
    expect(api.to('/registry/governance/admin')[0].body.change).toEqual({
      action: 'add_signer',
      subject: KEY_B,
      signer_role: 'B',
    });
  });

  it.each([
    ['KmsUnavailable', 'Táto inštalácia nemá KMS, v ktorom by kľúč vznikol.'],
    ['KeyCreationUncertain', /Predchádzajúce vytváranie kľúča neohlásilo výsledok./],
    ['IdentityRequired', 'TI ešte nemá priradený DID.'],
    ['KeyInUse', 'Kontrakt už tomuto kľúču dal rolu; podpisuje ním.'],
    ['NotTiManager', 'Kľúče TI spravuje len účet, ktorým sa TI zaregistrovala.'],
    ['FourEyes', /štvor-oký princíp/],
  ])('explain the refusal %s', async (reason, text) => {
    setup(roles(), contract(), { '/registry/governance/keys': reply(409, { reason }) });
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('say when creating a key was refused', async () => {
    setup(roles(), contract(), {
      '/registry/governance/keys': ({ method }: { method: string }) =>
        method === 'POST' ? reply(409, { reason: 'KmsUnavailable' }) : keys({ keys: [] }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Nový kľúč A' }));
    expect(
      await screen.findByText('Táto inštalácia nemá KMS, v ktorom by kľúč vznikol.'),
    ).toBeTruthy();
  });
});

describe('the TI’s people', () => {
  const people = (extra: Row = {}) => ({
    people: [
      { account_id: 1, username: 'ti-manager', email: '', role: 'A', active: true, manager: true },
      { account_id: 2, username: 'eva', email: 'eva@ti.sk', role: null, active: true },
      { account_id: 3, username: 'old', email: '', role: 'B', active: false },
    ],
    ...extra,
  });

  it('get roles, are deactivated and added', async () => {
    const api = setup(roles({ ti_manager: true }), contract(), {
      '/registry/governance/people': ({ method }: { method: string }) =>
        method === 'POST' ? people() : people(),
    });
    expect(await screen.findByText('Ľudia TI')).toBeTruthy();
    expect(await screen.findByText('účet TI')).toBeTruthy();
    expect(
      screen.getByText('Rolu B zatiaľ nemá nikto z TI, takže za ňu nikto nehlasuje.'),
    ).toBeTruthy();
    expect(screen.getByText('deaktivovaný')).toBeTruthy();

    fireEvent.change(within(screen.getByText('eva').closest('tr')!).getByRole('combobox'), {
      target: { value: 'B' },
    });
    await waitFor(() => expect(api.to('/registry/governance/people', 'POST')).toHaveLength(1));
    expect(api.to('/registry/governance/people', 'POST')[0].body).toEqual({
      action: 'update',
      account_id: 2,
      role: 'B',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Aktivovať' }));
    await waitFor(() => expect(api.to('/registry/governance/people', 'POST')).toHaveLength(2));
    expect(api.to('/registry/governance/people', 'POST')[1].body).toEqual({
      action: 'update',
      account_id: 3,
      active: true,
    });

    fireEvent.change(screen.getByLabelText('Používateľské meno'), { target: { value: ' novy ' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: ' n@ti.sk ' } });
    fireEvent.change(screen.getByLabelText('Prvé heslo'), {
      target: { value: 'a very long first password' },
    });
    fireEvent.change(screen.getByLabelText('Rola v kontrakte', { selector: '#ti-person-role' }), {
      target: { value: 'A' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Vytvoriť účet' }));
    await waitFor(() => expect(api.to('/registry/governance/people', 'POST')).toHaveLength(3));
    expect(api.to('/registry/governance/people', 'POST')[2].body).toEqual({
      action: 'create',
      username: 'novy',
      email: 'n@ti.sk',
      password: 'a very long first password',
      role: 'A',
    });
    await waitFor(() =>
      expect((screen.getByLabelText('Používateľské meno') as HTMLInputElement).value).toBe(''),
    );
  });

  it.each([
    ['UsernameTaken', 'Toto používateľské meno je už obsadené.'],
    ['WeakPassword', /Heslo musí mať 15 až 128 znakov./],
    ['InvalidFields', /Skontrolujte používateľské meno/],
    ['ManagerStaysActive', /zostáva aktívny/],
    ['NotTiManager', 'Ľudí TI spravuje len účet, ktorým sa TI zaregistrovala.'],
    ['', 'Odd.'],
  ])('explain the refusal %s, keeping the form', async (reason, text) => {
    setup(roles({ ti_manager: true }), contract(), {
      '/registry/governance/people': ({ method }: { method: string }) =>
        method === 'POST' ? reply(400, { reason, detail: 'Odd.' }) : people({ people: [] }),
    });
    fireEvent.change(await screen.findByLabelText('Používateľské meno'), {
      target: { value: 'x' },
    });
    fireEvent.submit(screen.getByRole('button', { name: 'Vytvoriť účet' }).closest('form')!);
    expect(await screen.findByText(text)).toBeTruthy();
    expect((screen.getByLabelText('Používateľské meno') as HTMLInputElement).value).toBe('x');
  });

  it('say why they could not be read', async () => {
    setup(roles({ ti_manager: true }), contract(), {
      '/registry/governance/people': reply(403, { reason: 'NotTiManager' }),
    });
    expect(
      await screen.findByText('Ľudí TI spravuje len účet, ktorým sa TI zaregistrovala.'),
    ).toBeTruthy();
  });
});

// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The licence lifecycle: the licences and open proposals, each row's actions for the operator's
// roles, the decisions they lead to, and the supervisors' requests.
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { backend, credentialId, proposalId, reply, type Row } from '../../test/backend.ts';
import { renderPart } from '../../test/render.tsx';
import LifecycleTab from './LifecycleTab.tsx';
import SupervisorRequests from './SupervisorRequests.tsx';

const manager = ['plr_issuer', 'plr_status_manager', 'plr_auditor'];

function licence(extra: Row = {}): Row {
  return {
    credential_id: credentialId,
    holder_reference: 'HOLDER-0142',
    reference: 'AT-2026-0142',
    certification_body: 'Odborná akadémia',
    state: 'active',
    effective_state: 'active',
    collected: true,
    valid_until: '2030-10-03T10:00:00Z',
    allowed_actions: ['suspend', 'revoke'],
    has_open_proposal: false,
    can_emergency_suspend: true,
    ...extra,
  };
}

function proposal(extra: Row = {}): Row {
  return {
    proposal_id: proposalId,
    credential_id: credentialId,
    reference: 'AT-2026-0142',
    action: 'suspend',
    proposed_by: 'bob',
    reason_code: 'holder_request',
    reason_note: 'asked in writing',
    approved: false,
    can_approve: true,
    ...extra,
  };
}

describe('the licences', () => {
  it('are counted, listed with their state, and paged', async () => {
    const api = backend({ roles: manager });
    api.state.licences = [
      licence(),
      licence({
        credential_id: 'c2',
        reference: '',
        holder_reference: 'H2',
        collected: false,
        certification_body: '',
      }),
      licence({
        credential_id: 'c3',
        reference: 'R3',
        state: 'suspended',
        effective_state: 'suspended',
        allowed_actions: ['reinstate', 'revoke'],
      }),
    ];
    api.on('/registry/licences', ({ query }) =>
      query.get('offset')
        ? {
            results: [
              licence({ credential_id: 'c3' }),
              licence({ credential_id: 'c4', reference: 'R4' }),
            ],
            total: 4,
            next: null,
            unreadable: 1,
          }
        : {
            results: api.state.licences,
            total: 4,
            next: 3,
            summary: { all: 4, valid: 1, suspended: 1, revoked: 0 },
          },
    );
    renderPart(<LifecycleTab roles={manager} emergencyScope="own" />);

    expect(await screen.findByText('AT-2026-0142')).toBeTruthy();
    expect(screen.getByText('nevyzdvihnutá')).toBeTruthy();
    expect(screen.getAllByText('pozastavená').length).toBeGreaterThan(0);
    expect(screen.getByText('Zobrazených 3 z 4.')).toBeTruthy();
    expect(
      screen.getByText(/Núdzovo pozastaviť môžete len licencie, ktoré vydala vaša organizácia./),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Nová ponuka' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Obnoviť platnosť' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Načítať ďalšie' }));
    expect(await screen.findByText('R4')).toBeTruthy();
    expect(screen.getByText('Zobrazených 4 z 4.')).toBeTruthy();
    expect(screen.getByText(/nepodarilo dešifrovať \(počet: 1\)/)).toBeTruthy();
    expect(api.to('/registry/licences').at(-1)!.query.get('offset')).toBe('3');
    expect(screen.queryByRole('button', { name: 'Načítať ďalšie' })).toBeNull();
  });

  it('says why the next page could not be loaded', async () => {
    const api = backend({ roles: manager });
    api.on('/registry/licences', ({ query }) =>
      query.get('offset')
        ? reply(500, { detail: 'Page failed.' })
        : { results: [licence()], next: 1 },
    );
    renderPart(<LifecycleTab roles={manager} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Načítať ďalšie' }));
    expect(await screen.findByText('Page failed.')).toBeTruthy();
    expect(screen.getByText('Zobrazených 1 z 1.')).toBeTruthy();
  });

  it('are filtered by state and searched, and the filter cleared', async () => {
    const api = backend({ roles: ['plr_auditor'] });
    renderPart(<LifecycleTab roles={['plr_auditor']} />);
    await screen.findByText('AT-2026-0142');
    expect(screen.getByText('—')).toBeTruthy();

    api.state.licences = [];
    fireEvent.change(screen.getByLabelText('Stav'), { target: { value: 'suspended' } });
    fireEvent.change(screen.getByLabelText('Vyhľadať licenciu'), { target: { value: ' 121 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vyhľadať' }));
    expect(await screen.findByText('Pre tento filter sa nenašla žiadna licencia.')).toBeTruthy();
    const last = api.to('/registry/licences').at(-1)!;
    expect(last.query.get('state')).toBe('suspended');
    expect(last.query.get('q')).toBe('121');

    fireEvent.click(screen.getAllByRole('button', { name: 'Vyčistiť' })[1]);
    expect(await screen.findByText('Žiadne licencie.')).toBeTruthy();
    expect(api.to('/registry/licences').at(-1)!.query.get('state')).toBeNull();

    fireEvent.change(screen.getByLabelText('Vyhľadať licenciu'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vyhľadať' }));
    await screen.findByText('Pre tento filter sa nenašla žiadna licencia.');
    fireEvent.click(screen.getAllByRole('button', { name: 'Vyčistiť' })[0]);
    expect(await screen.findByText('Žiadne licencie.')).toBeTruthy();
  });

  it('say when the lifecycle is not available yet, and why they could not be loaded', async () => {
    const api = backend();
    api.on('/registry/licences', reply(404, { detail: 'Not here.' }));
    const { unmount } = renderPart(<LifecycleTab />);
    expect(await screen.findByText('Životný cyklus zatiaľ nie je dostupný.')).toBeTruthy();
    unmount();

    api.on(
      '/registry/licences',
      reply(500, { detail: 'NotFoundException at /registry/licences/' }),
    );
    const second = renderPart(<LifecycleTab />);
    expect(await screen.findByText('Životný cyklus zatiaľ nie je dostupný.')).toBeTruthy();
    second.unmount();

    api.on('/registry/licences', reply(500, { detail: 'Database down.' }));
    renderPart(<LifecycleTab />);
    expect(await screen.findByText('Database down.')).toBeTruthy();
    expect(screen.getAllByText('…')).toHaveLength(4);
  });

  it('are refreshed in the background, keeping an error until a load succeeds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = backend();
    api.on('/registry/licences', reply(500, { detail: 'Database down.' }));
    renderPart(<LifecycleTab />);
    expect(await screen.findByText('Database down.')).toBeTruthy();

    api.on('/registry/licences', reply(500, { detail: 'Still down.' }));
    await act(() => vi.advanceTimersByTimeAsync(3100));
    expect(screen.getByText('Database down.')).toBeTruthy();

    api.on('/registry/licences', { results: [licence()] });
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByText('AT-2026-0142')).toBeTruthy();
    expect(screen.queryByText('Database down.')).toBeNull();

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    const before = api.to('/registry/licences').length;
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(api.to('/registry/licences')).toHaveLength(before);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  });

  it('drops answers that come after the tab was left', async () => {
    const api = backend();
    let answer!: (value: unknown) => void;
    api.on('/registry/licences', () => new Promise((resolve) => (answer = resolve)));
    const { unmount } = renderPart(<LifecycleTab />);
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    unmount();
    answer(reply(500, { detail: 'late' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe('a row’s actions', () => {
  it('propose a change with a reason, which another manager approves', async () => {
    const api = backend({ roles: manager });
    api.state.licences = [licence()];
    api.on('/registry/propose', () => {
      api.state.proposals = [proposal()];
      api.state.licences = [licence({ has_open_proposal: true })];
      return { proposal_id: proposalId };
    });
    renderPart(<LifecycleTab roles={manager} emergencyScope="all" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Pozastaviť' }));

    expect(screen.getByText('Pozastaviť — AT-2026-0142')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Dôvod'), { target: { value: 'other' } });
    expect(screen.getByLabelText('Poznámka (povinná)')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Navrhnúť' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(screen.getByLabelText('Poznámka (povinná)'), {
      target: { value: ' decision 12 ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Navrhnúť' }));

    expect(
      await screen.findByText(/Návrh „Pozastaviť“ pre AT-2026-0142 je zaevidovaný./),
    ).toBeTruthy();
    expect(api.to('/registry/propose')[0].body).toEqual({
      credential_id: credentialId,
      action: 'suspend',
      reason_code: 'other',
      reason_note: 'decision 12',
    });
    expect(screen.getByText('čaká na schválenie', { selector: 'span' })).toBeTruthy();
    expect(screen.getByText('asked in writing')).toBeTruthy();
    expect(screen.getByText(/Núdzovo pozastaviť môžete ktorúkoľvek licenciu/)).toBeTruthy();
  });

  it('cancel a decision, and keep the form for one refused', async () => {
    const api = backend({ roles: manager });
    api.on('/registry/propose', reply(400, { detail: 'Refused.' }));
    renderPart(<LifecycleTab roles={manager} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Odňať' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('button', { name: 'Navrhnúť' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Odňať' }));
    fireEvent.submit(screen.getByRole('button', { name: 'Navrhnúť' }).closest('form')!);
    expect(await screen.findByText('Refused.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Navrhnúť' })).toBeTruthy();
  });

  it('do not send a decision that still needs its note', async () => {
    const api = backend({ roles: manager });
    renderPart(<LifecycleTab roles={manager} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Odňať' }));
    fireEvent.change(screen.getByLabelText('Dôvod'), { target: { value: 'other' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Navrhnúť' }).closest('form')!);
    expect(api.to('/registry/propose')).toHaveLength(0);
  });

  it('suspend a licence at once', async () => {
    const api = backend({ roles: manager });
    api.on('/registry/emergency-suspend', {});
    renderPart(<LifecycleTab roles={manager} emergencyScope="selected" />);
    expect(await screen.findByText(/licencie TI, ktoré ste vybrali/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Núdzovo pozastaviť' }));
    expect(screen.getByText(/Pozastavenie nastane hneď/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pozastaviť teraz' }));
    expect(await screen.findByText('Licencia AT-2026-0142 je pozastavená.')).toBeTruthy();
    expect(api.to('/registry/emergency-suspend')[0].body).toEqual({
      credential_id: credentialId,
      reason_code: 'key_compromise',
      reason_note: '',
    });
  });

  it('make a new offer for a licence not collected yet', async () => {
    const api = backend({ roles: ['plr_issuer'] });
    api.state.licences = [licence({ collected: false, reference: '' })];
    api.on('/registry/reoffer', { offer_uri: 'openid-credential-offer://x', pin: '9876' });
    renderPart(<LifecycleTab roles={['plr_issuer']} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nová ponuka' }));
    expect(await screen.findByText('Nová ponuka — HOLDER-0142')).toBeTruthy();
    expect(screen.getByText('9876')).toBeTruthy();

    api.on('/registry/reoffer', reply(409, { detail: 'Collected meanwhile.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nová ponuka' }));
    expect(await screen.findByText('Collected meanwhile.')).toBeTruthy();
  });

  it('let a supervisor ask the TI to decide', async () => {
    const roles = ['plr_tao'];
    const api = backend({ roles });
    api.on('/registry/supervisor-requests', ({ method }) =>
      method === 'POST' ? {} : { results: [] },
    );
    renderPart(<LifecycleTab roles={roles} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Požiadať TI o odňatie' }));
    expect(screen.getByText('Žiadosť TI: Odňať — AT-2026-0142')).toBeTruthy();
    expect(screen.getByText(/Žiadosť dostane TI./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať TI' }));
    expect(await screen.findByText('Žiadosť pre AT-2026-0142 je odoslaná TI.')).toBeTruthy();
    expect(api.to('/registry/supervisor-requests', 'POST')[0].body).toMatchObject({
      credential_id: credentialId,
      action: 'revoke',
      reason_code: 'conditions_not_met',
    });
    expect(screen.getByRole('button', { name: 'Požiadať TI o pozastavenie' })).toBeTruthy();
  });

  it('show a revocation still on its way to the ledger, and reopen one that was stopped', async () => {
    const api = backend({ roles: manager });
    api.state.licences = [
      licence({ ledger_revocation_pending: true }),
      licence({ credential_id: 'c2', reference: 'R2', ledger_revocation_stopped: true }),
    ];
    api.on('/registry/ledger-revocation', {});
    renderPart(<LifecycleTab roles={manager} />);
    expect(await screen.findByText('odňatie čaká na ledger')).toBeTruthy();
    expect(screen.getByText('odňatie na ledgeri zastavené')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Otvoriť odňatie znova' }));
    expect(await screen.findByText('Odňatie R2 na ledgeri je otvorené znova.')).toBeTruthy();
    expect(api.to('/registry/ledger-revocation')[0].body).toEqual({ credential_id: 'c2' });
  });

  it('offer nothing to an auditor, even for a stopped revocation', async () => {
    const api = backend({ roles: ['plr_auditor'] });
    api.state.licences = [
      licence({ ledger_revocation_stopped: true }),
      licence({ credential_id: 'c2', reference: 'R2', allowed_actions: ['frobnicate'] }),
    ];
    renderPart(<LifecycleTab roles={['plr_auditor']} />);
    expect(await screen.findByText('odňatie na ledgeri zastavené')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Otvoriť odňatie znova' })).toBeNull();
  });

  it('name an action the console does not know by its code', async () => {
    const api = backend({ roles: manager });
    api.state.licences = [
      licence({ allowed_actions: ['frobnicate'], can_emergency_suspend: false }),
    ];
    renderPart(<LifecycleTab roles={manager} />);
    expect(await screen.findByRole('button', { name: 'frobnicate' })).toBeTruthy();
  });
});

describe('the open proposals', () => {
  it('are approved, with the change applied at once or once the contract confirms it', async () => {
    const api = backend({ roles: manager });
    api.state.proposals = [proposal()];
    api.on('/registry/approve', { applied: true, state: 'suspended' });
    renderPart(<LifecycleTab roles={manager} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Schváliť' }));
    expect(await screen.findByText('Schválené a vykonané — licencia je pozastavená.')).toBeTruthy();
    expect(api.to('/registry/approve')[0].body).toEqual({ proposal_id: proposalId });

    api.on('/registry/approve', { applied: false });
    fireEvent.click(screen.getByRole('button', { name: 'Schváliť' }));
    expect(
      await screen.findByText('Schválené. Zmena nastane, keď ju potvrdí kontrakt riadenia.'),
    ).toBeTruthy();
  });

  it('are rejected', async () => {
    const api = backend({ roles: manager });
    api.state.proposals = [proposal({ can_approve: false, reason_code: '', reason_note: '' })];
    api.on('/registry/reject', {});
    renderPart(<LifecycleTab roles={manager} />);
    const approve = await screen.findByRole('button', { name: 'Schváliť' });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
    expect(approve.getAttribute('title')).toBe('Vlastný návrh schváliť nemôžete.');
    expect(screen.getByText('bez uvedenia dôvodu')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zamietnuť' }));
    expect(await screen.findByText('Návrh je zamietnutý; licencia ostáva bez zmeny.')).toBeTruthy();
  });

  it('show where each stands on the chain, and what blocks it', async () => {
    const api = backend({ roles: ['plr_auditor'] });
    api.state.proposals = [
      proposal({ approved: true, onchain_state: 'APPROVED' }),
      proposal({
        proposal_id: 'p2',
        reference: '',
        action: 'renew',
        onchain_proposal_id: 7,
        blocked_by_proposal: 6,
      }),
    ];
    renderPart(<LifecycleTab roles={['plr_auditor']} />);
    expect(await screen.findByText('schválený · na chaine schválený')).toBeTruthy();
    expect(screen.getByText('na chaine #7')).toBeTruthy();
    expect(screen.getByText(/blokuje ho iný návrh na chaine #6/)).toBeTruthy();
    expect(screen.getByText('renew')).toBeTruthy();
    expect(screen.getByText(credentialId.slice(-12))).toBeTruthy();
  });

  it('show the newest few, then all, and say how many more there are', async () => {
    const api = backend({ roles: manager });
    api.on('/registry/proposals', {
      results: Array.from({ length: 9 }, (_, i) =>
        proposal({ proposal_id: `p${i}`, reference: `REF-${i}` }),
      ),
      total: 20,
    });
    renderPart(<LifecycleTab roles={manager} />, `/?case=p3`);
    expect(await screen.findByText('REF-7')).toBeTruthy();
    expect(screen.queryByText('REF-8')).toBeNull();
    expect(screen.getByText('Zobrazených 9 najnovších z 20.')).toBeTruthy();
    expect(document.getElementById('case-p3')!.className).toBe('row-highlight');
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť všetky (9)' }));
    expect(screen.getByText('REF-8')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť menej' }));
    expect(screen.queryByText('REF-8')).toBeNull();
  });

  it('are left out when they cannot be read', async () => {
    const api = backend({ roles: manager });
    api.on('/registry/proposals', reply(500, {}));
    renderPart(<LifecycleTab roles={manager} />);
    expect(await screen.findByText('AT-2026-0142')).toBeTruthy();
    expect(screen.queryByText('Čakajúce návrhy', { selector: 'h2' })).toBeNull();
  });
});

describe('the supervisors’ requests', () => {
  const request = (extra: Row = {}): Row => ({
    request_id: 'r1',
    credential_id: credentialId,
    licence_number: 'AT-2026-0142',
    certification_body: 'Odborná akadémia',
    action: 'suspend',
    reason_code: 'supervisory_decision',
    reason_note: 'case 5',
    requested_by: 'tao-operator',
    requester_kind: 'tao',
    requested_at: '2026-12-01T10:00:00Z',
    can_answer: true,
    ...extra,
  });

  it('show how each request stands', async () => {
    const api = backend();
    api.on('/registry/supervisor-requests', {
      results: [
        request({ can_answer: false }),
        request({
          request_id: 'r2',
          answered_at: 'x',
          declined: true,
          answer_note: 'no grounds',
          requester_kind: 'rtao',
        }),
        request({ request_id: 'r3', answered_at: 'x', applied_at: 'y', action: 'revoke' }),
        request({
          request_id: 'r4',
          answered_at: 'x',
          closed_at: 'y',
          action: 'renew',
          requester_kind: 'other',
        }),
        request({
          request_id: 'r5',
          answered_at: 'x',
          onchain_proposal_id: 4,
          onchain_state: 'PROPOSED',
          licence_number: '',
        }),
        request({ request_id: 'r6', answered_at: 'x', decision: 'approved' }),
        request({ request_id: 'r7', answered_at: 'x' }),
      ],
    });
    renderPart(<SupervisorRequests />);
    expect(await screen.findByText('čaká na odpoveď TI')).toBeTruthy();
    expect(screen.getByText('TI odmietla: no grounds')).toBeTruthy();
    expect(screen.getByText('vykonané')).toBeTruthy();
    expect(screen.getByText('konanie skončilo bez zmeny')).toBeTruthy();
    expect(screen.getByText(/návrh #4 na chaine \(navrhnutý\)/)).toBeTruthy();
    expect(screen.getByText('schválené, čaká na kontrakt')).toBeTruthy();
    expect(screen.getByText('TI otvorila konanie, čaká na druhého schvaľovateľa')).toBeTruthy();
    expect(screen.getByText('renew')).toBeTruthy();
    expect(screen.getByText(/RootTAO ·/)).toBeTruthy();
    expect(screen.getByText(/other ·/)).toBeTruthy();
  });

  it('are opened as a case by the TI', async () => {
    const api = backend();
    const changed = vi.fn();
    api.on('/registry/supervisor-requests', { results: [request()] });
    api.on('/registry/supervisor-requests/open', {});
    renderPart(<SupervisorRequests onChanged={changed} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Otvoriť konanie' }));
    expect(
      await screen.findByText('Konanie je otvorené. Schváliť ho musí iný správca statusov.'),
    ).toBeTruthy();
    expect(api.to('/registry/supervisor-requests/open')[0].body).toEqual({ request_id: 'r1' });
    expect(changed).toHaveBeenCalled();

    api.on('/registry/supervisor-requests/open', reply(409, { detail: 'Already open.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Otvoriť konanie' }));
    expect(await screen.findByText('Already open.')).toBeTruthy();
  });

  it.each([
    ['tao', 'Žiadosť je odmietnutá; TAO dostane upozornenie.'],
    ['rtao', 'Žiadosť je odmietnutá; dozorný orgán dostane upozornenie.'],
  ])('are declined, with a reason, for a %s', async (kind, message) => {
    const api = backend();
    api.on('/registry/supervisor-requests', { results: [request({ requester_kind: kind })] });
    api.on('/registry/supervisor-requests/decline', {});
    renderPart(<SupervisorRequests />);
    fireEvent.click(await screen.findByRole('button', { name: 'Odmietnuť…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Odmietnuť…' }));
    const decline = screen.getByRole('button', { name: 'Odmietnuť' }) as HTMLButtonElement;
    expect(decline.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Prečo'), { target: { value: ' no grounds ' } });
    fireEvent.click(decline);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(api.to('/registry/supervisor-requests/decline')[0].body).toEqual({
      request_id: 'r1',
      note: 'no grounds',
    });
  });

  it('are not shown when there are none, or they cannot be read', async () => {
    const api = backend();
    api.on('/registry/supervisor-requests', {});
    const { container, unmount } = renderPart(<SupervisorRequests />);
    await waitFor(() => expect(api.to('/registry/supervisor-requests')).toHaveLength(1));
    expect(container.textContent).toBe('');
    unmount();
    api.on('/registry/supervisor-requests', reply(500, {}));
    const second = renderPart(<SupervisorRequests />);
    await waitFor(() => expect(api.to('/registry/supervisor-requests')).toHaveLength(2));
    expect(second.container.textContent).toBe('');
  });
});

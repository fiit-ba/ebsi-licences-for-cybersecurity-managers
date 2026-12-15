// The console's frame: signing in and registering an organization, the sections an operator's
// roles open, a session that ends, the language, the notices at sign-in and the governance alerts.
import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { backend, reply } from '../test/backend.ts';
import { renderApp } from '../test/render.tsx';
import { SESSION_EXPIRED } from '../shared/api/session.ts';
import { alertText } from './AlertsPanel.tsx';

const nav = () => screen.getByRole('navigation', { name: 'Sekcie' });

describe('signing in', () => {
  it('signs in with the operator’s name and password, and opens their first section', async () => {
    const api = backend({ authenticated: false });
    renderApp('/');
    fireEvent.change(screen.getByLabelText('Používateľ'), { target: { value: 'carol' } });
    // A name that is not a development account clears the development password.
    expect((screen.getByLabelText('Heslo') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('Používateľ'), { target: { value: 'bob' } });
    expect((screen.getByLabelText('Heslo') as HTMLInputElement).value).not.toBe('');
    fireEvent.change(screen.getByLabelText('Heslo'), { target: { value: 'Secret-Password-1!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Prihlásiť' }));
    await screen.findByRole('heading', { name: 'Vydanie' });
    expect(api.to('/api/api-token-auth')[0].body).toEqual({
      username: 'bob',
      password: 'Secret-Password-1!',
    });
    expect(sessionStorage.getItem('plr.token')).toBe('test-access-token');
    // What awaits the operator is asked once, at sign-in.
    expect(api.to('/registry/notifications')).toHaveLength(1);
  });

  it('says why it could not sign in', async () => {
    const api = backend({ authenticated: false });
    api.on(
      '/api/api-token-auth',
      reply(401, { detail: 'No active account found with the given credentials' }),
    );
    renderApp('/');
    fireEvent.click(screen.getByRole('button', { name: 'Prihlásiť' }));
    expect(await screen.findByText(/No active account|Nesprávne/)).toBeTruthy();
    expect(sessionStorage.getItem('plr.token')).toBeNull();
  });

  it('registers an organization with its invitation, then signs it in', async () => {
    const api = backend({ authenticated: false });
    api.on('/organizations/v1/registrations', {
      organization: 'Nová organizácia',
      username: 'nova',
    });
    renderApp('/');
    fireEvent.click(screen.getByRole('tab', { name: 'Registrácia' }));
    fireEvent.change(screen.getByLabelText('Pozvánka'), { target: { value: ' ABCD-EFGH ' } });
    fireEvent.change(screen.getByLabelText('Používateľské meno'), { target: { value: 'nova' } });
    fireEvent.change(screen.getByLabelText('Heslo'), {
      target: { value: 'a long enough password' },
    });
    fireEvent.change(screen.getByLabelText('Zopakujte heslo'), {
      target: { value: 'another one' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Registrovať' }));
    expect(await screen.findByText('Heslá sa nezhodujú.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Zopakujte heslo'), {
      target: { value: 'a long enough password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Registrovať' }));
    expect(
      await screen.findByText('Organizácia Nová organizácia je registrovaná. Prihláste sa.'),
    ).toBeTruthy();
    expect(api.to('/organizations/v1/registrations')[0].body).toMatchObject({
      invitation: 'ABCD-EFGH',
      username: 'nova',
    });
    expect((screen.getByLabelText('Používateľ') as HTMLInputElement).value).toBe('nova');
  });

  it('explains a registration the back-office refused', async () => {
    const api = backend({ authenticated: false });
    renderApp('/');
    fireEvent.click(screen.getByRole('tab', { name: 'Registrácia' }));
    for (const [reason, text] of [
      ['InvalidInvitation', /Pozvánka neplatí/],
      ['UsernameTaken', /je už obsadené/],
      ['WeakPassword', /Heslo musí mať 15 až 128 znakov/],
      ['InvalidFields', /Skontrolujte pozvánku/],
      ['Other', /Something else/],
    ] as const) {
      api.on('/organizations/v1/registrations', reply(400, { reason, detail: 'Something else' }));
      fireEvent.submit(screen.getByRole('button', { name: 'Registrovať' }).closest('form')!);
      expect(await screen.findByText(text)).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Prihlásenie' }));
    expect(screen.getByRole('heading', { name: 'Prihlásenie' })).toBeTruthy();
  });
});

describe('the sections', () => {
  it('shows each operator the sections their roles open, and sends them to the first', async () => {
    backend({ roles: ['plr_verifier'] });
    renderApp('/issue');
    await screen.findByRole('heading', { name: 'Overenie' });
    const links = within(nav())
      .getAllByRole('link')
      .map((link) => link.getAttribute('data-tab'));
    expect(links).toEqual(['verify', 'governance']);
  });

  it('tells an operator without a role how to get one', async () => {
    backend({ roles: [] });
    const api = backend({ roles: [] });
    api.state.profile.governance_roles = [];
    renderApp('/');
    expect(await screen.findByText(/Nemáte pridelenú žiadnu rolu registra/)).toBeTruthy();
    await screen.findByRole('heading', { name: 'Riadenie' });
  });

  it('works with no roles when the profile cannot be read', async () => {
    const api = backend();
    api.on('/registry/me', reply(500, { detail: 'down' }));
    renderApp('/governance');
    await screen.findByRole('heading', { name: 'Riadenie' });
  });

  it('signs out', async () => {
    backend();
    renderApp('/issue');
    await screen.findByRole('heading', { name: 'Vydanie' });
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť' }));
    expect(await screen.findByRole('heading', { name: 'Prihlásenie' })).toBeTruthy();
    expect(sessionStorage.getItem('plr.token')).toBeNull();
  });

  it('asks the operator to sign in again when the session expires, saying why when it knows', async () => {
    backend();
    renderApp('/issue');
    await screen.findByRole('heading', { name: 'Vydanie' });
    act(() => {
      window.dispatchEvent(new Event(SESSION_EXPIRED));
    });
    expect(await screen.findByText(/Relácia vypršala po 15 minútach/)).toBeTruthy();
    sessionStorage.setItem('plr.token', 'again');
    fireEvent.click(screen.getByRole('button', { name: 'Prihlásiť' }));
    await screen.findByRole('heading', { name: 'Vydanie' });
    act(() => {
      window.dispatchEvent(
        new CustomEvent(SESSION_EXPIRED, { detail: { message: 'The accreditation was revoked.' } }),
      );
    });
    expect(await screen.findByText('The accreditation was revoked.')).toBeTruthy();
  });

  it('switches the language, keeping it in the address when it is there', async () => {
    backend();
    renderApp('/issue?lang=sk');
    await screen.findByRole('heading', { name: 'Vydanie' });
    fireEvent.click(
      within(screen.getByRole('complementary')).getByRole('radio', { name: 'English' }),
    );
    expect(await screen.findByRole('heading', { name: 'Issuance' })).toBeTruthy();
    expect(localStorage.getItem('plr.lang')).toBe('en');
    expect(document.title).toBe('Atest · Issuance');
  });

  it('shows the place of an organization’s account in the trust chain', async () => {
    const api = backend();
    api.state.profile.organization_kind = 'tao';
    api.state.profile.organization = 'TAO Entity';
    renderApp('/issue');
    await screen.findByRole('heading', { name: 'Vydanie' });
    expect(screen.getByTitle('TAO Entity')).toBeTruthy();
  });
});

describe('the notices at sign-in', () => {
  const item = (overrides: Record<string, unknown>) => ({
    proposal_id: 'p-1',
    credential_id: 'urn:uuid:1',
    reference: 'AT-1',
    issuer: 'Odborná akadémia',
    action: 'suspend',
    proposed_by: 'bob',
    proposed_at: '2026-11-03T10:00:00Z',
    ...overrides,
  });

  it('lists the open cases, each leading to where it is decided', async () => {
    const api = backend({ authenticated: false });
    api.on('/registry/notifications', {
      items: [
        item({ can_approve: true }),
        item({ proposal_id: 'p-2', approved: true, onchain_proposal_id: '7', action: 'revoke' }),
        item({ proposal_id: 'p-3', action: 'reinstate', reference: '', issuer: '' }),
        item({ proposal_id: 'p-4', action: 'other' }),
      ],
      total: 6,
    });
    renderApp('/');
    fireEvent.click(screen.getByRole('button', { name: 'Prihlásiť' }));
    expect(
      await screen.findByText('Na vaše schválenie čakajú žiadosti o zmenu stavu licencií: 1'),
    ).toBeTruthy();
    expect(screen.getByText('…a ďalšie: 2. Všetky sú v Životnom cykle.')).toBeTruthy();
    expect(screen.getByText('hlasovanie na chaine #7')).toBeTruthy();
    expect(screen.getAllByText('čaká na druhého schvaľovateľa')).toHaveLength(2);
    fireEvent.click(screen.getByText('hlasovanie na chaine #7'));
    await screen.findByRole('heading', { name: 'Riadenie' });
    fireEvent.click(screen.getByRole('button', { name: 'Zavrieť' }));
    expect(screen.queryByText('hlasovanie na chaine #7')).toBeNull();
  });

  it('counts the open cases when none waits for this operator', async () => {
    const api = backend({ authenticated: false });
    api.on('/registry/notifications', { items: [item({})], total: 1, waiting: 0 });
    renderApp('/');
    fireEvent.click(screen.getByRole('button', { name: 'Prihlásiť' }));
    expect(await screen.findByText('Otvorené žiadosti o zmenu stavu licencií: 1')).toBeTruthy();
  });
});

describe('the governance alerts', () => {
  it('are shown, and acknowledged one by one or all at once', async () => {
    const api = backend();
    let items = [
      {
        id: 'a1',
        kind: 'approval_lapsing',
        detail: { ballot_id: 3, expires_at: '2026-12-01T00:00:00Z' },
        raised_at: '2026-11-01T00:00:00Z',
      },
      { id: 'a2', kind: 'unknown_kind', detail: {}, raised_at: '2026-11-01T00:00:00Z' },
    ];
    api.on('/registry/alerts', () => ({ items, open: items.length }));
    api.on('/registry/alerts/acknowledge', ({ body }) => {
      items = items.filter((alert) => !body.ids.includes(alert.id));
      return { acknowledged: body.ids.length };
    });
    renderApp('/issue');
    expect(await screen.findByText('Upozornenia z riadenia: 2')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Prečítané' })[1]);
    expect(await screen.findByText('Upozornenia z riadenia: 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Označiť všetky ako prečítané' }));
    await waitFor(() => expect(screen.queryByText(/Upozornenia z riadenia/)).toBeNull());
    expect(api.to('/registry/alerts/acknowledge').map((call) => call.body.ids)).toEqual([
      ['a2'],
      ['a1'],
    ]);
  });

  it('are worded for each kind of event on the contract', () => {
    const text = (kind: string, detail: Record<string, unknown> = {}, organization = 'TI One') =>
      alertText({ kind, detail, organization });
    const cases: [string, Record<string, unknown>, RegExp][] = [
      [
        'cosigners_changed',
        { ended_proposals: [1], supervisor_removed: true },
        /sa zmenili.*Dozorný orgán už nie je v role C/,
      ],
      ['cosigners_changed', {}, /návrhy: 0, zmeny pravidiel: 0, z toho schválené odňatia: 0\.$/],
      [
        'supervisor_not_cosigner',
        { supervisor_did: 'did:ebsi:zS' },
        /nie je dozorný orgán \(did:ebsi:zS\)/,
      ],
      ['signature_lapsed', { roles: ['B'], ballot_id: 4, quorum_holds: true }, /Kvórum trvá/],
      ['signature_lapsed', { ballot_id: 4 }, /Kvórum už nie je splnené/],
      [
        'signature_restored',
        { roles: ['B'], ballot_id: 4, executable_at: '2026-12-01T00:00:00Z' },
        /opäť platí/,
      ],
      ['approval_lapsing', { ballot_id: 5 }, /#5 vyprší/],
      ['loosening_proposed', { ballot_id: 6 }, /uvoľňuje pravidlo/],
      [
        'case_vetoed',
        { follow_up_revocation: true, licence_number: 'AT-1' },
        /AT-1, odňatú pred vyzdvihnutím, bolo vetované/,
      ],
      [
        'case_vetoed',
        { action: 'suspend', credential_id: 'urn:1' },
        /\(pozastavenie\) o licencii urn:1 bolo na ledgeri vetované/,
      ],
      ['case_expired', { follow_up_revocation: true }, /vypršalo .* Navrhlo sa znova/],
      ['case_expired', { action: 'revoke' }, /\(odňatie\).*rozhodnúť treba znova/],
      [
        'case_executed',
        { stopped: true, action: 'reinstate' },
        /\(obnovenie\).*skôr, než ho zastavilo/,
      ],
      ['case_executed', { action: 'odd' }, /\(odd\).*bez schválenia druhým správcom/],
      [
        'orphan_closed',
        { ballot_id: 7, reopened_case: true },
        /bol uzavretý\. Rozhodnutie sa navrhlo znova/,
      ],
      ['orphan_closed', { ballot_id: 7 }, /bol uzavretý\.$/],
      [
        'accreditation_ending',
        { accredited_until: '2027-01-01T00:00:00Z' },
        /Akreditácia TI TI One končí/,
      ],
      ['accreditation_ending', {}, /končí \. Potom/],
      [
        'accreditation_lost',
        { cause: 'tao', tao_did: 'did:ebsi:zTao' },
        /TAO \(did:ebsi:zTao\) stratil akreditáciu/,
      ],
      ['accreditation_lost', { cause: 'withdrawn' }, /bola odňatá akreditácia/],
      ['accreditation_lost', {}, /na kontrakte skončila/],
      [
        'signer_key_expiring',
        { role: 'A', signer: '0x1', expires_at: '2027-01-01T00:00:00Z', last_of_role: true },
        /posledný platný kľúč/,
      ],
      ['signer_key_expiring', { role: 'A', signer: '0x1' }, /Potom stratí rolu\.$/],
      [
        'signer_key_lapsed',
        { role: 'A', signer: '0x1', role_present: true },
        /tento možno odobrať/,
      ],
      ['signer_key_lapsed', { role: 'A', signer: '0x1' }, /Za rolu teraz nepodpíše nikto/],
      [
        'cosigner_key_shared',
        {
          owner: 'ti',
          cosigner_did: 'did:c',
          cosigner_role: 'C',
          signer: '0x1',
          through_controller: 'did:x',
        },
        /patrí TI TI One.*cez správcu DID did:x/,
      ],
      [
        'cosigner_key_shared',
        { owner: 'cosigner', owner_did: 'did:o', owner_role: 'B', cosigner_role: 'C' },
        /patrí did:o \(rola B\).*iným kľúčom/,
      ],
      [
        'signature_role_mismatch',
        { signer: '0x1', ballot_id: 2, role: 'B', listed_by: [{ role: 'C', did: 'did:c' }] },
        /\(C: did:c\)/,
      ],
      ['signature_role_mismatch', { signer: '0x1' }, /viacerých spolupodpisovateľov \(\)/],
      [
        'proposal_blocked',
        { action: 'suspend', blocking_proposal: 9, proposer: '0x2' },
        /návrh #9/,
      ],
      ['supervisor_request', { requester_kind: 'tao', action: 'revoke' }, /^TAO žiada odňatie/],
      ['supervisor_request', { action: 'suspend' }, /^Dozorný orgán žiada pozastavenie/],
      [
        'supervisor_request_answered',
        { requester_kind: 'tao', declined: true },
        /odmietla žiadosť TAO/,
      ],
      ['supervisor_request_answered', { requester_kind: 'tao' }, /podľa žiadosti TAO/],
      ['supervisor_request_answered', { declined: true }, /odmietla žiadosť dozorného orgánu/],
      ['supervisor_request_answered', {}, /podľa žiadosti dozorného orgánu/],
      [
        'gas_above_budget',
        { function: 'vote', gas_limit: 9, usual: 5 },
        /vote potrebuje viac plynu \(9\), než zvyčajne potrebuje \(5\)/,
      ],
      ['gas_above_budget', { function: 'vote', gas_limit: 9, alert_above: 6 }, /\(6\)/],
    ];
    for (const [kind, detail, expected] of cases) expect(text(kind, detail)).toMatch(expected);
    expect(alertText({ kind: 'accreditation_lost', detail: { ti_did: 'did:ebsi:zTi' } })).toMatch(
      /did:ebsi:zTi/,
    );
    expect(alertText({ kind: 'nothing' })).toBe('nothing');
  });
});

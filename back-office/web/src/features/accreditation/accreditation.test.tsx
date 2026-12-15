// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The trust chain a RootTAO or TAO keeps: selecting an organization with its invitation, its
// schemas, the end of a TI's accreditation, revoking it, and a TI's cosigners.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { backend, reply, type Row } from '../../test/backend.ts';
import { renderPart } from '../../test/render.tsx';
import AccreditationTab from './AccreditationTab.tsx';
import Cosigners from './Cosigners.tsx';

const schemas = [
  { credential_type: 'TrainingLicence', name: { sk: 'Školenie' } },
  { credential_type: 'AuditLicence', name: { sk: 'Audit' } },
];

function day(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ti(extra: Row = {}): Row {
  return {
    organization_id: 'ti-1',
    name: 'Odborná akadémia',
    kind: 'ti',
    contact_email: 'kontakt@akademia.sk',
    selected_by: 'tao-operator',
    selected_at: '2026-10-01T10:00:00Z',
    schemas: ['TrainingLicence', 'Unknown'],
    account: 'akademia',
    registered_at: '2026-10-02T10:00:00Z',
    did: 'did:ebsi:zTi',
    is_issuer: true,
    accredited_until: '2099-01-01T00:00:00Z',
    accredited: [],
    ...extra,
  };
}

function chain(extra: Row = {}): Row {
  return {
    organization: { kind: 'tao', name: 'Úrad' },
    selects: 'ti',
    available_schemas: schemas,
    accredited: [ti()],
    ...extra,
  };
}

function setup(answer: unknown = chain()) {
  const api = backend({ roles: ['plr_tao'] });
  api.on('/registry/trust-chain', answer);
  renderPart(<AccreditationTab />);
  return api;
}

const row = (name: string) =>
  screen.getByText(name, { selector: 'b' }).closest('tr') as HTMLElement;

describe('the trust chain', () => {
  it('shows the organizations a TAO selected, newest first, and how each stands', async () => {
    setup(
      chain({
        accredited: [
          ti(),
          ti({
            organization_id: 'ti-2',
            name: 'Bez účtu',
            account: '',
            did: '',
            selected_at: '2026-11-01T10:00:00Z',
            invitation_expires_at: '2099-01-01T00:00:00Z',
            accredited_until: null,
            schemas: [],
            contact_email: '',
            selected_by: null,
          }),
          ti({
            organization_id: 'ti-3',
            name: 'Vypršaná',
            account: '',
            invitation_expires_at: '2020-01-01T00:00:00Z',
            accredited_until: new Date(Date.now() + 3 * 86400000).toISOString(),
            selected_at: 'x',
          }),
          ti({
            organization_id: 'ti-4',
            name: 'Skončená',
            accreditation_ended: true,
            is_issuer: false,
            selected_at: 'x',
          }),
        ],
      }),
    );
    expect(await screen.findByText(/Vyberáte TI — organizácie/)).toBeTruthy();
    const names = screen.getAllByText(/Odborná akadémia|Bez účtu|Vypršaná|Skončená/, {
      selector: 'b',
    });
    expect(names.map((b) => b.textContent)).toEqual([
      'Bez účtu',
      'Odborná akadémia',
      'Skončená',
      'Vypršaná',
    ]);

    expect(within(row('Odborná akadémia')).getByText('registrovaná')).toBeTruthy();
    expect(within(row('Odborná akadémia')).getByText('Školenie')).toBeTruthy();
    expect(within(row('Odborná akadémia')).getByText('Unknown')).toBeTruthy();
    expect(within(row('Odborná akadémia')).getByText(/akreditácia platí do/)).toBeTruthy();
    expect(within(row('Bez účtu')).getByText('čaká na registráciu')).toBeTruthy();
    expect(within(row('Bez účtu')).getByText('bez schém')).toBeTruthy();
    expect(within(row('Bez účtu')).getByText('akreditácia bez obmedzenia')).toBeTruthy();
    expect(within(row('Bez účtu')).getAllByText('—')).toHaveLength(2);
    expect(within(row('Vypršaná')).getByText('pozvánka vypršala')).toBeTruthy();
    expect(within(row('Vypršaná')).getByText('akreditácia skončí o 3 dní')).toBeTruthy();
    expect(within(row('Skončená')).getByText('akreditácia skončila')).toBeTruthy();
    expect(
      within(row('Skončená')).getByText('v EBSI zatiaľ nie je nastavená ako vydavateľ'),
    ).toBeTruthy();
  });

  it('shows a RootTAO its TAOs, their contracts and their TIs', async () => {
    const api = setup(
      chain({
        organization: { kind: 'rtao', name: 'Ministerstvo' },
        selects: 'tao',
        accredited: [
          ti({
            organization_id: 'tao-1',
            name: 'Úrad',
            kind: 'tao',
            contracts: {
              governance: '0x1111111111111111111111111111111111111111',
              registry: '0x2222222222222222222222222222222222222222',
            },
            accredited: [
              ti({ selected_at: '' }),
              ti({
                organization_id: 'ti-9',
                name: 'Druhá TI',
                selected_at: '',
                contact_email: '',
                selected_by: null,
              }),
            ],
          }),
          ti({
            organization_id: 'tao-2',
            name: 'Nový úrad',
            kind: 'tao',
            contracts: null,
            selected_at: '2026-01-01T00:00:00Z',
          }),
          ti({
            organization_id: 'tao-3',
            name: 'Starý úrad',
            kind: 'tao',
            selected_at: '2025-01-01T00:00:00Z',
          }),
        ],
      }),
    );
    expect(await screen.findByText(/Vyberáte TAO; každý TAO potom vyberá TI/)).toBeTruthy();
    expect(screen.getByText('Vybrať TAO')).toBeTruthy();
    expect(screen.queryByLabelText('Akreditácia platí do')).toBeNull();
    expect(screen.getByText('0x1111…1111')).toBeTruthy();
    expect(screen.getByText('zatiaľ bez kontraktu')).toBeTruthy();
    expect(screen.getByText(/↳ Odborná akadémia/)).toBeTruthy();
    expect(screen.getByText(/↳ Druhá TI/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Spolupodpisovatelia' })).toBeNull();

    fireEvent.click(within(row('Úrad')).getByRole('button', { name: 'Schémy' }));
    expect(screen.getByText('Schéma odobratá TAO sa odoberie aj jeho TI.')).toBeTruthy();
    void api;
  });

  it('says when a TAO has selected nobody yet, or the account is not in the chain', async () => {
    const api = setup(chain({ accredited: [] }));
    expect(await screen.findByText('Zatiaľ nikto.')).toBeTruthy();
    void api;
  });

  it.each([
    ['NoOrganization', 'Tento účet nie je registrovaný za RootTAO ani TAO v reťazci dôvery.'],
    ['', 'Broken.'],
  ])('explains why it cannot be read (%s)', async (reason, message) => {
    setup(reply(403, { reason, detail: 'Broken.' }));
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('lets a TAO check its own accreditation in EBSI', async () => {
    const api = setup();
    api.on('/registry/trust-chain/ebsi', {
      accredited: true,
      did: 'did:ebsi:zTao',
      keys: [],
      accreditation: '',
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Vaša akreditácia v EBSI' }));
    expect(
      await screen.findByText('Kľúče vzniknú, keď sa organizácia zaregistruje pozvánkou.'),
    ).toBeTruthy();
    expect(screen.getByText(/Pridajte tieto kľúče do svojho DID dokumentu/)).toBeTruthy();
  });
});

describe('selecting an organization', () => {
  it('sends its name, DID, contact, schemas and end of accreditation, then shows its invitation', async () => {
    const api = setup();
    api.on('/registry/trust-chain/select', () => {
      api.on(
        '/registry/trust-chain',
        chain({
          accredited: [
            ti(),
            ti({
              organization_id: 'ti-new',
              name: 'Nová TI',
              account: '',
              selected_at: '2026-12-01T00:00:00Z',
            }),
          ],
        }),
      );
      return {
        organization_id: 'ti-new',
        name: 'Nová TI',
        kind: 'ti',
        invitation: 'INV-123',
        invitation_expires_at: '2026-12-20T00:00:00Z',
        accredited_until: '2027-12-01T00:00:00Z',
      };
    });
    const submit = (await screen.findByRole('button', {
      name: 'Vybrať a vytvoriť pozvánku',
    })) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Názov organizácie'), {
      target: { value: ' Nová TI ' },
    });
    fireEvent.change(screen.getByLabelText('DID organizácie'), {
      target: { value: ' did:ebsi:zNew ' },
    });
    fireEvent.change(screen.getByLabelText('Kontaktný e-mail (voliteľné)'), {
      target: { value: ' a@b.sk ' },
    });
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Akreditácia platí do'), { target: { value: day(30) } });
    fireEvent.click(screen.getByLabelText('Audit'));
    fireEvent.click(submit);

    expect(await screen.findByText('INV-123')).toBeTruthy();
    expect(screen.getByText(/Pozvánka pre Nová TI \(TI\):/)).toBeTruthy();
    expect(screen.getByText(/Akreditácia TI platí do/)).toBeTruthy();
    expect(screen.getByText(/Pre organizácie → Registrovať/)).toBeTruthy();
    expect(api.to('/registry/trust-chain/select')[0].body).toEqual({
      name: 'Nová TI',
      did: 'did:ebsi:zNew',
      contact_email: 'a@b.sk',
      schemas: ['TrainingLicence'],
      accredited_until: new Date(`${day(30)}T23:59:59`).toISOString(),
    });
    expect((screen.getByLabelText('Názov organizácie') as HTMLInputElement).value).toBe('');
  });

  it('selects a TAO without an end of accreditation', async () => {
    const api = setup(
      chain({ organization: { kind: 'rtao', name: 'M' }, selects: 'tao', available_schemas: [] }),
    );
    api.on('/registry/trust-chain/select', {
      organization_id: 'tao-9',
      name: 'Úrad 2',
      kind: 'tao',
      invitation: 'INV-9',
      invitation_expires_at: '2026-12-20T00:00:00Z',
    });
    expect(
      await screen.findByText('Zatiaľ nemáte žiadnu schému, ktorú by ste mohli prideliť.'),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Názov organizácie'), { target: { value: 'Úrad 2' } });
    fireEvent.submit(
      screen.getByRole('button', { name: 'Vybrať a vytvoriť pozvánku' }).closest('form')!,
    );
    await waitFor(() => expect(api.to('/registry/trust-chain/select')).toHaveLength(1));
    expect(api.to('/registry/trust-chain/select')[0].body).toEqual({
      name: 'Úrad 2',
      did: '',
      contact_email: '',
      schemas: [],
    });
  });

  it.each([
    [
      { reason: 'DidNotRegistered' },
      'Register DID tento DID nepozná. Organizácia ho musí najprv zaregistrovať svojou peňaženkou.',
    ],
    [{ reason: 'DidLength', length: 30 }, /tento má 30\./],
    [{ reason: 'DidLength' }, /tento má \?\./],
    [{ reason: 'DidTaken' }, 'Iná organizácia v registri už má tento DID.'],
    [{ fields: ['did'] }, 'DID nie je platný; má tvar did:ebsi:z….'],
    [{ fields: ['contact_email'] }, 'Kontaktný e-mail nie je platný.'],
    [{ reason: 'LifespanRequired' }, 'TI sa vyberá s dátumom, do ktorého je akreditovaný.'],
    [
      { reason: 'LifespanTooLong', codes: [365] },
      'Na tak dlho naraz akreditáciu udeliť nemožno (najviac 365 dní).',
    ],
    [
      { reason: 'LifespanTooLong' },
      'Na tak dlho naraz akreditáciu udeliť nemožno (najviac 1826 dní).',
    ],
    [{ detail: 'Other.' }, 'Other.'],
  ])('explains a refusal %o', async (json, message) => {
    const api = setup();
    api.on('/registry/trust-chain/select', reply(400, json));
    fireEvent.change(await screen.findByLabelText('Názov organizácie'), { target: { value: 'X' } });
    fireEvent.change(screen.getByLabelText('Akreditácia platí do'), { target: { value: day(30) } });
    fireEvent.submit(
      screen.getByRole('button', { name: 'Vybrať a vytvoriť pozvánku' }).closest('form')!,
    );
    expect(await screen.findByText(message)).toBeTruthy();
  });
});

describe('an organization’s row', () => {
  it('renews its invitation', async () => {
    const api = setup(
      chain({
        accredited: [
          ti({ account: '', organization_id: 'ti-2', kind: 'tao', name: 'Úrad bez účtu' }),
        ],
        selects: 'tao',
      }),
    );
    api.on('/registry/trust-chain/invitation', {
      invitation: 'INV-NEW',
      invitation_expires_at: '2026-12-30T00:00:00Z',
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Nová pozvánka' }));
    expect(await screen.findByText('INV-NEW')).toBeTruthy();
    expect(screen.getByText(/na prihlasovacej stránke tejto konzoly\.$/)).toBeTruthy();
    expect(api.to('/registry/trust-chain/invitation')[0].body).toEqual({ organization_id: 'ti-2' });

    api.on('/registry/trust-chain/invitation', reply(400, { detail: 'Too soon.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nová pozvánka' }));
    expect(await screen.findByText('Too soon.')).toBeTruthy();
  });

  it('changes its schemas, or keeps them when cancelled', async () => {
    const api = setup();
    api.on('/registry/trust-chain/schemas', {});
    fireEvent.click(await screen.findByRole('button', { name: 'Schémy' }));
    expect(screen.getByText('Schémy pre Odborná akadémia')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByText('Schémy pre Odborná akadémia')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Schémy' }));
    const box = (name: string) =>
      within(screen.getByText('Schémy pre Odborná akadémia').closest('td')!).getByLabelText(name);
    fireEvent.click(box('Školenie'));
    fireEvent.click(box('Audit'));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť schémy' }));
    await waitFor(() => expect(api.to('/registry/trust-chain/schemas')).toHaveLength(1));
    expect(api.to('/registry/trust-chain/schemas')[0].body).toEqual({
      organization_id: 'ti-1',
      schemas: ['Unknown', 'AuditLicence'],
    });
    await waitFor(() => expect(screen.queryByText('Schémy pre Odborná akadémia')).toBeNull());

    api.on('/registry/trust-chain/schemas', reply(400, { detail: 'Not yours.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Schémy' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť schémy' }));
    expect(await screen.findByText('Not yours.')).toBeTruthy();
  });

  it('moves the end of a TI’s accreditation, or ends it now', async () => {
    const api = setup(
      chain({
        accredited: [
          ti({ accreditation_ended: true }),
          ti({ organization_id: 'ti-2', name: 'Druhá' }),
        ],
      }),
    );
    api.on('/registry/trust-chain/lifespan', {});
    fireEvent.click(
      await within(await waitFor(() => row('Odborná akadémia'))).findByRole('button', {
        name: 'Akreditácia',
      }),
    );
    expect(screen.getByText(/Obnova po skončení ukončí na kontrakte riadenia/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ukončiť teraz' })).toBeNull();
    const date = screen.getByLabelText('Nový koniec akreditácie pre Odborná akadémia');
    fireEvent.change(date, { target: { value: day(100) } });
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť dátum' }));
    await waitFor(() => expect(api.to('/registry/trust-chain/lifespan')).toHaveLength(1));
    expect(api.to('/registry/trust-chain/lifespan')[0].body).toEqual({
      organization_id: 'ti-1',
      accredited_until: new Date(`${day(100)}T23:59:59`).toISOString(),
    });

    fireEvent.click(within(row('Druhá')).getByRole('button', { name: 'Akreditácia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    fireEvent.click(within(row('Druhá')).getByRole('button', { name: 'Akreditácia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ukončiť teraz' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('Ukončiť akreditáciu pre Druhá?')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zrušiť' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Ukončiť teraz' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Ukončiť akreditáciu' }),
    );
    await waitFor(() => expect(api.to('/registry/trust-chain/lifespan')).toHaveLength(2));
    expect(api.to('/registry/trust-chain/lifespan')[1].body).toEqual({
      organization_id: 'ti-2',
      end_now: true,
    });
  });

  it.each([
    ['LifespanInvalid', 'Dátum konca akreditácie nie je platný.'],
    ['LifespanInPast', 'Akreditácia nemôže skončiť v minulosti — ukončiť ju môžete hneď.'],
    ['AlreadyEnded', 'Akreditácia už skončila.'],
    ['NotYours', 'Akreditáciu TI predlžuje alebo ukončuje TAO, ktorý ho vybral.'],
  ])('explains why the end of accreditation was not changed (%s)', async (reason, message) => {
    const api = setup();
    api.on('/registry/trust-chain/lifespan', reply(400, { reason }));
    fireEvent.click(await screen.findByRole('button', { name: 'Akreditácia' }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť dátum' }));
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('opens its EBSI accreditation and its cosigners, and closes them again', async () => {
    const api = setup();
    api.on('/registry/trust-chain/ebsi', {
      accredited: false,
      did: 'did:ebsi:zTi',
      keys: [],
      accreditation: 'jwt',
    });
    api.on('/registry/cosigners', reply(500, { detail: 'Cosigners down.' }));
    fireEvent.click(await screen.findByRole('button', { name: 'EBSI' }));
    expect(await screen.findByText(/Akreditáciu ste vydali vy/)).toBeTruthy();
    expect(
      screen.getByText('Organizácia ich pridáva do svojho DID dokumentu svojou peňaženkou.'),
    ).toBeTruthy();
    expect(api.to('/registry/trust-chain/ebsi')[0].body).toEqual({ organization_id: 'ti-1' });
    fireEvent.click(screen.getByRole('button', { name: 'EBSI' }));
    expect(screen.queryByText(/Akreditáciu ste vydali vy/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Spolupodpisovatelia' }));
    expect(await screen.findByText('Cosigners down.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Spolupodpisovatelia' }));
    expect(screen.queryByText('Cosigners down.')).toBeNull();
  });

  it('revokes an organization’s accreditation, once it is understood that this is final', async () => {
    const api = setup(chain({ accredited: [ti({ kind: 'tao', name: 'Úrad' })] }));
    api.on('/registry/trust-chain/revoke', () => {
      api.on(
        '/registry/trust-chain',
        chain({
          accredited: [
            ti({
              kind: 'tao',
              name: 'Úrad',
              revoked: {
                own: true,
                revoked_at: '2026-12-01T00:00:00Z',
                reason: 'breach',
                note: 'case 9',
              },
            }),
          ],
        }),
      );
      return { suspended: 3 };
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Odňať' }));
    expect(screen.getByText(/TAO stratí akreditáciu natrvalo/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Odňať' }));

    const revoke = screen.getByRole('button', { name: 'Odňať akreditáciu' }) as HTMLButtonElement;
    expect(revoke.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Dôvod'), { target: { value: 'other' } });
    fireEvent.click(screen.getByLabelText(/Rozumiem, že odňatie je nevratné/));
    expect(revoke.disabled).toBe(true);
    fireEvent.submit(revoke.closest('form')!);
    expect(api.to('/registry/trust-chain/revoke')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Poznámka (povinná)'), {
      target: { value: ' case 9 ' },
    });
    fireEvent.click(revoke);

    expect(
      await screen.findByText(/Pozastavených licencií: 3; navrhnutých na odňatie: 0/),
    ).toBeTruthy();
    expect(api.to('/registry/trust-chain/revoke')[0].body).toEqual({
      organization_id: 'ti-1',
      reason: 'other',
      note: 'case 9',
    });
    expect(await screen.findByText('akreditácia odňatá')).toBeTruthy();
    expect(screen.getByText(/porušenie povinností akreditovanej organizácie: case 9/)).toBeTruthy();
    expect(
      screen.getByText('jeho TI stratili oprávnenie a ich licencie boli stiahnuté'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Odňať' })).toBeNull();
  });

  it('says why a revocation was refused', async () => {
    const api = setup();
    api.on('/registry/trust-chain/revoke', reply(403, { detail: 'Not yours.' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Odňať' }));
    expect(screen.getByText(/TI stratí akreditáciu natrvalo/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Rozumiem/));
    fireEvent.click(screen.getByRole('button', { name: 'Odňať akreditáciu' }));
    expect(await screen.findByText('Not yours.')).toBeTruthy();
  });

  it('shows a revocation by someone else, and a TI’s own', async () => {
    setup(
      chain({
        accredited: [
          ti({
            revoked: {
              own: false,
              organization: 'Úrad',
              organization_kind: 'tao',
              revoked_at: '2026-12-01T00:00:00Z',
            },
          }),
          ti({
            organization_id: 'ti-2',
            name: 'Druhá',
            revoked: { own: true, revoked_at: '2026-12-01T00:00:00Z', reason: 'dissolved' },
          }),
        ],
      }),
    );
    expect(await screen.findByText('bez oprávnenia')).toBeTruthy();
    expect(screen.getByText(/akreditácia Úrad \(TAO\) bola odňatá/)).toBeTruthy();
    expect(screen.getByText('jeho licencie boli stiahnuté')).toBeTruthy();
  });
});

describe('a TI’s cosigners', () => {
  const supervisor = 'did:ebsi:zSupervisor';
  function preview(extra: Row = {}): Row {
    return {
      supervisor_did: supervisor,
      accredited: true,
      complete: true,
      cosigners: [{ did: supervisor, role: 'C' }],
      shared_keys: [],
      ending: { proposals: [], approved_revocations: 0, rule_changes: [] },
      ...extra,
    };
  }
  function open(answer: unknown) {
    const api = backend({ roles: ['plr_tao'] });
    api.on('/registry/cosigners', answer);
    renderPart(<Cosigners organizationId="ti-1" />);
    return api;
  }

  it('adds one, warns about what the change ends, and changes them once confirmed', async () => {
    const ending = {
      proposals: [
        { id: 4, action: 'suspend', state: 'PROPOSED', expires_at: 1900000000 },
        { id: 5, action: 'mystery', state: 'APPROVED' },
      ],
      approved_revocations: 1,
      rule_changes: [{ id: 2, action: 'set_policy', state: 'PROPOSED' }],
    };
    const api = open(({ method }: { method: string }) =>
      method === 'POST'
        ? { transaction_hash: '0xabc', ended: { proposals: [1, 2], rule_changes: [3] } }
        : preview({ ending }),
    );
    expect(screen.getByText('Načítava sa…')).toBeTruthy();
    const change = (await screen.findByRole('button', {
      name: 'Zmeniť spolupodpisovateľov',
    })) as HTMLButtonElement;
    expect(change.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Pridať spolupodpisovateľa' }));
    expect(change.disabled).toBe(true);
    const dids = screen.getAllByLabelText('DID spolupodpisovateľa');
    fireEvent.change(dids[1], { target: { value: 'did:ebsi:did:ebsi:zX' } });
    expect(screen.getByText(/DID did:ebsi:did:ebsi:zX nemá tvar did:ebsi:z…/)).toBeTruthy();
    fireEvent.change(dids[1], { target: { value: 'did:ebsi:zMember' } });
    fireEvent.change(screen.getAllByLabelText('Rola')[1], { target: { value: 'D' } });
    expect(
      screen.getByText(/Zmena ukončí otvorené návrhy TI: 2, z toho schválené odňatia: 1/),
    ).toBeTruthy();
    fireEvent.click(change);

    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText(/návrh #4: pozastavenie, navrhnutý ·/)).toBeTruthy();
    expect(within(dialog).getByText('návrh #5: mystery, schválený')).toBeTruthy();
    expect(within(dialog).getByText('zmena pravidiel #2: zmena pravidla, navrhnutý')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Zmeniť a ukončiť návrhy' }));

    expect(
      await screen.findByText(
        /Spolupodpisovatelia sú zmenení \(transakcia 0xabc\). Ukončené návrhy: 2, zmeny pravidiel: 1./,
      ),
    ).toBeTruthy();
    expect(api.to('/registry/cosigners', 'POST')[0].body).toEqual({
      ti: 'ti-1',
      cosigners: [
        { did: supervisor, role: 'C' },
        { did: 'did:ebsi:zMember', role: 'D' },
      ],
      confirm_ending: { proposals: 2, rule_changes: 1 },
    });
    expect(api.to('/registry/cosigners', 'GET')[0].query.get('ti')).toBe('ti-1');
  });

  it('warns when the supervisor is not first or does not hold role C, and moves it first', async () => {
    open(
      preview({
        cosigners: [
          { did: 'did:ebsi:zOther', role: 'C' },
          { did: supervisor, role: 'D' },
        ],
        complete: false,
      }),
    );
    expect(await screen.findByText(/Uveďte dozorný orgán ako prvého/)).toBeTruthy();
    expect(screen.getByText(/Rolu C by nemal dozorný orgán/)).toBeTruthy();
    expect(screen.getByText(/Back-office ešte neprečítal všetky udalosti kontraktu/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dať dozorný orgán na prvé miesto' }));
    expect((screen.getAllByLabelText('DID spolupodpisovateľa')[0] as HTMLInputElement).value).toBe(
      supervisor,
    );
    fireEvent.click(screen.getAllByRole('button', { name: 'Odobrať' })[1]);
    expect(screen.getAllByLabelText('DID spolupodpisovateľa')).toHaveLength(1);
  });

  it.each([
    ['tao', /Vaša organizácia \(TAO\) nie je akreditovaná/],
    ['ti', /Kontrakt TI teraz nepovažuje za akreditovanú/],
  ])('explains it cannot change them without accreditation (%s)', async (loss, text) => {
    open(preview({ accredited: false, accreditation_loss: loss, supervisor_did: '' }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByText(/Rola C patrí dozornému orgánu \(—\)/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Zmeniť spolupodpisovateľov' }).getAttribute('title'),
    ).toBe('TI nie je na kontrakte akreditovaná; najprv ju predĺžte.');
  });

  it('names a key a cosigner shares with the TI', async () => {
    open(
      preview({
        shared_keys: [
          { cosigner: 'did:ebsi:zA', role: 'C', key: '0xK' },
          { cosigner: 'did:ebsi:zB', role: 'D', key: '0xL', throughController: 'did:ebsi:zCtl' },
        ],
      }),
    );
    expect(await screen.findByText(/uvádza kľúč 0xK/)).toBeTruthy();
    expect(screen.getByText(/má za správcu DID did:ebsi:zCtl/)).toBeTruthy();
  });

  it('lets no more cosigners be added than there are roles', async () => {
    open(
      preview({
        cosigners: 'CDEFGHIJ'
          .split('')
          .map((letter) => ({ did: `did:ebsi:z${letter}`, role: 'C' })),
      }),
    );
    expect(
      (
        (await screen.findByRole('button', {
          name: 'Pridať spolupodpisovateľa',
        })) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('shows what changed meanwhile, and explains a refusal', async () => {
    const changed = preview({
      ending: {
        proposals: [{ id: 9, action: 'revoke', state: 'PROPOSED' }],
        approved_revocations: 0,
        rule_changes: [],
      },
    });
    const answers = [
      reply(409, { reason: 'EndingChanged', preview: changed }),
      reply(409, { reason: 'NotASigner' }),
    ];
    open(({ method }: { method: string }) => (method === 'POST' ? answers.shift() : preview()));
    fireEvent.click(await screen.findByRole('button', { name: 'Odobrať' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pridať spolupodpisovateľa' }));
    fireEvent.change(screen.getByLabelText('DID spolupodpisovateľa'), {
      target: { value: 'did:ebsi:zNew' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Zmeniť spolupodpisovateľov' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zmeniť a ukončiť návrhy' }));
    expect(
      await within(screen.getByRole('alertdialog')).findByText(
        'Medzitým sa zmenilo, čo zmena ukončí. Skontrolujte to a potvrďte znova.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('návrh #9: odňatie, navrhnutý')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zmeniť a ukončiť návrhy' }));
    expect(
      await screen.findByText('Tento účet nie je signatárom kontraktu pre túto TI.'),
    ).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

void vi;

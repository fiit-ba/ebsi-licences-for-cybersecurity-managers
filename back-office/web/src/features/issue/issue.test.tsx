// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// Issuing a licence: the form a TI's schemas give, what the back-office is sent, and each
// refusal explained.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { backend, fields, reply } from '../../test/backend.ts';
import { renderPart } from '../../test/render.tsx';
import IssueTab from './IssueTab.tsx';

const offer = {
  offer_uri: 'openid-credential-offer://?credential_offer_uri=x',
  offer_expires_at: '2030-01-01T10:00:00Z',
  pin: '1234',
  issuer_did: 'did:ebsi:zTi',
  licence_number: 'AT-1',
};

function scheme(extra: Record<string, unknown> = {}, schemas?: unknown[]) {
  return {
    schemas: schemas ?? [
      {
        credential_type: 'TrainingLicence',
        name: { sk: 'Školenie', en: 'Training' },
        version: 1,
        fields,
      },
    ],
    organization: 'Odborná akadémia',
    accreditation_ended: false,
    ...extra,
  };
}

function day(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function fill() {
  fireEvent.change(await screen.findByLabelText('Interná referencia držiteľa'), {
    target: { value: '  HOLDER-1 ' },
  });
  fireEvent.change(screen.getByLabelText('Číslo licencie'), { target: { value: 'AT-1' } });
  fireEvent.change(screen.getByLabelText('Meno a priezvisko'), { target: { value: 'Ann' } });
}

const submit = () =>
  fireEvent.submit(screen.getByRole('button', { name: 'Vydať licenciu' }).closest('form')!);

describe('issuing a licence', () => {
  it('sends the claims filled in, then shows the offer and clears the form', async () => {
    const api = backend({ routes: { '/registry/trust-chain/ebsi': { status: 500, json: {} } } });
    api.on('/registry/licence-scheme', scheme({ accredited_until: '2099-01-01T00:00:00Z' }));
    api.on('/registry/issue', offer);
    renderPart(<IssueTab />);

    await fill();
    expect(screen.getByText(/Akreditácia vašej organizácie platí do/)).toBeTruthy();
    expect((screen.getByLabelText(/Rola/) as HTMLInputElement).readOnly).toBe(true);
    fireEvent.change(screen.getByLabelText('Platnosť do (voliteľné)'), {
      target: { value: day(10) },
    });
    submit();

    expect(await screen.findByText('Odovzdanie do peňaženky')).toBeTruthy();
    expect(screen.getByText('1234')).toBeTruthy();
    expect(screen.getByText('did:ebsi:zTi')).toBeTruthy();
    const [sent] = api.to('/registry/issue', 'POST');
    expect(sent.body).toEqual({
      credential_type: 'TrainingLicence',
      holder_reference: 'HOLDER-1',
      claims: {
        licenceNumber: 'AT-1',
        holderName: 'Ann',
        certificationBody: 'Odborná akadémia',
        role: 'Cybersecurity Manager',
      },
      valid_until: new Date(`${day(10)}T23:59:59`).toISOString(),
    });
    expect((screen.getByLabelText('Interná referencia držiteľa') as HTMLInputElement).value).toBe(
      '',
    );
  });

  it('refuses an end of validity in the past before asking the back-office', async () => {
    const api = backend();
    renderPart(<IssueTab />);
    await fill();
    fireEvent.change(screen.getByLabelText('Platnosť do (voliteľné)'), {
      target: { value: day(-1) },
    });
    submit();
    expect(
      await screen.findByText(
        'Platnosť do nemôže byť v minulosti — licencia by sa nedala vyzdvihnúť.',
      ),
    ).toBeTruthy();
    expect(api.to('/registry/issue')).toHaveLength(0);
  });

  it.each([
    ['InvalidClaims', 'Licencia nezodpovedá schéme. Skontrolujte vyznačené polia.'],
    ['NotATI', 'Vydávať môže len TI, ktorú vybral TAO. Tento účet nie je TI v reťazci dôvery.'],
    [
      'SchemaNotAccredited',
      'Vaša TI nie je akreditovaná na vydávanie tejto schémy. Pridelí vám ju váš TAO.',
    ],
    [
      'LicenceNumberTaken',
      'Licenciu s týmto číslom ste už vydali. Každá licencia TI má vlastné číslo.',
    ],
    ['LicenceNumberRequired', 'Licencia potrebuje číslo.'],
    [
      'IssuerChanged',
      'Vaša TI alebo jej schéma sa počas vydávania zmenila. Vydajte licenciu znova.',
    ],
    ['', 'Something else.'],
  ])('explains the refusal %s', async (reason, message) => {
    const api = backend();
    api.on(
      '/registry/issue',
      reply(400, { reason, detail: 'Something else.', missing: ['holderName'] }),
    );
    renderPart(<IssueTab />);
    await fill();
    submit();
    expect(await screen.findByText(message)).toBeTruthy();
    if (reason === 'InvalidClaims' || reason.startsWith('LicenceNumber')) {
      expect(screen.getByLabelText('Meno a priezvisko').getAttribute('aria-invalid')).toBe('true');
    }
  });

  it('marks nothing when a refusal lists no fields', async () => {
    const api = backend();
    api.on('/registry/issue', reply(400, { reason: 'InvalidClaims' }));
    api.fetch.mockClear();
    renderPart(<IssueTab />);
    await fill();
    submit();
    await screen.findByText('Licencia nezodpovedá schéme. Skontrolujte vyznačené polia.');
    expect(screen.getByLabelText('Meno a priezvisko').getAttribute('aria-invalid')).not.toBe(
      'true',
    );
  });

  it('opens the EBSI accreditation when the TI is not onboarded yet', async () => {
    const api = backend();
    api.on('/registry/issue', reply(409, { reason: 'NotOnboarded', detail: 'x' }));
    api.on('/registry/trust-chain/ebsi', {
      accredited: false,
      did: 'did:ebsi:zTi',
      keys: [],
      accreditation: '',
    });
    renderPart(<IssueTab />);
    await fill();
    submit();
    expect(await screen.findByText(/Vaša TI ešte nie je akreditovaná v EBSI/)).toBeTruthy();
    expect(await screen.findByText('čaká na zápis do TIR')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Akreditácia v EBSI' }).getAttribute('aria-expanded'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Akreditácia v EBSI' }));
    expect(screen.queryByText('čaká na zápis do TIR')).toBeNull();
  });

  it('stops issuing once the accreditation has ended', async () => {
    const api = backend();
    api.on(
      '/registry/issue',
      reply(403, { reason: 'AccreditationExpired', accredited_until: '2026-01-01T00:00:00Z' }),
    );
    renderPart(<IssueTab />);
    await fill();
    submit();
    expect(await screen.findByText(/Akreditácia vašej organizácie skončila/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Vydať licenciu' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('keeps the known end of accreditation when the refusal gives none', async () => {
    const api = backend();
    api.on('/registry/licence-scheme', scheme({ accredited_until: '2099-01-01T00:00:00Z' }));
    api.on('/registry/issue', reply(403, { reason: 'AccreditationExpired' }));
    renderPart(<IssueTab />);
    await fill();
    submit();
    expect(await screen.findByText(/Akreditácia vašej organizácie skončila .*2099/)).toBeTruthy();
  });

  it('warns that the accreditation ends soon, and says when it has ended', async () => {
    const api = backend();
    api.on(
      '/registry/licence-scheme',
      scheme({ accredited_until: new Date(Date.now() + 5 * 86400000).toISOString() }),
    );
    const { unmount } = renderPart(<IssueTab />);
    expect(await screen.findByText(/\(o 5 dní\)/)).toBeTruthy();
    unmount();

    api.on(
      '/registry/licence-scheme',
      scheme({ accredited_until: '2026-01-01T00:00:00Z', accreditation_ended: true }),
    );
    renderPart(<IssueTab />);
    expect(await screen.findByText(/Akreditácia vašej organizácie skončila/)).toBeTruthy();
  });

  it('says when the TI may issue no schema yet', async () => {
    const api = backend();
    api.on('/registry/licence-scheme', scheme({}, []));
    renderPart(<IssueTab />);
    expect(await screen.findByText(/zatiaľ nesmie vydávať žiadnu schému licencie/)).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Vydať licenciu' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    submit();
    expect(api.to('/registry/issue')).toHaveLength(0);
  });

  it('lets the TI choose among its schemas, each with its own fields', async () => {
    const api = backend();
    api.on(
      '/registry/licence-scheme',
      scheme({}, [
        {
          credential_type: 'TrainingLicence',
          name: { sk: 'Školenie', en: 'Training' },
          version: 1,
          fields,
        },
        {
          credential_type: 'AuditLicence',
          name: { sk: 'Audit', en: 'Audit' },
          version: 2,
          fields: [
            {
              key: 'issuedOn',
              kind: 'date',
              label: { sk: 'Dátum' },
              hint: {},
              required: false,
              default: '',
            },
            {
              key: 'hours',
              kind: 'integer',
              label: { sk: 'Hodiny' },
              hint: { sk: 'počet' },
              required: true,
              default: '',
            },
          ],
        },
      ]),
    );
    renderPart(<IssueTab />);
    const select = await screen.findByLabelText('Druh licencie');
    expect(screen.getByText('Audit (verzia 2)')).toBeTruthy();
    fireEvent.change(select, { target: { value: 'AuditLicence' } });
    expect((screen.getByLabelText('Hodiny') as HTMLInputElement).type).toBe('number');
    expect((screen.getByLabelText('Dátum (voliteľné)') as HTMLInputElement).type).toBe('date');
    fireEvent.change(select, { target: { value: 'Nothing' } });
    expect(screen.getByLabelText('Hodiny')).toBeTruthy();
  });

  it('says why the schemes could not be loaded', async () => {
    const api = backend();
    api.on('/registry/licence-scheme', reply(500, { detail: 'Down.' }));
    renderPart(<IssueTab />);
    expect(await screen.findByText('Down.')).toBeTruthy();
  });

  it('drops an answer that comes after the tab was left', async () => {
    const api = backend();
    let answer!: (value: unknown) => void;
    api.on('/registry/licence-scheme', () => new Promise((resolve) => (answer = resolve)));
    const { unmount } = renderPart(<IssueTab />);
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    unmount();
    answer(scheme());
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe('the TI’s accreditation in EBSI', () => {
  const state = {
    accredited: true,
    did: 'did:ebsi:zTi',
    accreditation: 'eyJ.jwt',
    keys: [
      {
        kid: 'did:ebsi:zTi#sign',
        purpose: 'credential_signing',
        public_jwk: { kty: 'EC' },
        relationships: ['assertionMethod'],
        listed: true,
      },
      { kid: 'did:ebsi:zTi#x', purpose: 'other', public_jwk: {}, relationships: [], listed: false },
    ],
  };

  async function open(answer: unknown) {
    const api = backend();
    api.on('/registry/trust-chain/ebsi', answer);
    renderPart(<IssueTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Akreditácia v EBSI' }));
    return api;
  }

  it('lists the keys to add and lets the TI download and copy its accreditation', async () => {
    const writeText = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const api = await open(state);

    expect(await screen.findByText('akreditovaná v EBSI')).toBeTruthy();
    expect(screen.getByText('podpisovanie poverení')).toBeTruthy();
    expect(screen.getByText('other')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stiahnuť akreditáciu (.jwt)' }));
    expect(click).toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
    fireEvent.click(screen.getByRole('button', { name: 'Kopírovať' }));
    expect(writeText).toHaveBeenCalledWith('eyJ.jwt');
    fireEvent.click(screen.getByRole('button', { name: 'Skontrolovať v EBSI' }));
    await waitFor(() => expect(api.to('/registry/trust-chain/ebsi')).toHaveLength(2));
    expect(api.to('/registry/trust-chain/ebsi')[0].body).toEqual({});
  });

  it.each([
    ['EbsiUnavailable', 'Registre EBSI nie sú v tejto inštalácii nastavené.'],
    ['RegistryUnavailable', 'Registre EBSI sa teraz nepodarilo skontrolovať. Skúste to znova.'],
    ['NotYours', 'Akreditáciu môže skontrolovať len organizácia sama alebo tá, ktorá ju vybrala.'],
    ['', 'Odd.'],
  ])('explains the refusal %s', async (reason, message) => {
    await open(reply(409, { reason, detail: 'Odd.' }));
    expect(await screen.findByText(message)).toBeTruthy();
  });
});

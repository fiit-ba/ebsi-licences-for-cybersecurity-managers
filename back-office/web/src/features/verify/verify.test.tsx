// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// Verifying a licence: asking the holder's wallet for it with a QR code, or connecting to the
// wallet from the QR code it shows, and the outcome and evidence either way.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { backend, reply, type Row } from '../../test/backend.ts';
import { renderPart } from '../../test/render.tsx';
import VerifyTab, { CredentialEvidence, Outcome } from './VerifyTab.tsx';
import ScanHolder from './ScanHolder.tsx';

const mockQr = vi.hoisted(() => ({ value: '' as string | null, toDataURL: vi.fn() }));
vi.mock('jsqr', () => ({ default: () => (mockQr.value === null ? null : { data: mockQr.value }) }));
vi.mock('qrcode', () => ({ default: { toDataURL: mockQr.toDataURL } }));

const exchange = JSON.stringify({ type: 'PlrPresentationExchange', host: '10.0.0.2' });

beforeEach(() => {
  mockQr.value = '';
  mockQr.toDataURL.mockReset();
  mockQr.toDataURL.mockResolvedValue('data:image/png;base64,QR');
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  })) as never;
});

function done(extra: Row = {}): Row {
  return {
    status: 'done',
    outcome: 'VALID',
    verified: true,
    created_at: '2026-12-01T10:00:00Z',
    credential_types: ['TrainingLicence'],
    checks: { presentation_valid: true, signature_valid: true, holder_bound: false },
    credentials: [
      {
        state: 'VALID',
        attributes: { holderName: 'Ann', issuedOn: '2026-10-03' },
        checks: { signature_valid: true },
        valid_from: '2026-10-03T10:00:00Z',
        valid_until: '2030-10-03T10:00:00Z',
        issuer: 'did:ebsi:zTi',
        key_id: 'did:ebsi:zTi#sign',
        resolved_at: '2026-10-03T10:00:00Z',
        trust_chain: [
          { role: 'TI', did: 'did:ebsi:zTi' },
          { role: 'TAO', did: 'did:ebsi:zTao' },
          { role: 'root', did: 'did:ebsi:zRoot' },
          { role: 'Other', did: 'did:ebsi:zOther' },
        ],
        certification_body: {
          name: 'Odborná akadémia',
          issued_at: '2026-10-03T10:00:00Z',
          accredited_at_issuance: true,
          accredited_until_at_issuance: '2027-10-03T10:00:00Z',
        },
        schemas: ['https://schema/1'],
        ledger: { standing: 'valid', contract: '0xC', registered_at: 1, changed_at: 2 },
        checked_at: '2026-12-01T10:00:00Z',
      },
    ],
    ...extra,
  };
}

function api(routes: Row = {}) {
  return backend({
    routes: {
      '/registry/schemas': {
        schemas: [{ fields: [{ key: 'holderName', label: { sk: 'Meno' } }] }],
      },
      '/registry/schema-names': { schemas: [] },
      '/registry/presentation-offer': { offer_uri: 'openid4vp://?x', state: 'st-1' },
      '/registry/presentation-result': done(),
      '/registry/presentation-exchange': { state: 'ex-1' },
      ...routes,
    },
  });
}

describe('asking the holder’s wallet for a licence', () => {
  it('shows the QR code, waits for the holder, then the outcome and what they disclosed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = api({
      '/registry/schema-names': {
        schemas: [
          {
            credential_type: 'B',
            name: { sk: 'Béčko' },
            request: { mandatory: ['x'] },
            retired: false,
          },
          {
            credential_type: 'A',
            name: { sk: 'Áčko' },
            request: { optional: ['y'] },
            retired: true,
          },
          {
            credential_type: 'C',
            name: { sk: 'Céčko' },
            request: { mandatory: ['x'] },
            retired: false,
          },
          { credential_type: 'Empty', name: { sk: 'Nič' }, request: {} },
          { credential_type: 'None', name: { sk: 'Nič 2' } },
        ],
      },
    });
    const answers = [{ status: 'pending' }, done()];
    server.on('/registry/presentation-result', () => answers.shift());
    renderPart(<VerifyTab />);

    const select = await screen.findByLabelText('Druh licencie');
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      'Béčko',
      'Céčko',
      'Áčko (už sa nevydáva)',
    ]);
    fireEvent.change(select, { target: { value: 'C' } });
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));

    expect(await screen.findByAltText('QR kód so žiadosťou o predloženie')).toBeTruthy();
    expect(screen.getByText('st-1')).toBeTruthy();
    expect(screen.getByText('Čaká sa na držiteľa…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Nová žiadosť' })).toBeTruthy();
    expect(server.to('/registry/presentation-offer')[0].query.get('type')).toBe('C');

    await act(() => vi.advanceTimersByTimeAsync(4100));
    expect(
      await screen.findByText(/Licencia je platná: všetky podmienky 6.3 sú splnené./),
    ).toBeTruthy();
    expect(screen.getByText('TrainingLicence')).toBeTruthy();
    expect(screen.getByText('Meno')).toBeTruthy();
    expect(screen.getByText('Ann')).toBeTruthy();
    expect(screen.getByText('TI (vydavateľ)')).toBeTruthy();
    expect(screen.getByText('dôveryhodný koreň')).toBeTruthy();
    expect(screen.getByText('Other')).toBeTruthy();
    expect(screen.getByText('platný')).toBeTruthy();
    expect(screen.getByText(/platila — do/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Požiadať o predloženie' })).toBeTruthy();
  });

  it.each([
    ['declined', 'Držiteľ žiadosť v peňaženke odmietol.'],
    ['expired', 'Žiadosť vypršala bez odpovede. Vytvorte novú.'],
  ])('says when the request was %s', async (status, message) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api({ '/registry/presentation-result': { status } });
    renderPart(<VerifyTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));
    await screen.findByText('st-1');
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByAltText('QR kód so žiadosťou o predloženie')).toBeNull();
  });

  it('says why waiting for the result failed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api({ '/registry/presentation-result': reply(500, { detail: 'Lost.' }) });
    renderPart(<VerifyTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));
    await screen.findByText('st-1');
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(await screen.findByText('Lost.')).toBeTruthy();
  });

  it('says why the request could not be made, or its QR code drawn', async () => {
    const server = api({ '/registry/presentation-offer': reply(503, { detail: 'No verifier.' }) });
    renderPart(<VerifyTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));
    expect(screen.getByText('Vytvára sa QR žiadosť…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Vytvára sa žiadosť…' })).toBeTruthy();
    expect(await screen.findByText('No verifier.')).toBeTruthy();
    expect(server.to('/registry/presentation-offer')[0].query.get('type')).toBeNull();

    server.on('/registry/presentation-offer', { offer_uri: 'x', state: 's' });
    mockQr.toDataURL.mockReturnValue(new Promise(() => {}));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));
    await act(() => vi.advanceTimersByTimeAsync(5100));
    expect(
      await screen.findByText('QR kód sa nepodarilo pripraviť. Skúste vytvoriť novú žiadosť.'),
    ).toBeTruthy();
  });

  it('gives up on a request the back-office does not make in time', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api({ '/registry/presentation-offer': () => new Promise(() => {}) });
    renderPart(<VerifyTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));
    await act(() => vi.advanceTimersByTimeAsync(30100));
    expect(
      await screen.findByText(/Žiadosť o predloženie sa nepodarilo vytvoriť včas./),
    ).toBeTruthy();
  });

  it('drops what comes after the tab was left', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = api();
    let answer!: (value: unknown) => void;
    server.on('/registry/presentation-offer', () => new Promise((resolve) => (answer = resolve)));
    const { unmount } = renderPart(<VerifyTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    unmount();
    answer({ offer_uri: 'x', state: 's' });
    await act(() => vi.advanceTimersByTimeAsync(10));
  });

  it('shows what was disclosed only for a while, then says it was deleted', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const until = new Date(Date.now() + 15000).toISOString();
    const server = api({ '/registry/presentation-result': done({ attributes_until: until }) });
    renderPart(<VerifyTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));
    await screen.findByText('st-1');
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(await screen.findByText('Ann')).toBeTruthy();
    expect(screen.getByText(/, potom sa zmažú./)).toBeTruthy();

    // Polled again while they are shown: still there, then gone once the time is up.
    server.on('/registry/presentation-result', { status: 'pending' });
    await act(() => vi.advanceTimersByTimeAsync(10100));
    expect(screen.getByText('Ann')).toBeTruthy();
    server.on('/registry/presentation-result', reply(500, {}));
    await act(() => vi.advanceTimersByTimeAsync(10100));
    expect(
      await screen.findByText('Už sa nezobrazujú — uchovávajú sa len krátko po overení.'),
    ).toBeTruthy();
  });

  it('shows a fresh result when the holder withdrew what they disclosed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const until = new Date(Date.now() - 1000).toISOString();
    const server = api({ '/registry/presentation-result': done({ attributes_until: until }) });
    renderPart(<VerifyTab />);
    fireEvent.click(screen.getByRole('button', { name: 'Požiadať o predloženie' }));
    await screen.findByText('st-1');
    await act(() => vi.advanceTimersByTimeAsync(2100));
    await screen.findByText('Ann');
    server.on(
      '/registry/presentation-result',
      done({
        withdrawn_at: '2026-12-01T11:00:00Z',
        credentials: [{ ...done().credentials[0], attributes: null }],
      }),
    );
    await act(() => vi.advanceTimersByTimeAsync(10100));
    expect(await screen.findByText(/odvolal sprístupnenie údajov a tie sa vymazali/)).toBeTruthy();
  });

  it('works without schema names or labels from the back-office', async () => {
    const server = api({
      '/registry/schemas': reply(500, {}),
      '/registry/schema-names': reply(500, {}),
    });
    renderPart(<VerifyTab />);
    await waitFor(() => expect(server.to('/registry/schema-names')).toHaveLength(1));
    expect(screen.queryByLabelText('Druh licencie')).toBeNull();
  });

  it('ignores schema names that are not a list', async () => {
    const server = api({ '/registry/schema-names': { schemas: 'x' } });
    renderPart(<VerifyTab />);
    await waitFor(() => expect(server.to('/registry/schema-names')).toHaveLength(1));
    expect(screen.queryByLabelText('Druh licencie')).toBeNull();
  });
});

describe('the outcome', () => {
  it.each([
    ['SUSPENDED', /Licencia je pozastavená./],
    ['REVOKED', /Licencia bola odňatá./],
    ['EXPIRED', /Platnosť licencie uplynula/],
    ['NOT_YET_VALID', /ešte nenadobudla platnosť/],
    ['UNTRUSTED_ISSUER', /Vydavateľ nie je dôveryhodný/],
    ['INVALID_SIGNATURE', /Podpis licencie nie je platný/],
    ['STATUS_UNAVAILABLE', /Stav sa nedá s istotou určiť/],
    ['SOMETHING_NEW', /Overenie nemožno dokončiť./],
  ])('explains %s', (outcome, text) => {
    renderPart(
      <Outcome result={{ outcome, verified: false, detail: "The holder's exchange has closed" }} />,
    );
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByText('nie')).toBeTruthy();
    expect(
      screen.getByText('Výmena v peňaženke držiteľa sa skončila. Nech ukáže nový QR kód.'),
    ).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(10);
  });

  it('marks a condition that failed', () => {
    renderPart(<Outcome result={{ outcome: 'REVOKED', checks: { standing_valid: false } }} />);
    expect(screen.getByText('✗')).toBeTruthy();
  });
});

describe('the evidence for one licence', () => {
  const base = done().credentials[0];
  const show = (credential: Row, extra: Row = {}) =>
    renderPart(<CredentialEvidence credential={credential} index={1} count={2} {...extra} />);

  it('numbers it among several, and gives its reason when it is not valid', () => {
    show({ ...base, state: 'REVOKED', reason: "The holder's exchange has closed" });
    expect(screen.getByText(/Licencia 2 z 2/)).toBeTruthy();
    expect(
      screen.getByText('Výmena v peňaženke držiteľa sa skončila. Nech ukáže nový QR kód.'),
    ).toBeTruthy();
  });

  it.each([
    [
      { signature_valid: false },
      'Nezobrazujú sa — podpis neplatí, údaje nemožno pripísať vydavateľovi.',
    ],
    [{ holder_bound: false }, 'Nezobrazujú sa — licenciu nepredložil jej držiteľ.'],
    [{}, 'Nezobrazujú sa — overenie sa k nim nedostalo.'],
  ])('says why the data is not shown (%o)', (checks, text) => {
    show({ ...base, attributes: {}, checks });
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('says what was not evaluated', () => {
    show({ state: 'WEIRD', checks: undefined });
    expect(screen.getByText('Nevyhodnotený — overenie sa zastavilo pred ním.')).toBeTruthy();
    expect(screen.getByText('Nevyhodnotené.')).toBeTruthy();
    expect(
      screen.getByText('Nevyhodnotené — overenie sa zastavilo pred kontrolou stavu.'),
    ).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(1);
  });

  it.each([
    ['suspended', 'pozastavený'],
    ['revoked', 'odňatý'],
    [undefined, 'bez záznamu'],
  ])('shows the contract’s record as %s', (standing, text) => {
    show({ ...base, ledger: { ...base.ledger, standing } });
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('tells about the certification body: unknown, unlimited, ended or revoked', () => {
    const body = base.certification_body;
    const { unmount } = show({ ...base, certification_body: { recorded: false } });
    expect(screen.getByText(/Nezistený — licencia bola vydaná pred evidenciou TI/)).toBeTruthy();
    unmount();

    const second = show({
      ...base,
      certification_body: {
        ...body,
        accredited_at_issuance: false,
        accredited_until_at_issuance: null,
        in_force_now: false,
        accredited_until: '2026-11-01T00:00:00Z',
      },
    });
    expect(screen.getByText(/neplatila — bez obmedzenia/)).toBeTruthy();
    expect(screen.getByText(/akreditácia skončila/)).toBeTruthy();
    second.unmount();

    show({
      ...base,
      certification_body: {
        ...body,
        revoked_at: '2026-11-01T00:00:00Z',
        revoked_organization: 'Akadémia',
        revoked_organization_kind: 'tao',
      },
    });
    expect(screen.getByText(/akreditácia Akadémia \(TAO\) bola odňatá/)).toBeTruthy();
  });
});

describe('connecting to the holder’s wallet', () => {
  it('connects with the content of the QR code, waits for the holder and shows the outcome', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = api();
    const answers = [{ status: 'pending' }, done()];
    server.on('/registry/presentation-result', () => answers.shift());
    renderPart(<VerifyTab />);
    const connect = screen.getByRole('button', {
      name: 'Pripojiť sa k peňaženke',
    }) as HTMLButtonElement;
    expect(connect.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Obsah QR kódu'), {
      target: { value: ` ${exchange} ` },
    });
    fireEvent.click(connect);

    expect(await screen.findByText(/Peňaženka dostala žiadosť/)).toBeTruthy();
    expect(server.to('/registry/presentation-exchange')[0].body).toEqual({ invitation: exchange });
    await act(() => vi.advanceTimersByTimeAsync(4100));
    expect(await screen.findByText(/Licencia je platná/)).toBeTruthy();
    expect(screen.getByText('Ann')).toBeTruthy();
  });

  it.each([
    ['declined', 'Držiteľ žiadosť v peňaženke odmietol.'],
    ['expired', 'Výmena v peňaženke skončila. Nech držiteľ ukáže nový QR kód.'],
    ['unreachable', /Peňaženka držiteľa prestala odpovedať/],
    ['failed', 'Odpoveď peňaženky sa nepodarilo prečítať.'],
  ])('says when the exchange ended as %s', async (status, text) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api({ '/registry/presentation-result': { status } });
    renderPart(<ScanHolder type="A" onResult={() => {}} />);
    fireEvent.change(screen.getByLabelText('Obsah QR kódu'), { target: { value: exchange } });
    fireEvent.click(screen.getByRole('button', { name: 'Pripojiť sa k peňaženke' }));
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('says why it could not connect, or lost the exchange', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = api({
      '/registry/presentation-exchange': reply(502, { detail: 'Unreachable.' }),
    });
    renderPart(<ScanHolder type="A" onResult={() => {}} />);
    fireEvent.change(screen.getByLabelText('Obsah QR kódu'), { target: { value: exchange } });
    fireEvent.click(screen.getByRole('button', { name: 'Pripojiť sa k peňaženke' }));
    expect(await screen.findByText('Unreachable.')).toBeTruthy();
    expect(server.to('/registry/presentation-exchange')[0].body).toEqual({
      invitation: exchange,
      type: 'A',
    });

    server.on('/registry/presentation-exchange', { state: 'ex' });
    server.on('/registry/presentation-result', reply(500, { detail: 'Gone.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pripojiť sa k peňaženke' }));
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(await screen.findByText('Gone.')).toBeTruthy();
  });

  it.each([
    ['openid4vp://?request', /Toto je žiadosť overovateľa \(openid4vp\)/],
    ['openid-credential-offer://?x', /Toto je ponuka licencie na vyzdvihnutie/],
  ])('explains a QR code meant for the wallet: %s', async (value, text) => {
    const server = api();
    renderPart(<ScanHolder onResult={() => {}} />);
    fireEvent.change(screen.getByLabelText('Obsah QR kódu'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: 'Pripojiť sa k peňaženke' }));
    expect(screen.getByText(text)).toBeTruthy();
    expect(server.to('/registry/presentation-exchange')).toHaveLength(0);
  });

  it('reads the QR code from a photo', async () => {
    api();
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ width: 10, height: 10, close })),
    );
    const { container } = renderPart(<ScanHolder onResult={() => {}} />);
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Nahrať obrázok QR kódu' }));
    expect(click).toHaveBeenCalled();

    mockQr.value = null;
    fireEvent.change(input, { target: { files: [new File(['x'], 'qr.png')] } });
    expect(await screen.findByText('Na obrázku sa nenašiel QR kód.')).toBeTruthy();

    mockQr.value = exchange;
    fireEvent.change(input, { target: { files: [new File(['x'], 'qr.png')] } });
    expect(await screen.findByText(/Peňaženka dostala žiadosť/)).toBeTruthy();
    expect((screen.getByLabelText('Obsah QR kódu') as HTMLTextAreaElement).value).toBe(exchange);
    expect(close).toHaveBeenCalledTimes(2);

    fireEvent.change(input, { target: { files: [] } });
  });

  it('says when the photo cannot be read', async () => {
    api();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => Promise.reject(new Error('bad'))),
    );
    const { container } = renderPart(<ScanHolder onResult={() => {}} />);
    fireEvent.change(container.querySelector('input[type=file]')!, {
      target: { files: [new File(['x'], 'qr.png')] },
    });
    expect(await screen.findByText('Obrázok sa nepodarilo načítať.')).toBeTruthy();
  });

  it('scans with the camera, explaining other QR codes it sees, until it sees the wallet’s', async () => {
    api();
    const stop = vi.fn();
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    HTMLMediaElement.prototype.play = vi.fn(async () => {});
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
      configurable: true,
      get: () => 10,
    });
    Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', {
      configurable: true,
      get: () => 10,
    });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback),
    );
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const step = () => act(() => frames.shift()!(0));

    renderPart(<ScanHolder onResult={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Skenovať kamerou' }));
    expect(await screen.findByRole('button', { name: 'Zastaviť kameru' })).toBeTruthy();
    expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' } });

    mockQr.value = '';
    step();
    mockQr.value = 'https://example.org';
    step();
    expect(screen.getByText(/Kamera vidí iný QR kód/)).toBeTruthy();
    mockQr.value = 'openid4vp://x';
    step();
    expect(screen.getByText(/Toto je žiadosť overovateľa/)).toBeTruthy();
    mockQr.value = exchange;
    step();
    expect(stop).toHaveBeenCalled();
    expect(await screen.findByText(/Peňaženka dostala žiadosť/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Zastaviť kameru' })).toBeNull();
  });

  it('stops the camera when asked, and says when there is none', async () => {
    api();
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce({ getTracks: () => [] })
      .mockRejectedValueOnce(new Error('denied'));
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });
    HTMLMediaElement.prototype.play = vi.fn(async () => Promise.reject(new Error('autoplay')));
    Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', {
      configurable: true,
      get: () => 0,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      setTimeout(() => callback(0), 1000),
    );
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));

    renderPart(<ScanHolder onResult={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Skenovať kamerou' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Zastaviť kameru' }));
    fireEvent.click(screen.getByRole('button', { name: 'Skenovať kamerou' }));
    expect(await screen.findByText(/Kamera nie je dostupná./)).toBeTruthy();
  });

  it('offers no camera where the browser has none', () => {
    api();
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
    renderPart(<ScanHolder onResult={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Skenovať kamerou' })).toBeNull();
  });

  it('drops an exchange that started after the panel was left', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = api();
    let answer!: (value: unknown) => void;
    server.on(
      '/registry/presentation-exchange',
      () => new Promise((resolve) => (answer = resolve)),
    );
    const { unmount } = renderPart(<ScanHolder onResult={() => {}} />);
    fireEvent.change(screen.getByLabelText('Obsah QR kódu'), { target: { value: exchange } });
    fireEvent.click(screen.getByRole('button', { name: 'Pripojiť sa k peňaženke' }));
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    unmount();
    answer(reply(500, {}));
    await act(() => vi.advanceTimersByTimeAsync(10));
  });
});

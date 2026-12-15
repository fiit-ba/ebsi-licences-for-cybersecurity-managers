// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The frame around each section: the status bar with the ledger and the contract, and the
// boundary that keeps a failing section from taking the navigation with it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { backend, LedgerDown } from '../test/backend.ts';
import { GOVERNANCE, REGISTRY, ledger } from '../test/contract.ts';
import { renderPart } from '../test/render.tsx';
import ErrorBoundary from './ErrorBoundary.tsx';
import StatusBar from './StatusBar.tsx';

const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const execCommand = document.execCommand;

afterEach(() => {
  if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
  else delete (navigator as { clipboard?: unknown }).clipboard;
  document.execCommand = execCommand;
});

function withClipboard(writeText?: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText ? { writeText: vi.fn(writeText) } : undefined,
  });
}

function setup(props: Record<string, unknown> = {}) {
  const api = backend({});
  api.ledger(ledger({}, { head: 42 }));
  renderPart(<StatusBar {...props} />);
  return api;
}

describe('the status bar', () => {
  it('shows the ledger’s chain and latest block, and the contract and its registry', async () => {
    setup({ contract: GOVERNANCE });
    expect(await screen.findByText(/chain 31337 · blok 42/)).toBeTruthy();
    expect(await screen.findByText(REGISTRY)).toBeTruthy();
    expect(screen.getByText(GOVERNANCE)).toBeTruthy();
    // The back-office names the contract: the operator cannot change it.
    expect(screen.queryByRole('button', { name: 'Upraviť adresu kontraktu' })).toBeNull();
  });

  it('says when the ledger cannot be reached', async () => {
    const api = backend({});
    api.ledger(() => {
      throw new LedgerDown();
    });
    renderPart(<StatusBar contract="" />);
    expect(await screen.findByText('nedostupné')).toBeTruthy();
    expect(screen.getByText('nenastavený')).toBeTruthy();
  });

  it('polls the ledger, and stops once it is gone', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const api = setup();
    expect(await screen.findByText(/blok 42/)).toBeTruthy();
    api.ledger(ledger({}, { head: 43 }));
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(await screen.findByText(/blok 43/)).toBeTruthy();
  });

  it('shows nothing of a contract for a TAO, whose contracts are per TI', async () => {
    setup({ contract: GOVERNANCE, perTao: true });
    await screen.findByText(/blok 42/);
    expect(screen.queryByText('Kontrakt')).toBeNull();
  });

  it('lets the operator paste a contract when the back-office names none', async () => {
    const onContract = vi.fn();
    setup({ contract: '', onContract });
    fireEvent.click(screen.getByRole('button', { name: 'Nastaviť adresu kontraktu' }));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: ` ${GOVERNANCE} ` } });
    fireEvent.keyDown(input, { key: 'a' });
    expect(onContract).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(onContract).toHaveBeenCalledWith(GOVERNANCE);
    await screen.findByText(/blok 42/);
  });

  it('lets the operator change a pasted contract', async () => {
    const onContract = vi.fn();
    setup({ contract: GOVERNANCE, onContract });
    fireEvent.click(screen.getByRole('button', { name: 'Upraviť adresu kontraktu' }));
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe(GOVERNANCE);
    fireEvent.blur(screen.getByRole('textbox'));
    expect(onContract).toHaveBeenCalledWith(GOVERNANCE);
    await screen.findByText(/blok 42/);
  });

  it('copies an address, through the clipboard or the browser’s copy command', async () => {
    const write = vi.fn(async () => {});
    withClipboard(write);
    setup({ contract: GOVERNANCE });
    fireEvent.click(screen.getByRole('button', { name: 'Kopírovať adresu kontraktu' }));
    expect(await screen.findByText('Skopírované')).toBeTruthy();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(GOVERNANCE);

    // Plain HTTP: no clipboard, so the browser copies a selected text.
    withClipboard(async () => {
      throw new Error('Not allowed');
    });
    document.execCommand = vi.fn(() => true);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Kopírovať adresu registra licencií' }),
    );
    await waitFor(() => expect(document.execCommand).toHaveBeenCalledWith('copy'));
    expect(document.querySelector('textarea')).toBeNull();

    withClipboard();
    document.execCommand = vi.fn(() => false);
    fireEvent.click(screen.getByRole('button', { name: 'Kopírovať adresu kontraktu' }));
    expect(await screen.findByText('Kopírovanie zlyhalo')).toBeTruthy();
  });

  it('clears what it said about a copy after a while', async () => {
    withClipboard(async () => {});
    setup({ contract: GOVERNANCE });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.click(screen.getByRole('button', { name: 'Kopírovať adresu kontraktu' }));
    await act(async () => {});
    expect(screen.getByText('Skopírované')).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.queryByText('Skopírované')).toBeNull();
  });

  it('links the addresses to a block explorer, under the ledger’s own name', async () => {
    vi.stubEnv('VITE_LEDGER_EXPLORER', 'https://explorer.test/');
    vi.stubEnv('VITE_LEDGER_NAME', 'EBSI pilot');
    vi.resetModules();
    const { default: Bar } = await import('./StatusBar.tsx');
    const { renderPart: render } = await import('../test/render.tsx');
    const api = backend({});
    api.ledger(ledger({}, { head: 42 }));
    render(<Bar contract={GOVERNANCE} />);
    expect(screen.getByText('EBSI pilot')).toBeTruthy();
    const link = screen.getByRole('link', { name: /Kontrakt riadenia/ });
    expect(link.getAttribute('href')).toBe(`https://explorer.test/address/${GOVERNANCE}?tab=txs`);
    await screen.findByRole('link', { name: /Register licencií/ });
    vi.unstubAllEnvs();
  });
});

describe('the error boundary', () => {
  function Broken({ fail }: { fail: boolean }) {
    if (fail) throw new Error('Section failed.');
    return <p>Section works.</p>;
  }

  it('shows what failed, keeps the rest, and tries again', async () => {
    // In development React throws the error it caught again on the window: it is the one the
    // test raises, so the test takes it.
    const expected = (event: ErrorEvent) => event.preventDefault();
    window.addEventListener('error', expected);
    const { rerender } = renderPart(
      <ErrorBoundary resetKey="/a">
        <Broken fail />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Táto časť sa nepodarila zobraziť.')).toBeTruthy();
    expect(screen.getByText('Section failed.')).toBeTruthy();

    // The same section again: it fails again until it is fixed.
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(screen.getByText('Táto časť sa nepodarila zobraziť.')).toBeTruthy();

    // Another section: the boundary starts afresh.
    rerender(
      <ErrorBoundary resetKey="/b">
        <Broken fail={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Section works.')).toBeTruthy();
    window.removeEventListener('error', expected);
  });
});

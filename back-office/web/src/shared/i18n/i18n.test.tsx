// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The console's two languages: which one a tab starts in, switching, and the back-office's
// English messages in Slovak.
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import {
  I18nProvider,
  fieldErrors,
  formatDate,
  formatDateTime,
  getLang,
  getLocale,
  serverMessage,
  setLang,
  t,
  useI18n,
} from './index.ts';

async function fresh() {
  vi.resetModules();
  return import('./index.ts');
}

describe('the language a tab starts in', () => {
  it('is the one the address asks for', async () => {
    window.history.replaceState({}, '', '/?lang=en');
    localStorage.setItem('plr.lang', 'sk');
    const i18n = await fresh();
    expect(i18n.getLang()).toBe('en');
    expect(localStorage.getItem('plr.lang')).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('is the one last chosen, when the address asks for none it knows', async () => {
    window.history.replaceState({}, '', '/?lang=de');
    localStorage.setItem('plr.lang', 'en');
    expect((await fresh()).getLang()).toBe('en');
  });

  it('is Slovak otherwise, and still when storage is blocked', async () => {
    localStorage.setItem('plr.lang', 'fr');
    expect((await fresh()).getLang()).toBe('sk');

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const blocked = await fresh();
    expect(blocked.getLang()).toBe('sk');
    expect(blocked.setLang('en')).toBe('en');
  });

  it('is Slovak when the address cannot be read', async () => {
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { href: 'not a url' } });
    try {
      expect((await fresh()).getLang()).toBe('sk');
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });
});

describe('switching', () => {
  it('translates, fills in parameters and formats dates in the language chosen', () => {
    expect(t('Vydať licenciu')).toBe('Vydať licenciu');
    expect(getLocale()).toBe('sk-SK');
    expect(setLang('en')).toBe('en');
    expect(getLang()).toBe('en');
    expect(getLocale()).toBe('en-GB');
    expect(t('Vydať licenciu')).toBe('Issue licence');
    expect(t('Text with no translation')).toBe('Text with no translation');
    expect(t('{0} of {1}, {name}', [1, 2])).toBe('1 of 2, {name}');
    expect(t('{name}', { name: 'Ann' })).toBe('Ann');
    expect(formatDate('2026-10-03T10:00:00Z')).toBe('03/10/2026');
    expect(formatDate('')).toBe('—');
    expect(formatDateTime(0)).toContain('1970');
    expect(formatDateTime(null)).toBe('—');
  });

  it('ignores a language it does not have, and the one already chosen', () => {
    expect(setLang('de')).toBe('sk');
    expect(setLang('sk')).toBe('sk');
  });

  it('re-renders what uses the language', () => {
    function Shown() {
      const { lang, locale, t: translate } = useI18n();
      return <p>{`${lang} ${locale} ${translate('Vydať licenciu')}`}</p>;
    }
    render(
      <I18nProvider>
        <Shown />
      </I18nProvider>,
    );
    expect(screen.getByText('sk sk-SK Vydať licenciu')).toBeTruthy();
    act(() => {
      setLang('en');
    });
    expect(screen.getByText('en en-GB Issue licence')).toBeTruthy();
  });

  it('works outside the provider, in the language active then', () => {
    function Shown() {
      const { lang, formatDate: format } = useI18n();
      return <p>{`${lang} ${format('')}`}</p>;
    }
    setLang('en');
    render(<Shown />);
    expect(screen.getByText('en —')).toBeTruthy();
  });
});

describe('the back-office’s messages', () => {
  it('are put in Slovak, keeping what varies', () => {
    expect(serverMessage('You have not been assigned role A (group TI).')).toBe(
      'Nemáte pridelenú rolu A (skupina TI).',
    );
    expect(serverMessage('A suspension needs one of these reasons: x, y.')).toBe(
      'Úkon pozastavenia potrebuje jeden z týchto dôvodov: x, y.',
    );
    expect(serverMessage("REVOKED — The holder's exchange has closed")).toMatch(/^REVOKED — /);
    expect(serverMessage("REVOKED — The holder's exchange has closed")).not.toContain('exchange');
  });

  it('stay as they are when unknown, empty or in English', () => {
    expect(serverMessage('Something new.')).toBe('Something new.');
    expect(serverMessage(undefined)).toBe('');
    expect(serverMessage('  ')).toBe('');
    setLang('en');
    expect(serverMessage('You have not been assigned role A (group TI).')).toBe(
      'You have not been assigned role A (group TI).',
    );
  });

  it('list field errors line by line', () => {
    expect(
      fieldErrors({ name: ['Required.', 'Too short.'], email: ['Invalid.'], n: 1, m: [1] }),
    ).toBe('name: Required. Too short.\nemail: Invalid.');
    expect(fieldErrors(null)).toBe('');
    expect(fieldErrors('text')).toBe('');
    expect(fieldErrors(['a'])).toBe('');
  });
});

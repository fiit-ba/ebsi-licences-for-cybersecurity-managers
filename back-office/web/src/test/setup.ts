// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// Each console unit test starts from a signed-out tab in Slovak, with nothing left from the last.
import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';
import { setLang } from '../shared/i18n/index.ts';

// jsdom lays nothing out, so it has no scrolling into view.
Element.prototype.scrollIntoView = () => {};

afterEach(() => {
  cleanup();
  setLang('sk');
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

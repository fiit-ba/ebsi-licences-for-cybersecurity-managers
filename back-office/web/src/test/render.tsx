// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The console as main.tsx mounts it, at a path of the test's choosing.
import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import App from '../app/App.tsx';
import { I18nProvider } from '../shared/i18n/index.ts';

const future = { v7_startTransition: true, v7_relativeSplatPath: true };

/**
 * Render the whole console at a path.
 * @param path - Where the browser is, with its query.
 * @returns Testing Library's queries for the page.
 */
export function renderApp(path = '/') {
  window.history.replaceState({}, '', path);
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={[path]} future={future}>
        <App />
      </MemoryRouter>
    </I18nProvider>,
  );
}

/**
 * Render one part of the console, within its language and a router.
 * @param element - What to render.
 * @param path - Where the browser is.
 * @returns Testing Library's queries for the part.
 */
export function renderPart(element: ReactElement, path = '/') {
  window.history.replaceState({}, '', path);
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={[path]} future={future}>
        {element}
      </MemoryRouter>
    </I18nProvider>,
  );
}

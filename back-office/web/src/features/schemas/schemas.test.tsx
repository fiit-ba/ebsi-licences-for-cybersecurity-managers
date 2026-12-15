// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The kinds of licence the installation uses, as the EBSI Trusted Schemas Registry lists them.
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { backend, reply } from '../../test/backend.ts';
import { renderPart } from '../../test/render.tsx';
import SchemasTab from './SchemasTab.tsx';

const schema = {
  credential_type: 'CybersecurityManagerLicence',
  name: { sk: 'Manažér kybernetickej bezpečnosti', en: 'Cybersecurity manager' },
  current_version: 2,
  retired_at: null,
  organizations: 3,
  versions: [
    {
      version: 2,
      registered_at: '2026-11-02T10:00:00Z',
      schema_address: '0xschema2',
      fields: [
        { key: 'fullName', kind: 'text', required: true, label: { sk: 'Meno a priezvisko' } },
        { key: 'validFrom', kind: 'date', required: false, default: '2026-01-01' },
        { key: 'hours', kind: 'integer', required: false },
        { key: 'photo', kind: 'image', required: false },
      ],
    },
    { version: 1, registered_at: '2026-10-01T10:00:00Z', schema_address: '0xschema1', fields: [] },
  ],
};

describe('the schemas', () => {
  it('are listed with their versions and attributes', async () => {
    backend({
      routes: {
        '/registry/schemas': {
          schemas: [
            schema,
            {
              ...schema,
              credential_type: 'Old',
              current_version: null,
              retired_at: '2026-12-01T00:00:00Z',
              versions: [],
            },
          ],
        },
      },
    });
    renderPart(<SchemasTab />);
    expect(await screen.findByText('CybersecurityManagerLicence')).toBeTruthy();
    expect(screen.getAllByText('Manažér kybernetickej bezpečnosti')).toHaveLength(2);
    expect(screen.getByText('v TSR')).toBeTruthy();
    expect(screen.getByText('vyradená')).toBeTruthy();
    expect(screen.getByText(/Vyradená schéma už nie je nastavená/)).toBeTruthy();

    const row = screen.getByText('CybersecurityManagerLicence').closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Atribúty' }));
    expect(screen.getByText('Meno a priezvisko')).toBeTruthy();
    // An attribute without a label is named after its key.
    expect(screen.getByText('valid From')).toBeTruthy();
    expect(screen.getByText('Dátum')).toBeTruthy();
    expect(screen.getByText('Celé číslo')).toBeTruthy();
    // A kind the console does not know is shown as it is.
    expect(screen.getByText('image')).toBeTruthy();
    expect(screen.getByText('2026-01-01')).toBeTruthy();
    expect(screen.getByText('0xschema1')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Skryť' }));
    expect(screen.queryByText('Meno a priezvisko')).toBeNull();

    // A retired schema without versions shows no attributes.
    fireEvent.click(
      within(screen.getByText('Old').closest('tr')!).getByRole('button', { name: 'Atribúty' }),
    );
    expect(screen.getByText('—', { selector: 'td' })).toBeTruthy();
  });

  it('say when the installation uses none', async () => {
    backend({ routes: { '/registry/schemas': { schemas: [] } } });
    renderPart(<SchemasTab />);
    expect(
      await screen.findByText('Inštalácia zatiaľ nepoužíva žiadnu schému z TSR.'),
    ).toBeTruthy();
  });

  it('say why they could not be read', async () => {
    backend({ routes: { '/registry/schemas': reply(502, { detail: 'TSR down.' }) } });
    renderPart(<SchemasTab />);
    expect(await screen.findByText('TSR down.')).toBeTruthy();
  });
});

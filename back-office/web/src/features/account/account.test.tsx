// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The administration pages: staff accounts and groups as an operator's permissions allow,
// changing one's own password, and recovering a forgotten one.
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { backend, reply, type Row } from '../../test/backend.ts';
import { renderApp } from '../../test/render.tsx';

const permissions = [{ id: 7, app_label: 'registry', codename: 'issue', name: 'Can issue' }];

function accountOptions(extra: Row = {}): Row {
  return {
    actor_id: 1,
    can_view: true,
    can_add: true,
    can_change: true,
    can_delete: true,
    can_manage_privileges: true,
    groups: [{ id: 3, name: 'Issuers' }],
    permissions,
    ...extra,
  };
}

function account(extra: Row = {}): Row {
  return {
    id: 5,
    version: 2,
    username: 'bob',
    email: 'bob@example.org',
    first_name: 'Bob',
    last_name: 'B',
    active: true,
    is_staff: false,
    is_superuser: false,
    group_ids: [],
    permission_ids: [7],
    date_joined: '2026-01-01',
    last_login: null,
    ...extra,
  };
}

function groupOptions(extra: Row = {}): Row {
  return {
    can_view: true,
    can_add: true,
    can_change: true,
    can_delete: true,
    permissions,
    ...extra,
  };
}

const signIn = () => {
  fireEvent.change(screen.getByLabelText('Používateľ'), { target: { value: 'alice' } });
  fireEvent.change(screen.getByLabelText('Heslo'), { target: { value: 'Secret-Password-1!' } });
  fireEvent.click(screen.getByRole('button', { name: 'Prihlásiť' }));
};

describe('the administration home', () => {
  it('leads to what the operator may manage, and signs out', async () => {
    const api = backend({
      routes: {
        '/admin/accounts/options': accountOptions(),
        '/admin/groups/options': groupOptions(),
      },
    });
    renderApp('/admin/');
    expect(await screen.findByRole('link', { name: 'Správa účtov' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Správa skupín' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť' }));
    expect(await screen.findByRole('button', { name: 'Prihlásiť' })).toBeTruthy();
    void api;
  });

  it('says when the operator may manage nothing', async () => {
    backend({
      routes: {
        '/admin/accounts/options': reply(403, {}),
        '/admin/groups/options': reply(403, {}),
      },
    });
    renderApp('/admin/');
    expect(await screen.findByText('Nemáte oprávnenie spravovať účty alebo skupiny.')).toBeTruthy();
  });

  it.each([
    ['/admin/login/?next=/admin/auth/user/', 'Správa účtov'],
    ['/admin/login/?next=https://elsewhere.example/', 'Administrácia'],
    ['/admin/login/?next=/admin/password_change/', 'Zmeniť heslo'],
  ])('signs in at %s and goes on where it may', async (path, heading) => {
    backend({
      authenticated: false,
      routes: {
        '/admin/accounts/options': accountOptions({ can_view: false }),
        '/admin/groups/options': groupOptions(),
      },
    });
    renderApp(path);
    signIn();
    expect(await screen.findByRole('heading', { name: heading })).toBeTruthy();
  });

  it('asks to sign in again when the session expires', async () => {
    const api = backend({
      routes: {
        '/admin/accounts/options': accountOptions(),
        '/admin/groups/options': groupOptions(),
      },
    });
    renderApp('/admin/');
    await screen.findByRole('link', { name: 'Správa účtov' });
    api.on('/admin/accounts/options', reply(403, { code: 'token_not_valid' }));
    renderApp('/admin/auth/user/');
    expect((await screen.findAllByRole('button', { name: 'Prihlásiť' })).length).toBe(2);
  });
});

describe('staff accounts', () => {
  it('are listed, searched and paged', async () => {
    const api = backend({
      routes: {
        '/admin/accounts/options': accountOptions(),
        '/admin/accounts': ({ query }) => ({
          results: [account(), account({ id: 6, username: 'carol', active: false })],
          total: 102,
          next: query.get('offset') === '0' ? 100 : null,
        }),
        '/admin/groups/options': groupOptions(),
      },
    });
    renderApp('/admin/auth/user/');
    expect(await screen.findByRole('link', { name: 'bob' })).toBeTruthy();
    expect(screen.getByText('Počet účtov: 102')).toBeTruthy();
    expect(screen.getByText('Nie')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Ďalšia strana' }));
    expect(await screen.findByRole('link', { name: 'Predchádzajúca strana' })).toBeTruthy();
    expect(api.to('/admin/accounts').at(-1)!.query.get('offset')).toBe('100');

    fireEvent.change(screen.getByLabelText('Hľadať účet'), { target: { value: 'car' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hľadať' }));
    await waitFor(() => expect(api.to('/admin/accounts').at(-1)!.query.get('q')).toBe('car'));
  });

  it('show only what the operator may do', async () => {
    backend({
      routes: { '/admin/accounts/options': accountOptions({ can_view: false, can_add: false }) },
    });
    renderApp('/admin/auth/user/add/');
    expect(await screen.findByText('Nemáte oprávnenie vytvoriť účet.')).toBeTruthy();
  });

  it('are created with a password typed twice', async () => {
    const api = backend({
      routes: {
        '/admin/accounts/options': accountOptions(),
        '/admin/accounts': ({ method }) =>
          method === 'POST'
            ? account({ id: 9, username: 'dave' })
            : { results: [], total: 0, next: null },
        '/admin/accounts/9': account({ id: 9, username: 'dave' }),
      },
    });
    renderApp('/admin/auth/user/add/');
    fireEvent.change(await screen.findByLabelText('Používateľ'), { target: { value: 'dave' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'dave@example.org' } });
    fireEvent.change(screen.getByLabelText('Meno'), { target: { value: 'Dave' } });
    fireEvent.change(screen.getByLabelText('Priezvisko'), { target: { value: 'D' } });
    fireEvent.change(screen.getByLabelText('Nové heslo'), { target: { value: 'a long password' } });
    fireEvent.change(screen.getByLabelText('Potvrďte nové heslo'), { target: { value: 'other' } });
    const form = screen.getByRole('button', { name: 'Uložiť účet' }).closest('form')!;
    fireEvent.submit(form);
    expect(await screen.findByText('Heslá sa nezhodujú.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Potvrďte nové heslo'), {
      target: { value: 'a long password' },
    });
    fireEvent.click(screen.getByLabelText('Aktívny účet'));
    fireEvent.click(screen.getByLabelText('Prístup do administrácie'));
    fireEvent.click(screen.getByLabelText('Superuser'));
    fireEvent.click(screen.getByLabelText('Issuers'));
    fireEvent.click(screen.getByLabelText(/registry.issue — Can issue/));
    fireEvent.submit(form);
    expect(await screen.findByText('Účet bol uložený.')).toBeTruthy();
    expect(api.to('/admin/accounts', 'POST')[0].body).toEqual({
      username: 'dave',
      email: 'dave@example.org',
      first_name: 'Dave',
      last_name: 'D',
      active: false,
      is_staff: true,
      is_superuser: true,
      group_ids: [3],
      permission_ids: [7],
      password: 'a long password',
    });
  });

  it('are changed, and the operator signs in again after changing their own', async () => {
    const api = backend({
      routes: {
        '/admin/accounts/options': accountOptions({ actor_id: 5 }),
        '/admin/accounts/5': account(),
        '/admin/accounts': reply(409, { detail: 'Changed meanwhile.' }),
      },
    });
    renderApp('/admin/auth/user/5/change/');
    expect(await screen.findByText(/Dátum vytvorenia: 2026-01-01/)).toBeTruthy();
    expect(screen.queryByLabelText('Potvrďte nové heslo')).toBeNull();
    fireEvent.click(screen.getByLabelText(/registry.issue — Can issue/));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť účet' }));
    expect(await screen.findByText('Changed meanwhile.')).toBeTruthy();

    api.on('/admin/accounts', account({ version: 3 }));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť účet' }));
    expect(await screen.findByText('Účet bol zmenený. Prihláste sa znova.')).toBeTruthy();
    expect(api.to('/admin/accounts', 'POST').at(-1)!.body).toMatchObject({
      account_id: 5,
      version: 2,
      permission_ids: [],
    });
    expect(sessionStorage.getItem('plr.token')).toBeNull();
    signIn();
    expect(await screen.findByRole('heading', { name: 'Správa účtov' })).toBeTruthy();
  });

  it('are deleted once confirmed, the operator’s own included', async () => {
    const api = backend({
      routes: {
        '/admin/accounts/options': accountOptions({ actor_id: 6 }),
        '/admin/accounts/5': account(),
        '/admin/accounts/6': account({ id: 6, username: 'self' }),
        '/admin/accounts/delete': reply(409, { detail: 'Changed meanwhile.' }),
        '/admin/accounts': { results: [], total: 0, next: null },
      },
    });
    renderApp('/admin/auth/user/5/delete/');
    expect(await screen.findByText('Naozaj vymazať tento účet?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Vymazať účet' }));
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť vymazanie' }));
    expect(await screen.findByText('Changed meanwhile.')).toBeTruthy();
    api.on('/admin/accounts/delete', { account_id: 5 });
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť vymazanie' }));
    expect(await screen.findByText('Počet účtov: 0')).toBeTruthy();
    expect(api.to('/admin/accounts/delete').at(-1)!.body).toEqual({ account_id: 5, version: 2 });
  });

  it('sign the operator out when they delete their own', async () => {
    backend({
      routes: {
        '/admin/accounts/options': accountOptions({ actor_id: 5 }),
        '/admin/accounts/5': account({ last_login: '2026-12-01' }),
        '/admin/accounts/delete': { account_id: 5 },
      },
    });
    renderApp('/admin/auth/user/5/delete/');
    expect(await screen.findByText(/Posledné prihlásenie: 2026-12-01/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť vymazanie' }));
    expect(await screen.findByRole('button', { name: 'Prihlásiť' })).toBeTruthy();
  });

  it('are read only without the right to change them', async () => {
    const api = backend({
      routes: {
        '/admin/accounts/options': accountOptions({
          can_change: false,
          can_delete: false,
          can_manage_privileges: false,
        }),
        '/admin/accounts/5': account(),
      },
    });
    renderApp('/admin/auth/user/5/change/');
    await screen.findByText(/Dátum vytvorenia: 2026-01-01/);
    expect(screen.queryByRole('button', { name: 'Uložiť účet' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Vymazať účet' })).toBeNull();
    fireEvent.submit(screen.getByLabelText('Používateľ').closest('form')!);
    expect(api.to('/admin/accounts', 'POST')).toHaveLength(0);
  });

  it('say why they could not be loaded, and sign out', async () => {
    backend({ routes: { '/admin/accounts/options': reply(500, { detail: 'Down.' }) } });
    renderApp('/admin/auth/user/');
    expect(await screen.findByText('Down.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť' }));
    expect(await screen.findByRole('button', { name: 'Prihlásiť' })).toBeTruthy();
  });
});

describe('staff groups', () => {
  it('are listed, searched and paged', async () => {
    const api = backend({
      routes: {
        '/admin/groups/options': groupOptions(),
        '/admin/groups': ({ query }) => ({
          results: [{ id: 3, name: 'Issuers', version: 1, permission_ids: [] }],
          total: 120,
          next: query.get('offset') ? null : 100,
        }),
      },
    });
    renderApp('/admin/auth/group/');
    expect(await screen.findByRole('link', { name: 'Issuers' })).toBeTruthy();
    expect(screen.getByText('Počet skupín: 120')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Ďalšia strana' }));
    expect(await screen.findByRole('link', { name: 'Predchádzajúca strana' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Hľadať skupinu'), { target: { value: 'Iss' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hľadať' }));
    await waitFor(() => expect(api.to('/admin/groups').at(-1)!.query.get('q')).toBe('Iss'));
  });

  it('are created, changed and deleted', async () => {
    const group = { id: 3, name: 'Issuers', version: 1, permission_ids: [7] };
    const api = backend({
      routes: {
        '/admin/groups/options': groupOptions(),
        '/admin/groups': ({ method }) =>
          method === 'POST'
            ? { ...group, name: 'Auditors' }
            : { results: [], total: 0, next: null },
        '/admin/groups/3': group,
        '/admin/groups/delete': reply(409, { detail: 'In use.' }),
      },
    });
    renderApp('/admin/auth/group/add/');
    fireEvent.change(await screen.findByLabelText('Názov skupiny'), {
      target: { value: 'Auditors' },
    });
    fireEvent.click(screen.getByLabelText(/registry.issue — Can issue/));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť skupinu' }));
    expect(await screen.findByRole('heading', { name: 'Auditors' })).toBeTruthy();
    expect(api.to('/admin/groups', 'POST')[0].body).toEqual({
      name: 'Auditors',
      permission_ids: [7],
    });

    fireEvent.click(screen.getByLabelText(/registry.issue — Can issue/));
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť skupinu' }));
    await waitFor(() => expect(api.to('/admin/groups', 'POST')).toHaveLength(2));
    // The group as the back-office keeps it, read again once saved.
    expect(api.to('/admin/groups', 'POST')[1].body).toEqual({
      name: 'Issuers',
      permission_ids: [],
      group_id: 3,
      version: 1,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Vymazať skupinu' }));
    expect(screen.getByText('Naozaj vymazať túto skupinu?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zrušiť' }));
    fireEvent.click(screen.getByRole('button', { name: 'Vymazať skupinu' }));
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť vymazanie' }));
    expect(await screen.findByText('In use.')).toBeTruthy();
    api.on('/admin/groups/delete', { id: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Potvrdiť vymazanie' }));
    expect(await screen.findByText('Počet skupín: 0')).toBeTruthy();
  });

  it('say why a group was not saved, and stay read only without the right', async () => {
    const api = backend({
      routes: {
        '/admin/groups/options': groupOptions({ can_add: false, can_view: false }),
        '/admin/groups': reply(400, { detail: 'Name taken.' }),
      },
    });
    const first = renderApp('/admin/auth/group/add/');
    await screen.findByLabelText('Názov skupiny');
    expect(screen.queryByRole('button', { name: 'Uložiť skupinu' })).toBeNull();
    fireEvent.submit(screen.getByLabelText('Názov skupiny').closest('form')!);
    expect(api.to('/admin/groups', 'POST')).toHaveLength(0);
    first.unmount();

    api.on('/admin/groups/options', groupOptions());
    renderApp('/admin/auth/group/add/');
    fireEvent.change(await screen.findByLabelText('Názov skupiny'), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť skupinu' }));
    expect(await screen.findByText('Name taken.')).toBeTruthy();
  });

  it('show nothing to list without the right to view them', async () => {
    backend({
      routes: { '/admin/groups/options': groupOptions({ can_view: false, can_add: false }) },
    });
    renderApp('/admin/auth/group/');
    await screen.findByRole('heading', { name: 'Správa skupín' });
    expect(screen.queryByLabelText('Hľadať skupinu')).toBeNull();
  });

  it('say why they could not be loaded, sign out and in again', async () => {
    const api = backend({ routes: { '/admin/groups/options': reply(500, { detail: 'Down.' }) } });
    renderApp('/admin/auth/group/');
    expect(await screen.findByText('Down.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť' }));
    api.on('/admin/groups/options', groupOptions({ can_view: false }));
    signIn();
    expect(await screen.findByRole('link', { name: 'Nová skupina' })).toBeTruthy();
  });
});

describe('changing one’s password', () => {
  it('asks for the old one and the new one twice, then for signing in again', async () => {
    const api = backend({
      routes: { '/admin/password-change': reply(400, { detail: 'Wrong password.' }) },
    });
    renderApp('/admin/password_change/');
    fireEvent.change(screen.getByLabelText('Súčasné heslo'), { target: { value: 'old' } });
    fireEvent.change(screen.getByLabelText('Nové heslo'), { target: { value: 'a new password' } });
    fireEvent.change(screen.getByLabelText('Potvrďte nové heslo'), { target: { value: 'typo' } });
    const form = screen.getByLabelText('Súčasné heslo').closest('form')!;
    fireEvent.submit(form);
    expect(await screen.findByText('Heslá sa nezhodujú.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Potvrďte nové heslo'), {
      target: { value: 'a new password' },
    });
    fireEvent.submit(form);
    expect(await screen.findByText('Wrong password.')).toBeTruthy();

    api.on('/admin/password-change', {});
    fireEvent.submit(form);
    expect(await screen.findByText('Heslo bolo zmenené. Prihláste sa novým heslom.')).toBeTruthy();
    expect(api.to('/admin/password-change').at(-1)!.body).toEqual({
      old_password: 'old',
      new_password1: 'a new password',
      new_password2: 'a new password',
    });
    signIn();
    expect(await screen.findByLabelText('Súčasné heslo')).toBeTruthy();
  });
});

describe('recovering a forgotten password', () => {
  it('sends a link to the address given', async () => {
    const api = backend({
      authenticated: false,
      routes: { '/api/password_reset': reply(500, { detail: 'Mail down.' }) },
    });
    renderApp('/password_reset/');
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'bob@example.org' } });
    const form = screen.getByLabelText('E-mail').closest('form')!;
    fireEvent.submit(form);
    expect(await screen.findByText('Mail down.')).toBeTruthy();
    api.on('/api/password_reset', { status: 'OK' });
    fireEvent.submit(form);
    expect(
      await screen.findByText('Ak je účet oprávnený na obnovu, dostanete e-mail s odkazom.'),
    ).toBeTruthy();
    expect(api.to('/api/password_reset').at(-1)!.body).toEqual({ email: 'bob@example.org' });
  });

  it('says the mail was sent, and that the password was changed', async () => {
    backend({ authenticated: false });
    const { unmount } = renderApp('/password_reset/done');
    expect(
      screen.getByText('Ak je účet oprávnený na obnovu, dostanete e-mail s odkazom.'),
    ).toBeTruthy();
    unmount();
    renderApp('/password_reset/complete/');
    expect(screen.getByText('Heslo bolo zmenené. Prihláste sa novým heslom.')).toBeTruthy();
  });

  it('sets the new password from a valid link', async () => {
    const api = backend({
      authenticated: false,
      routes: {
        '/api/password_reset/validate_token': { status: 'OK' },
        '/api/password_reset/confirm': { status: 'OK' },
      },
    });
    renderApp('/password_reset/#tok-1');
    expect(screen.getByText('Overujem odkaz…')).toBeTruthy();
    fireEvent.change(await screen.findByLabelText('Nové heslo'), {
      target: { value: 'a new password' },
    });
    fireEvent.change(screen.getByLabelText('Potvrďte nové heslo'), { target: { value: 'typo' } });
    const form = screen.getByLabelText('Nové heslo').closest('form')!;
    fireEvent.submit(form);
    expect(await screen.findByText('Heslá sa nezhodujú.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Potvrďte nové heslo'), {
      target: { value: 'a new password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Zmeniť heslo' }));
    expect(await screen.findByText('Heslo bolo zmenené. Prihláste sa novým heslom.')).toBeTruthy();
    expect(api.to('/api/password_reset/validate_token')[0].body).toEqual({ token: 'tok-1' });
    expect(api.to('/api/password_reset/confirm')[0].body).toEqual({
      token: 'tok-1',
      password: 'a new password',
    });
  });

  it('refuses a link that is not valid', async () => {
    const api = backend({
      authenticated: false,
      routes: { '/api/password_reset/validate_token': reply(404, {}) },
    });
    renderApp('/password_reset/#bad');
    expect(
      await screen.findByText('Odkaz na obnovu hesla je neplatný alebo vypršal.'),
    ).toBeTruthy();
    fireEvent.submit(
      screen.getByRole('heading', { name: 'Obnova hesla', level: 2 }).closest('form')!,
    );
    expect(api.to('/api/password_reset/confirm')).toHaveLength(0);
  });
});

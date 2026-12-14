// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { useCallback, useEffect, useState } from 'react';
import { changeTiPeople, tiPeople } from '../../../shared/api/governance.ts';
import Badge from '../../../shared/ui/Badge.tsx';
import Button from '../../../shared/ui/Button.tsx';
import Field from '../../../shared/ui/Field.tsx';
import FormActions from '../../../shared/ui/FormActions.tsx';
import Notice from '../../../shared/ui/Notice.tsx';
import Panel from '../../../shared/ui/Panel.tsx';
import SelectField from '../../../shared/ui/SelectField.tsx';
import Table from '../../../shared/ui/Table.tsx';
import TextInput from '../../../shared/ui/TextInput.tsx';
import { t } from '../../../shared/i18n/index.ts';

/**
 * Explain a refusal of a change to the TI's people.
 * @param error - Backend refusal.
 * @returns The localized explanation.
 */
function refusal(error) {
  const reasons = {
    UsernameTaken: () => t('Toto používateľské meno je už obsadené.'),
    WeakPassword: () =>
      t(
        'Heslo musí mať 15 až 128 znakov. Použite menej predvídateľné heslo alebo dlhšiu frázu z nesúvisiacich slov.',
      ),
    InvalidFields: () =>
      t('Skontrolujte používateľské meno (písmená, číslice a znaky @.+-_) a e-mail.'),
    ManagerStaysActive: () =>
      t('Účet, ktorým sa TI zaregistrovala, zostáva aktívny; deaktivovať ho môže správca.'),
    NotTiManager: () => t('Ľudí TI spravuje len účet, ktorým sa TI zaregistrovala.'),
  };
  return reasons[error.reason]?.() ?? error.message;
}

/**
 * The role options: A, B, or none.
 * @returns The options with their labels.
 */
function roleOptions() {
  return [
    ['', t('bez roly')],
    ['A', t('A · certifikačný orgán')],
    ['B', t('B · certifikačný orgán')],
  ];
}

/**
 * The TI's own people, managed by the account the TI registered with: it creates accounts for
 * them and gives each role A or B on the TI's contract, without the installation's
 * administrator. A role counts for this TI only, and each person holds at most one, so that the
 * contract's A and B stay two people.
 * @param options - Component inputs: {onChanged}: called after a role changed, to reload the roles.
 * @returns The rendered React content.
 */
export default function TiPeoplePanel(options) {
  const { onChanged } = options;
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState({ username: '', email: '', password: '', role: '' });

  const load = useCallback(async () => {
    try {
      setState(await tiPeople());
      setError('');
    } catch (e) {
      setError(refusal(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /**
   * Send a change and show the TI's people as they are after it.
   * @param body - The change.
   * @param key - What is busy meanwhile.
   * @returns Whether the change was made.
   */
  async function change(body, key) {
    setBusy(key);
    setError('');
    try {
      setState(await changeTiPeople(body));
      await onChanged?.();
      return true;
    } catch (e) {
      setError(refusal(e));
      return false;
    } finally {
      setBusy('');
    }
  }

  /**
   * Create the account in the form.
   * @param event - Form submission.
   * @returns No return value.
   */
  async function create(event) {
    event.preventDefault();
    const done = await change(
      {
        action: 'create',
        username: form.username.trim(),
        email: form.email.trim(),
        password: form.password,
        role: form.role,
      },
      'create',
    );
    if (done) setForm({ username: '', email: '', password: '', role: '' });
  }

  const people = state?.people ?? [];
  const taken = (role, except) =>
    people.find((person) => person.role === role && person.account_id !== except && person.active);

  return (
    <Panel
      hint={t(
        'Účty pre ľudí vašej TI a ich role v kontrakte. Rola A alebo B platí len pre túto TI a každý človek má najviac jednu, aby A a B boli dvaja rôzni ľudia. Netreba na to správcu inštalácie.',
      )}
      title={t('Ľudia TI')}
    >
      {error && <Notice tone="err">{error}</Notice>}
      {!state && !error && <p className="hint">{t('Načítava sa…')}</p>}
      {state && (
        <Table>
          <thead>
            <tr>
              <th>{t('Používateľ')}</th>
              <th>{t('E-mail')}</th>
              <th>{t('Rola v kontrakte')}</th>
              <th>{t('Stav')}</th>
            </tr>
          </thead>
          <tbody>
            {people.map((person) => (
              <tr key={person.account_id}>
                <td>
                  {person.username}
                  {person.manager && <div className="muted">{t('účet TI')}</div>}
                </td>
                <td>{person.email || '—'}</td>
                <td>
                  <SelectField
                    id={`ti-person-role-${person.account_id}`}
                    aria-label={t('Rola v kontrakte')}
                    value={person.role ?? ''}
                    disabled={Boolean(busy) || !person.active}
                    onChange={(e) =>
                      change(
                        { action: 'update', account_id: person.account_id, role: e.target.value },
                        `role:${person.account_id}`,
                      )
                    }
                  >
                    {roleOptions().map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </SelectField>
                </td>
                <td>
                  {person.active ? (
                    <Badge tone="approved">{t('aktívny')}</Badge>
                  ) : (
                    <Badge tone="rejected">{t('deaktivovaný')}</Badge>
                  )}
                  {!person.manager && (
                    <div className="mt-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={Boolean(busy)}
                        onClick={() =>
                          change(
                            {
                              action: 'update',
                              account_id: person.account_id,
                              active: !person.active,
                            },
                            `active:${person.account_id}`,
                          )
                        }
                      >
                        {person.active ? t('Deaktivovať') : t('Aktivovať')}
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {['A', 'B']
        .filter((role) => state && !taken(role, undefined))
        .map((role) => (
          <Notice key={role}>
            {t('Rolu {0} zatiaľ nemá nikto z TI, takže za ňu nikto nehlasuje.', [role])}
          </Notice>
        ))}

      {state && (
        <form onSubmit={create}>
          <h4 className="mt-3">{t('Nový človek TI')}</h4>
          <div className="grid">
            <Field id="ti-person-username" label={t('Používateľské meno')}>
              <TextInput
                id="ti-person-username"
                value={form.username}
                onChange={(e) => setForm({ ...form, username: e.target.value })}
                required
                autoComplete="off"
              />
            </Field>
            <Field id="ti-person-email" label={t('E-mail')}>
              <TextInput
                id="ti-person-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                autoComplete="off"
              />
            </Field>
            <Field
              id="ti-person-password"
              label={t('Prvé heslo')}
              hint={t('Odovzdajte mu ho bezpečne; po prihlásení si ho zmení.')}
            >
              <TextInput
                id="ti-person-password"
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder={t('Minimálne 15 znakov')}
                required
                autoComplete="new-password"
              />
            </Field>
            <SelectField
              id="ti-person-role"
              label={t('Rola v kontrakte')}
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
            >
              {roleOptions().map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SelectField>
          </div>
          <FormActions>
            <Button type="submit" disabled={Boolean(busy)}>
              {busy === 'create' ? t('Vytvára sa…') : t('Vytvoriť účet')}
            </Button>
          </FormActions>
        </form>
      )}
    </Panel>
  );
}

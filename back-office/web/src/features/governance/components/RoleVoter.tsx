// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { t } from '../../../shared/i18n/index.ts';
import Notice from '../../../shared/ui/Notice.tsx';
import SelectField from '../../../shared/ui/SelectField.tsx';
import { roleName, short } from '../governanceFormat.ts';

/**
 * Render the roles the operator votes in for the TI shown and the addresses of their keys: the
 * TI's body roles, when they count for it, and a cosigner's role its own organization's DID holds.
 * @param options - Existing component inputs: {roles, available, role, onRole, ti}.
 * @returns The rendered React content.
 */
export default function RoleVoter(options) {
  const { roles, available = [], role, onRole, ti } = options;

  if (!roles) return <p className="hint">{t('Načítava sa…')}</p>;
  if (roles.error) return <Notice tone="err">{roles.error}</Notice>;
  if (!roles.enabled) {
    return (
      <Notice>
        {t('Back-office nemá nakonfigurovaný kontrakt (')}
        <code>PLR_GOVERNANCE_CONTRACT</code>
        {t('), takže hlasovať nemožno.')}
      </Notice>
    );
  }
  const cosigning = ti?.cosigner_roles ?? [];
  if (available.length === 0) {
    return (
      <Notice>
        {t(
          'Pre túto TI nemáte žiadnu rolu riadenia. Za TI hlasujú jej vlastní ľudia s rolou A alebo B: prideľuje ich účet TI v časti Ľudia TI, alebo správca zaradením do skupiny',
        )}{' '}
        {roles.console_roles.map((r, i) => (
          <span key={r}>
            {i > 0 && t(' alebo ')}
            <code>plr_governance_{r.toLowerCase()}</code> ({r})
          </span>
        ))}
        {t(
          '. Rola A alebo B človeka z inej TI tu neplatí. Organizácia, ktorej DID je spolupodpisovateľom tejto TI, hlasuje v jeho role. Byť prihlásený nestačí — ani ako administrátor.',
        )}
      </Notice>
    );
  }
  return (
    <>
      <div className="grid">
        <SelectField
          id="g-role"
          label={t('Hlasovať ako')}
          value={role}
          onChange={(e) => onRole(e.target.value)}
        >
          {available.map((r) => (
            <option key={r} value={r}>
              {r} · {roleName(r) ?? t('rola')}
              {roles.addresses[r] ? ` (${short(roles.addresses[r])})` : ''}
            </option>
          ))}
        </SelectField>
      </div>

      {cosigning.includes(role) && (
        <Notice tone="info">
          {t(
            'Rolu {0} drží DID vašej organizácie ako spolupodpisovateľ tejto TI. Back-office podpíše ledgerovým kľúčom vašej organizácie v KMS. Spolupodpisovateľ vetuje rozhodnutia o licenciách a podpisuje ich tam, kde pravidlo jeho rolu vyžaduje, alebo keď schválenému rozhodnutiu treba obnoviť kvórum. Pravidlá kontraktu a kľúče A, B si TI spravuje sama; ich zmenu môžete len vetovať.',
            [role],
          )}
        </Notice>
      )}

      <p className="footnote">
        {t(
          'Kľúč roly je v KMS a nikto ho nevidí — ani konzola, ani back-office. Back-office zostaví transakciu a požiada KMS o podpis, len ak ide presne o schválený úkon. Podpis za rolu',
        )}{' '}
        {roles.approver_role}{' '}
        {t(
          'na návrhu, ktorý v back-office ešte nikto neschválil, je zároveň tým schválením — preto ho musí urobiť iný človek, než kto zmenu navrhol.',
        )}
      </p>
    </>
  );
}

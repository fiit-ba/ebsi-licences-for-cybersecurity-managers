// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { t } from '../../../shared/i18n/index.ts';
import { roleName, roleOfSigner } from '../governanceFormat.ts';

/**
 * Who has signed, role by role, against the policy: the quorum counts roles, not keys. Each
 * signature is shown in the role it was given in (its signing event), not the role its key holds
 * now; one whose role the contract no longer counts is marked so.
 * @param options - Existing component inputs: {p, policy, info}.
 * @returns The rendered React content.
 */
export default function Tally(options) {
  const { p, policy, info } = options;

  if (!info || !policy) return <span className="mono">{p.signatures.length}</span>;
  // With the signing events, a signature's role is the one it was given in; without them, its
  // key's role now.
  const given = p.signedAs
    ? p.signedAs.map((s) => ({ key: s.signer, role: s.role }))
    : p.signatures.map((s) => ({ key: s, role: roleOfSigner(info, s) }));
  // Signatures that no longer count: their key was removed, replaced or no longer listed, or
  // resolves to another role now.
  const former = given.filter((s) => !s.role || !p.rolesSigned.includes(s.role)).map((s) => s.key);
  return (
    <div className="tally">
      {info.rolesPresent.map((role) => {
        const yes = p.rolesSigned.includes(role);
        const required = policy.requiredRoles.includes(role);
        const keys = given.filter((s) => s.role === role && yes).map((s) => s.key);
        return (
          <span
            key={role}
            className={`vote${yes ? ' yes' : ''}`}
            title={[
              `${role} · ${roleName(role) ?? t('rola')} — ${yes ? t('podpísal') : t('nepodpísal')}`,
              required ? t('povinná rola') : '',
              ...keys,
            ]
              .filter(Boolean)
              .join('\n')}
          >
            {yes ? '✓' : '·'} {role}
            {required ? '*' : ''}
          </span>
        );
      })}
      {/* A role with keys the DID Registry no longer lists: nobody signs for it until one is. */}
      {(info.standing?.rolesWithoutLiveKey ?? []).map((role) => (
        <span
          key={'expired-' + role}
          className="vote"
          title={t('{0} · {1} — kľúče roly vypršali, nikto za ňu teraz nepodpíše', [
            role,
            roleName(role) ?? t('rola'),
          ])}
        >
          ⚠ {role}
        </span>
      ))}
      <span className="mono muted">
        {p.rolesSigned.length}/{policy.threshold}
      </span>
      {former.length > 0 && (
        <span
          className="muted"
          title={[
            t(
              'Podpisy, ktoré kvórum už nepočíta: kľúč bol odobratý, vymenený, register DID ho už neuvádza, alebo patrí inej role než tej, za ktorú podpísal.',
            ),
            ...former,
          ].join('\n')}
        >
          {t('+ nepočítané podpisy: {0}', [former.length])}
        </span>
      )}
    </div>
  );
}

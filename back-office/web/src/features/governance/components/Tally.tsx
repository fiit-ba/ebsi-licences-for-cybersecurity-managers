// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { t } from '../../../shared/i18n/index.ts';
import { roleName, roleOfSigner } from '../governanceFormat.ts';

/**
 * Who has signed, role by role, against the policy: the quorum counts roles, not keys. Each
 * signature is shown in the role it was given in (its signing event), not the role its key holds
 * now; one whose role the contract no longer counts is marked so. The role that stopped a cancelled
 * proposal is marked too, red: a veto, or its proposer withdrawing it - the back-office withdraws
 * its own when the second officer rejects the case.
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
  // Who stopped it, when it was cancelled: a veto, or its proposer withdrawing it.
  const stopper = p.state === 'CANCELLED' ? p.cancelledBy : null;
  const stopped = stopper
    ? stopper.withdrawn
      ? t(
          'stiahol vlastný návrh — back-office ho stiahne aj vtedy, keď prípad druhý pracovník zamietne',
        )
      : t('vetoval — návrh tým skončil')
    : '';
  const stopperText = stopper
    ? [stopper.by, stopper.transaction && `tx ${stopper.transaction}`]
    : [];
  return (
    <div className="tally">
      {info.rolesPresent.map((role) => {
        const yes = p.rolesSigned.includes(role);
        const vetoed = stopper?.role === role;
        const required = policy.requiredRoles.includes(role);
        const keys = given.filter((s) => s.role === role && yes).map((s) => s.key);
        return (
          <span
            key={role}
            className={`vote${vetoed ? ' vetoed' : yes ? ' yes' : ''}`}
            title={[
              `${role} · ${roleName(role) ?? t('rola')} — ${
                vetoed
                  ? stopped + (yes ? ' ' + t('(predtým podpísal)') : '')
                  : yes
                    ? t('podpísal')
                    : t('nepodpísal')
              }`,
              required ? t('povinná rola') : '',
              ...keys,
              ...(vetoed ? stopperText : []),
            ]
              .filter(Boolean)
              .join('\n')}
          >
            {vetoed ? '✕' : yes ? '✓' : '·'} {role}
            {required ? '*' : ''}
          </span>
        );
      })}
      {/* Stopped by a key that held no role present now (one removed since, or an orphan closed). */}
      {stopper && !info.rolesPresent.includes(stopper.role) && (
        <span
          className="vote vetoed"
          title={[`${stopper.role || t('bez roly')} — ${stopped}`, ...stopperText]
            .filter(Boolean)
            .join('\n')}
        >
          ✕ {stopper.role || '?'}
        </span>
      )}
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

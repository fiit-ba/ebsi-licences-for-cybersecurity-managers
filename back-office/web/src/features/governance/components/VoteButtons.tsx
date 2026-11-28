// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { t } from '../../../shared/i18n/index.ts';
import Button from '../../../shared/ui/Button.tsx';
import { OPEN, same, when } from '../governanceFormat.ts';

/**
 * Only the votes the contract would accept from this voter right now - for a
 * status proposal and a rule change alike. `signBlocked` and `vetoBlocked`
 * say why the back-office or the contract would refuse one.
 * A role signs a ballot once (`RoleAlreadySigned`): a key whose role already has a signature that
 * counts is not offered the signature, whichever key of the role gave it.
 * @param options - Existing component inputs: {p, voter, voterRole, canAct, isSigner, busy, onVote, signBlocked = '', vetoBlocked = ''}.
 * @returns The rendered React content.
 */
export default function VoteButtons(options) {
  const {
    p,
    voter,
    voterRole = '',
    canAct,
    isSigner,
    busy,
    onVote,
    signBlocked = '',
    vetoBlocked = '',
  } = options;

  const now = Date.now() / 1000;
  const signed = Boolean(voter) && p.signatures.some((s) => same(s, voter));
  const roleSigned = !signed && Boolean(voterRole) && (p.rolesSigned ?? []).includes(voterRole);
  const running = (kind) => busy === `${p.id}:${kind}`;
  const locked = Boolean(busy) || !canAct;
  const buttons = [];

  if (p.state === 'PROPOSED') {
    buttons.push(
      <Button
        key="sign"
        size="sm"
        disabled={locked || !isSigner || signed || roleSigned || Boolean(signBlocked)}
        title={
          roleSigned
            ? t('Za rolu {0} už návrh podpísal iný kľúč; rola podpisuje raz.', [voterRole])
            : signBlocked
        }
        onClick={() => onVote(p, 'sign')}
      >
        {running('sign')
          ? t('Podpisuje sa…')
          : signed
            ? t('Podpísané')
            : roleSigned
              ? t('Rola podpísala')
              : signBlocked
                ? t('Čaká na dohľad')
                : t('Podpísať')}
      </Button>,
    );
  }
  if (p.state === 'APPROVED') {
    const waiting = p.executableAt > now;
    buttons.push(
      <Button
        key="execute"
        size="sm"
        disabled={locked || !isSigner || waiting}
        title={waiting ? t('Časový zámok platí do {0}', [when(p.executableAt)]) : ''}
        onClick={() => onVote(p, 'execute')}
      >
        {running('execute')
          ? t('Vykonáva sa…')
          : waiting
            ? t('Čaká na časový zámok')
            : t('Vykonať')}
      </Button>,
    );
  }
  if (OPEN.has(p.state)) {
    buttons.push(
      <Button
        key="cancel"
        className="danger"
        size="sm"
        variant="ghost"
        disabled={locked || !isSigner || Boolean(vetoBlocked)}
        title={vetoBlocked}
        onClick={() => onVote(p, 'cancel')}
      >
        {running('cancel') ? t('Vetuje sa…') : t('Vetovať')}
      </Button>,
    );
  }
  if (p.state === 'EXPIRED' && p.holdsKey) {
    buttons.push(
      <Button
        key="expire"
        size="sm"
        variant="ghost"
        disabled={locked}
        title={t('Návrh prekročil lehotu, no stále blokuje certifikát pred novým návrhom.')}
        onClick={() => onVote(p, 'expire')}
      >
        {running('expire') ? t('Uvoľňuje sa…') : t('Uvoľniť')}
      </Button>,
    );
  }
  // A rule change that reads EXPIRED but is still open in the contract's storage: anyone may
  // close it, which leaves an event marking its end (offered only when the call would succeed).
  if (p.state === 'EXPIRED' && p.closable) {
    buttons.push(
      <Button
        key="expire"
        size="sm"
        variant="ghost"
        disabled={locked}
        title={t(
          'Zmena skončila (uplynula jej lehota, predbehla ju neskoršia zmena toho istého pravidla alebo ju ukončila zmena spolupodpisovateľov), no na kontrakte ešte nie je uzavretá.',
        )}
        onClick={() => onVote(p, 'expire')}
      >
        {running('expire') ? t('Uzatvára sa…') : t('Uzavrieť')}
      </Button>,
    );
  }

  if (buttons.length === 0) return <span className="muted">—</span>;
  return <div className="actions">{buttons}</div>;
}

// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { t } from '../../../shared/i18n/index.ts';
import Button from '../../../shared/ui/Button.tsx';
import { OPEN, quorumHolds, same, when } from '../governanceFormat.ts';

/**
 * Only the votes the contract would accept from this voter right now - for a
 * status proposal and a rule change alike. `signBlocked` and `vetoBlocked`
 * say why the back-office or the contract would refuse one.
 * A role signs a ballot once (`RoleAlreadySigned`): a key whose role already has a signature that
 * counts is not offered the signature, whichever key of the role gave it. An approved one whose
 * quorum no longer holds is offered for signature again. `stopped` says why it cannot go on at all
 * for now (the TI is not accredited): then it can only be vetoed. A cosigner's role (C, held by
 * another organization's DID) signs and vetoes a decision about a licence; the TI's keys execute
 * and close. `cosignerSigns` says whether a cosigner is offered the signature: where the decision's
 * rule requires the cosigner's role, or to restore an approval's lost quorum. `vetoOnly` leaves a
 * cosigner only the veto, as on a change of the TI's rules or keys: those are the TI's own.
 * @param options - Existing component inputs: {p, policy, voter, voterRole, canAct, isSigner, busy, onVote, signBlocked = '', vetoBlocked = '', stopped = '', cosignerSigns = true, vetoOnly = false}.
 * @returns The rendered React content.
 */
export default function VoteButtons(options) {
  const {
    p,
    policy,
    voter,
    voterRole = '',
    canAct,
    isSigner,
    busy,
    onVote,
    signBlocked = '',
    vetoBlocked = '',
    stopped = '',
    cosignerSigns = true,
    vetoOnly = false,
  } = options;
  const cosigner = Boolean(voterRole) && voterRole !== 'A' && voterRole !== 'B';

  const now = Date.now() / 1000;
  const signed = Boolean(voter) && p.signatures.some((s) => same(s, voter));
  const roleSigned = !signed && Boolean(voterRole) && (p.rolesSigned ?? []).includes(voterRole);
  const running = (kind) => busy === `${p.id}:${kind}`;
  const locked = Boolean(busy) || !canAct;
  const lost = p.state === 'APPROVED' && !quorumHolds(p, policy);
  const buttons = [];

  const signOffered = !cosigner || (!vetoOnly && (cosignerSigns || lost));
  if ((p.state === 'PROPOSED' || lost) && signOffered) {
    buttons.push(
      <Button
        key="sign"
        size="sm"
        disabled={
          locked || !isSigner || signed || roleSigned || Boolean(signBlocked) || Boolean(stopped)
        }
        title={
          stopped ||
          (roleSigned
            ? t('Za rolu {0} už návrh podpísal iný kľúč; rola podpisuje raz.', [voterRole])
            : signBlocked ||
              (lost
                ? t(
                    'Návrh bol schválený, no kvórum už nedrží: niektorý kľúč bol vymenený alebo ho register DID už neuvádza. Nový podpis kvórum obnoví a časový zámok beží odznova.',
                  )
                : ''))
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
  if (p.state === 'APPROVED' && !lost && !cosigner) {
    const waiting = p.executableAt > now;
    buttons.push(
      <Button
        key="execute"
        size="sm"
        disabled={locked || !isSigner || waiting || Boolean(stopped)}
        title={stopped || (waiting ? t('Časový zámok platí do {0}', [when(p.executableAt)]) : '')}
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
  if (p.state === 'EXPIRED' && p.holdsKey && !cosigner) {
    buttons.push(
      <Button
        key="expire"
        size="sm"
        variant="ghost"
        disabled={locked}
        title={t('Návrh prekročil lehotu, no stále blokuje licenciu pred novým návrhom.')}
        onClick={() => onVote(p, 'expire')}
      >
        {running('expire') ? t('Uvoľňuje sa…') : t('Uvoľniť')}
      </Button>,
    );
  }
  // A rule change that reads EXPIRED but is still open in the contract's storage: anyone may
  // close it, which leaves an event marking its end (offered only when the call would succeed).
  if (p.state === 'EXPIRED' && p.closable && !cosigner) {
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

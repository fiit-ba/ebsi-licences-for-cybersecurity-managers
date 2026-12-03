// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { formatDateTime, t } from '../../shared/i18n/index.ts';

/**
 * What each role stands for (component 10.2).
 * @param role - Existing signer role identifier.
 * @returns The known role letter or numeric fallback.
 */
export function roleName(role) {
  return {
    A: t('certifikačný orgán · navrhovateľ'),
    B: t('certifikačný orgán · druhý schvaľovateľ'),
    C: t('orgán dohľadu'),
  }[role];
}

/**
 * A TI on one contract, as the console tells them apart: one another TAO took over is on both.
 * @param item - A TI the back-office lists.
 * @returns Its key in the console's choice of TIs.
 */
export const tiKey = (item) => `${item.contract ?? ''}|${item.did}`;

/**
 * Warn a cosigner whose key another cosigner's DID lists too: it signs in the role of the first.
 * @param listedBy - The cosigners whose DIDs list the voter's key, in the contract's order.
 * @param signedAs - The role the contract counted the signature in, once given.
 * @returns The warning with a leading space, or ''.
 */
export function cosignerRoleWarning(listedBy, signedAs) {
  if (listedBy.length < 2 || !signedAs) return '';
  return t(
    ' Pozor: podpis sa počíta v role {0}. Váš kľúč uvádzajú DID viacerých spolupodpisovateľov ({1}); podpisujte kľúčom, ktorý uvádza len vaše DID.',
    [signedAs, listedBy.map((c) => `${c.role}: ${c.did}`).join(', ')],
  );
}

/**
 * Resolve an existing status action to its localized label.
 * @param action - Existing lifecycle or rule-change action.
 * @returns The localized action label or its original unknown code.
 */
export function actionLabel(action) {
  return (
    {
      suspend: t('pozastavenie'),
      revoke: t('odňatie'),
      reinstate: t('obnovenie'),
    }[action] ?? action
  );
}

/**
 * The contract's policy kinds: the three status actions and its own rules.
 * @param kind - Existing action, vote or policy kind.
 * @returns The existing policy-kind label.
 */
export function kindLabel(kind) {
  return kind === 'admin' ? t('zmena pravidiel') : actionLabel(kind);
}

// APPROVED: the quorum is reached; the proposal runs once its timelock ends.
export const OPEN = new Set(['PROPOSED', 'APPROVED']);

/**
 * Resolve a completed status vote to its existing localized explanation.
 * @param kind - Existing action, vote or policy kind.
 * @returns The localized status-vote completion message.
 */
export function doneMessage(kind) {
  return {
    sign: t('Podpis je na chaine.'),
    execute: t('Návrh je vykonaný. Back-office teraz zmení stav certifikátu.'),
    cancel: t('Návrh je vetovaný a uzavretý. Certifikát ostáva bez zmeny.'),
    expire: t('Návrh je uvoľnený; certifikát je možné navrhnúť znova.'),
  }[kind];
}

/**
 * The same for a rule change. A signature that completed the quorum says whether the change applied
 * with it: a timelock delays it, the current one or one held from an earlier quorum.
 * @param kind - Existing action, vote or policy kind.
 * @param quorum - The quorum the signature completed, if it did.
 * @returns The localized rule-change completion message.
 */
export function adminDoneMessage(kind, quorum = null) {
  if (kind === 'sign' && quorum)
    return quorum.executed
      ? t('Podpis je na chaine. Kvórum je dosiahnuté a zmena pravidiel platí.')
      : t(
          'Podpis je na chaine a kvórum je dosiahnuté. Zmena ešte neplatí: vykonať ju treba po {0}, dovtedy ju možno vetovať.',
          [when(quorum.executableAt)],
        );
  return {
    propose: t('Zmena pravidiel je navrhnutá.'),
    sign: t('Podpis je na chaine.'),
    execute: t('Zmena pravidiel platí.'),
    cancel: t('Zmena pravidiel je vetovaná a uzavretá.'),
    expire: t('Skončená zmena pravidiel je na kontrakte uzavretá.'),
  }[kind];
}

/**
 * Where a wallet vote is, so a slow step does not look like a hang.
 * @param stage - Current simulation, confirmation or mining stage.
 * @returns The localized wallet stage or original unknown stage.
 */
export function stageLabel(stage) {
  return (
    {
      simulating: t('overuje sa, či kontrakt hlas prijme…'),
      confirm: t('potvrďte transakciu v peňaženke…'),
      mining: t('transakcia je odoslaná, čaká sa na zápis do bloku…'),
    }[stage] ?? stage
  );
}

/**
 * Compare two nonempty signer addresses case-insensitively.
 * @param a - First address to compare or shorten.
 * @param b - Second address to compare.
 * @returns Whether both nonempty addresses match case-insensitively.
 */
export const same = (a, b) => Boolean(a && b) && a.toLowerCase() === b.toLowerCase();
/**
 * Shorten an address using the existing leading and trailing segments.
 * @param a - First address to compare or shorten.
 * @returns The existing shortened address.
 */
export const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
/**
 * Format an epoch-seconds timestamp using the active console locale.
 * @param seconds - Existing epoch-seconds timestamp.
 * @returns The localized date and time for epoch seconds.
 */
export const when = (seconds) => formatDateTime(seconds * 1000);
export const HOUR = 3600;
export const DAY = 86400;
/**
 * Round a displayed timing value to two decimal places.
 * @param value - Current input or state value.
 * @returns The value rounded to two decimal places.
 */
export const round = (value) => Math.round(value * 100) / 100;

/**
 * The role a key holds for the TI shown, as the contract has it: one of the TI's own keys, or a
 * key of a cosigner's DID; undefined for a non-signer.
 * @param info - Current independently read contract configuration.
 * @param address - Key address.
 * @returns The signer role, or undefined for an unknown address.
 */
export const roleOfSigner = (info, address) =>
  info?.signers.find((s) => same(s.address, address) && s.live !== false)?.role ??
  info?.cosignerKeys?.find((s) => same(s.address, address))?.role;

/**
 * Whether the signatures that count now meet a policy. An approved decision can lose its quorum (a
 * key is replaced or leaves the DID Registry): it then needs a signature again before it executes.
 * @param p - Ledger proposal with the roles whose signatures count.
 * @param policy - The current policy of its kind.
 * @returns Whether the quorum holds; true without a policy to compare with.
 */
export const quorumHolds = (p, policy) =>
  !policy ||
  (p.rolesSigned.length >= policy.threshold &&
    policy.requiredRoles.every((role) => p.rolesSigned.includes(role)));

/**
 * Why the contract stopped counting a TI as accredited, and what still works.
 * @param loss - `tao`, `withdrawn` or `ended`, or null when the registries would not tell.
 * @returns The sentence.
 */
export function accreditationLossText(loss) {
  const left = t(
    'Certifikáty TI sa tu už len pozastavujú a odnímajú, cez kvórum, časový zámok a veto ako doteraz. Zapísať či obnoviť certifikát, zmeniť pravidlá, kľúče ani spolupodpisovateľov nemožno.',
  );
  if (loss === 'tao')
    return (
      t(
        'TAO tejto TI stratil akreditáciu, takže jeho kontrakt dobieha: platí to pre všetky jeho TI.',
      ) +
      ' ' +
      left
    );
  if (loss === 'withdrawn')
    return t('TI bola odňatá akreditácia v registri dôveryhodných vydavateľov.') + ' ' + left;
  if (loss === 'ended')
    return (
      t('Akreditácia TI na kontrakte skončila a TAO ju nepredĺžil.') +
      ' ' +
      left +
      ' ' +
      t('Keď ju TAO predĺži, všetko pokračuje.')
    );
  return t('Kontrakt TI teraz nepovažuje za akreditovanú.') + ' ' + left;
}

/**
 * "2 z 3 rolí · vrátane C · veto A, B, C · časový zámok 24 h"
 * @param policy - Current contract quorum, required-role, veto and timelock fields.
 * @param roles - Current role assignments or available organizational roles.
 * @returns The joined quorum, required roles, veto roles and timelock description.
 */
export function policyText(policy, roles) {
  const parts = [t('{0} z {1} rolí', [policy.threshold, roles])];
  if (policy.requiredRoles.length) parts.push(t('vrátane {0}', [policy.requiredRoles.join(', ')]));
  if (policy.vetoRoles) parts.push(t('veto {0}', [policy.vetoRoles.join(', ')]));
  parts.push(
    policy.timelock
      ? t('časový zámok {0} h', [round(policy.timelock / HOUR)])
      : t('bez časového zámku'),
  );
  return parts.join(' · ');
}

/**
 * Why the contract would refuse this voter's veto, or '' (design decisions D21):
 * the policy gives the veto to some roles only, and besides them only the key
 * that opened a proposal may withdraw it. Unknown roles are left to the contract, and so are
 * two cases the current policy cannot tell: an approved proposal keeps the veto roles of the
 * policy in force at its quorum as well, and any signer may close a proposal whose proposer holds
 * no role any more once no quorum backs it.
 * @param policy - Current contract quorum, required-role, veto and timelock fields.
 * @param voterRoles - The selected signer's role, or several: a cosigner's key vetoes in the role of
 * every cosigner whose DID lists it, though it signs in the first one's only.
 * @param p - Ledger proposal with its current ballot and proposer.
 * @param voter - Currently selected signer address.
 * @param info - Current contract configuration, to tell whether the proposer still holds a role.
 * @returns The existing veto refusal text, or an empty string when not locally blocked.
 */
export function vetoRefusal(policy, voterRoles, p, voter, info = undefined) {
  const roles = [voterRoles].flat().filter(Boolean);
  if (!policy?.vetoRoles || !roles.length || same(p.proposer, voter)) return '';
  if (roles.some((role) => policy.vetoRoles.includes(role))) return '';
  if (p.state === 'APPROVED') return '';
  if (info && !roleOfSigner(info, p.proposer)) return '';
  return t(
    'Rola {0} nemá podľa pravidla právo veta; stiahnuť návrh môže len kľúč, ktorý ho otvoril.',
    [roles.join(', ')],
  );
}

/**
 * Whether a rule change would loosen its rule, as the contract's `PolicyRules.asStrictAs` asks:
 * a lower threshold, a required or veto role dropped, or a shorter timelock, alone or mixed with
 * stricter terms. Such a change restarts the timelock of every approved decision of its kind.
 * @param change - The rule change, as the console reads it.
 * @param info - The TI's rules now.
 * @returns Whether it loosens a policy.
 */
export function loosensRule(change, info) {
  if (change?.action !== 'set_policy') return false;
  const current = info?.policies?.[change.kind];
  if (!current) return false;
  return (
    change.threshold < current.threshold ||
    current.requiredRoles.some((role) => !change.required_roles.includes(role)) ||
    current.vetoRoles.some((role) => !change.veto_roles.includes(role)) ||
    change.timelock < current.timelock
  );
}

/**
 * Whether a proposal that reads EXPIRED ended before its lifetime did: overtaken by the
 * certificate's standing, by a later change of the same rule, by a change of the TI's cosigners or
 * by its accreditation restored, rather than timed out.
 * @param p - Ledger proposal with its state and `expiresAt`.
 * @param now - Unix seconds now.
 * @returns Whether it ended early.
 */
export const endedEarly = (p, now = Date.now() / 1000) =>
  p.state === 'EXPIRED' && p.expiresAt > 0 && p.expiresAt > now;

/**
 * What to show of a proposal's lifetime: until when an open one stays open (extended once an
 * approval needs the time to be carried out), or that an expired one ended early. Read from the
 * chain, never estimated from the TI's current lifetime.
 * @param p - Ledger proposal with its ballot and `expiresAt`.
 * @param ttl - The TI's current proposal lifetime, in seconds, to tell an extension.
 * @param now - Unix seconds now.
 * @returns Text and tooltip, or null when there is nothing to show.
 */
export function lifetimeNote(p, ttl, now = Date.now() / 1000) {
  if (endedEarly(p, now))
    return {
      text: t('ukončený pred lehotou'),
      title: t(
        'Návrh skončil skôr, než mu uplynula lehota: certifikát už má iný stav, to isté pravidlo neskôr zmenila iná zmena, TAO zmenil spolupodpisovateľov alebo TI znova získala akreditáciu. Rozhodnúť treba znova, novým návrhom.',
      ),
    };
  if (!OPEN.has(p.state) || !p.expiresAt) return null;
  const extended = p.state === 'APPROVED' && ttl > 0 && p.expiresAt > p.proposedAt + ttl;
  const soon = p.expiresAt - now < DAY;
  return {
    text: extended
      ? t('predĺžený do {0}', [when(p.expiresAt)])
      : t('platný do {0}', [when(p.expiresAt)]),
    title: soon
      ? t('Lehota návrhu čoskoro uplynie; potom sa už nedá podpísať ani vykonať.')
      : extended
        ? t(
            'Schválený návrh ostáva otvorený aspoň deň po tom, ako sa dá vykonať, aj za pôvodnou lehotou.',
          )
        : '',
    soon,
  };
}

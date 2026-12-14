// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The governance alerts of the signed-in operator's scope: what the watcher read
// on the governance contracts, what case delivery saw, and the supervisory
// authority's requests. They stay until someone in scope marks them read.

import { useCallback, useEffect, useState } from 'react';
import { acknowledgeAlerts, listAlerts } from '../shared/api/oversight.ts';
import { formatDate, formatDateTime, t } from '../shared/i18n/index.ts';
import Button from '../shared/ui/Button.tsx';

const ACTIONS: Record<string, () => string> = {
  suspend: () => t('pozastavenie'),
  revoke: () => t('odňatie'),
  reinstate: () => t('obnovenie'),
};

/**
 * One alert as a sentence.
 * @param alert - The alert, with its public facts in `detail`.
 * @returns What happened, in the console's language.
 */
export function alertText(alert) {
  const detail = alert.detail ?? {};
  // A licence by the number operators know it by; its technical id when the back-office has none.
  const d = { ...detail, credential_id: detail.licence_number || detail.credential_id };
  const org = alert.organization || d.ti_did || '';
  const action = (ACTIONS[d.action] ?? (() => String(d.action ?? '')))();
  const date = (value) => (value ? formatDateTime(new Date(value)) : '');
  const roles = (d.roles ?? []).join(', ');
  switch (alert.kind) {
    case 'cosigners_changed':
      return (
        t(
          'Spolupodpisovatelia TI {0} sa zmenili. Zmena ukončila otvorené návrhy: {1}, zmeny pravidiel: {2}, z toho schválené odňatia: {3}.',
          [
            org,
            d.ended_proposals?.length ?? 0,
            d.ended_rule_changes?.length ?? 0,
            d.ended_approved_revocations ?? 0,
          ],
        ) + (d.supervisor_removed ? ' ' + t('Dozorný orgán už nie je v role C.') : '')
      );
    case 'supervisor_not_cosigner':
      return t('V role C TI {0} nie je dozorný orgán ({1}). Jeho hlas a veto má niekto iný.', [
        org,
        d.supervisor_did,
      ]);
    case 'signature_lapsed':
      return (
        t(
          'Podpis roly {0} na schválenom rozhodnutí #{1} prestal platiť: jeho kľúč už nie je platný kľúč roly.',
          [roles, d.ballot_id],
        ) +
        ' ' +
        (d.quorum_holds ? t('Kvórum trvá.') : t('Kvórum už nie je splnené.'))
      );
    case 'signature_restored':
      return t(
        'Podpis roly {0} na rozhodnutí #{1} opäť platí: kvórum sa môže vrátiť s pôvodným časovým zámkom (vykonateľné od {2}). Ak nemá platiť, vetujte ho.',
        [roles, d.ballot_id, date(d.executable_at)],
      );
    case 'approval_lapsing':
      return t('Schválené rozhodnutie #{0} vyprší {1}, ak sa dovtedy nevykoná.', [
        d.ballot_id,
        date(d.expires_at),
      ]);
    case 'loosening_proposed':
      return t(
        'Zmena pravidiel #{0} pre TI {1} uvoľňuje pravidlo. Vetovať ju možno, kým sa nevykoná.',
        [d.ballot_id, org],
      );
    case 'case_vetoed':
      return d.follow_up_revocation
        ? t(
            'Odňatie na ledgeri pre licenciu {0}, odňatú pred vyzdvihnutím, bolo vetované (návrh #{1}). Záznam zostáva pozastavený, kým ho niekto neotvorí znova.',
            [d.credential_id, d.onchain_proposal_id],
          )
        : t('Rozhodnutie #{0} ({1}) o licencii {2} bolo na ledgeri vetované.', [
            d.onchain_proposal_id,
            action,
            d.credential_id,
          ]);
    case 'case_expired':
      return d.follow_up_revocation
        ? t(
            'Odňatie na ledgeri pre licenciu {0}, odňatú pred vyzdvihnutím, vypršalo (návrh #{1}). Navrhlo sa znova.',
            [d.credential_id, d.onchain_proposal_id],
          )
        : t('Rozhodnutie #{0} ({1}) o licencii {2} na ledgeri vypršalo; rozhodnúť treba znova.', [
            d.onchain_proposal_id,
            action,
            d.credential_id,
          ]);
    case 'case_executed':
      return d.stopped
        ? t(
            'Rozhodnutie #{0} ({1}) o licencii {2} sa na ledgeri vykonalo skôr, než ho zastavilo zamietnutie alebo stiahnutie v back-office. Platí; zmení ho len nové rozhodnutie.',
            [d.onchain_proposal_id, action, d.credential_id],
          )
        : t(
            'Rozhodnutie #{0} ({1}) o licencii {2} sa na ledgeri vykonalo podpismi kvóra bez schválenia druhým správcom statusov v back-office. Platí; zmení ho len nové rozhodnutie.',
            [d.onchain_proposal_id, action, d.credential_id],
          );
    case 'orphan_closed':
      return (
        t(
          'Návrh #{0}, ktorý otvoril kľúč bez roly (vymenený, odobratý alebo vypršaný), bol uzavretý.',
          [d.ballot_id],
        ) + (d.reopened_case ? ' ' + t('Rozhodnutie sa navrhlo znova súčasnými kľúčmi TI.') : '')
      );
    case 'accreditation_ending':
      return t(
        'Akreditácia TI {0} končí {1}. Potom ju kontrakt riadenia nepovažuje za akreditovanú.',
        [org, d.accredited_until ? formatDate(new Date(d.accredited_until)) : ''],
      );
    case 'accreditation_lost':
      return d.cause === 'tao'
        ? t(
            'TAO ({1}) stratil akreditáciu: jeho kontrakt dobieha. Licencie TI {0} sa na ňom už len pozastavujú a odnímajú.',
            [org, d.tao_did],
          )
        : d.cause === 'withdrawn'
          ? t(
              'TI {0} bola odňatá akreditácia v registri dôveryhodných vydavateľov: jej licencie neplatia, na kontrakte sa už len pozastavujú a odnímajú.',
              [org],
            )
          : t(
              'Akreditácia TI {0} na kontrakte skončila: kým ju TAO nepredĺži, jej licencie neplatia a na kontrakte sa len pozastavujú a odnímajú.',
              [org],
            );
    case 'signer_key_expiring':
      return (
        t('Kľúču roly {0} TI {1} ({2}) končí platnosť v registri DID {3}. Potom stratí rolu.', [
          d.role,
          org,
          d.signer,
          date(d.expires_at),
        ]) + (d.last_of_role ? ' ' + t('Je to posledný platný kľúč tejto roly.') : '')
      );
    case 'signer_key_lapsed':
      return (
        t('Kľúč roly {0} TI {1} ({2}) už register DID neuvádza: rolu nemá.', [
          d.role,
          org,
          d.signer,
        ]) +
        ' ' +
        (d.role_present
          ? t('Rolu má ešte iný kľúč TI; tento možno odobrať.')
          : t('Za rolu teraz nepodpíše nikto. Obnovte kľúč v DID dokumente TI alebo ho vymeňte.'))
      );
    case 'cosigner_key_shared':
      return (
        (d.owner === 'ti'
          ? t('DID spolupodpisovateľa {0} (rola {1}) ovláda aj kľúč {2}, ktorý patrí TI {3}.', [
              d.cosigner_did,
              d.cosigner_role,
              d.signer,
              org,
            ])
          : t(
              'DID spolupodpisovateľa {0} (rola {1}) uvádza aj kľúč {2}, ktorý patrí {3} (rola {4}): podpisuje v role {1}, nie {4}.',
              [d.cosigner_did, d.cosigner_role, d.signer, d.owner_did, d.owner_role],
            )) +
        ' ' +
        (d.through_controller
          ? t('Je to cez správcu DID {0}; treba ho odstrániť.', [d.through_controller])
          : t('Záznam treba z toho DID odstrániť, dovtedy podpisujte iným kľúčom.'))
      );
    case 'signature_role_mismatch':
      return t(
        'Podpis kľúča {0} na návrhu #{1} TI {2} sa počíta v role {3}, hoci kľúč uvádzajú DID viacerých spolupodpisovateľov ({4}). Podpisujte kľúčom, ktorý uvádza len vaše DID.',
        [
          d.signer,
          d.ballot_id,
          org,
          d.role,
          (d.listed_by ?? []).map((c) => `${c.role}: ${c.did}`).join(', '),
        ],
      );
    case 'proposal_blocked':
      return t(
        'Rozhodnutie ({0}) o licencii {1} čaká: jediné miesto na návrh drží na kontrakte návrh #{2}, ktorý otvoril kľúč {3} mimo back-office. Ak nemá čo rozhodovať, nechajte ho vetovať.',
        [action, d.credential_id, d.blocking_proposal, d.proposer],
      );
    case 'supervisor_request':
      return d.requester_kind === 'tao'
        ? t('TAO žiada {0} licencie {1}.', [action, d.credential_id])
        : t('Dozorný orgán žiada {0} licencie {1}.', [action, d.credential_id]);
    case 'supervisor_request_answered':
      if (d.requester_kind === 'tao')
        return d.declined
          ? t('TI odmietla žiadosť TAO o {0} licencie {1}.', [action, d.credential_id])
          : t('TI otvorila konanie o {0} licencie {1} podľa žiadosti TAO.', [
              action,
              d.credential_id,
            ]);
      return d.declined
        ? t('TI odmietla žiadosť dozorného orgánu o {0} licencie {1}.', [action, d.credential_id])
        : t('TI otvorila konanie o {0} licencie {1} podľa žiadosti dozorného orgánu.', [
            action,
            d.credential_id,
          ]);
    case 'gas_above_budget':
      return t('Transakcia {0} potrebuje viac plynu ({1}), než zvyčajne potrebuje ({2}).', [
        d.function,
        d.gas_limit,
        d.usual ?? d.alert_above,
      ]);
    default:
      return alert.kind;
  }
}

/**
 * Render the operator's unread governance alerts, refreshed every minute.
 * @returns The rendered React content, or nothing without alerts.
 */
export default function AlertsPanel() {
  const [alerts, setAlerts] = useState(null);
  const load = useCallback(() => {
    listAlerts()
      .then(setAlerts)
      .catch(() => setAlerts(null));
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);
    return () => clearInterval(timer);
  }, [load]);
  if (!alerts?.items?.length) return null;
  const acknowledge = (ids) =>
    acknowledgeAlerts(ids)
      .then(load)
      .catch(() => undefined);
  return (
    <section className="signin-notices alerts-panel" role="status" aria-live="polite">
      <div className="signin-notices-head">
        <strong>{t('Upozornenia z riadenia: {0}', [alerts.open])}</strong>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => acknowledge(alerts.items.map((a) => a.id))}
        >
          {t('Označiť všetky ako prečítané')}
        </Button>
      </div>
      <ul>
        {alerts.items.map((alert) => (
          <li key={alert.id} className="alert-item" data-kind={alert.kind}>
            <span>{alertText(alert)}</span>
            <span className="muted">{formatDateTime(new Date(alert.raised_at))}</span>
            <Button size="sm" variant="ghost" onClick={() => acknowledge([alert.id])}>
              {t('Prečítané')}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

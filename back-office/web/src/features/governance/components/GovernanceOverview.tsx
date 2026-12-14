// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { POLICY_KINDS, sharedKeyText } from '../../../blockchain/governance.ts';
import Button from '../../../shared/ui/Button.tsx';
import FormActions from '../../../shared/ui/FormActions.tsx';
import KeyValue from '../../../shared/ui/KeyValue.tsx';
import Notice from '../../../shared/ui/Notice.tsx';
import Panel from '../../../shared/ui/Panel.tsx';
import SelectField from '../../../shared/ui/SelectField.tsx';
import { t } from '../../../shared/i18n/index.ts';
import {
  DAY,
  accreditationLossText,
  kindLabel,
  policyText,
  round,
  roleName,
  tiKey,
  when,
} from '../governanceFormat.ts';

/**
 * Render one TI's signers, cosigners and policies on the contract, read independently.
 * The contract cannot tell who controls a cosigner's DID: a TAO that names a DID of its own in
 * role C holds the supervisory authority's vote and veto. So role C is compared with the
 * supervisory authority's configured DID, and any other DID is flagged. Keys and accreditation
 * change in EBSI's registries without a transaction here: a key the DID Registry no longer lists
 * holds no role, and a pair whose TAO lost its accreditation only winds down.
 * @param options - Component inputs: {error, info, label, loading, onRefresh, tis, ti, onTi, supervisorDid}.
 * @returns The rendered React content.
 */
export default function GovernanceOverview(options) {
  const {
    error,
    info,
    label,
    loading,
    onRefresh,
    tis = [],
    ti = '',
    onTi,
    supervisorDid = '',
  } = options;
  const now = Date.now() / 1000;
  const strangers = supervisorDid
    ? (info?.cosigners ?? []).filter((c) => c.role === 'C' && c.did !== supervisorDid)
    : [];
  const missingSupervisor =
    Boolean(supervisorDid && info?.ti) &&
    !(info?.cosigners ?? []).some((c) => c.role === 'C' && c.did === supervisorDid);
  const standing = info?.standing;
  const expiring = (info?.signers ?? []).filter(
    (s) => s.live && s.expiresAt && s.expiresAt - now < 30 * DAY,
  );
  const ending = info?.accreditedUntil > now && info.accreditedUntil - now < 30 * DAY;

  return (
    <Panel
      hint={t(
        'Čítané priamo z ledgeru, nie z back-office. Kontrakt nemení statusy — zaznamenáva, že zmenu schválilo kvórum.',
      )}
      title={t('Kontrakt riadenia')}
    >
      {tis.length > 1 && (
        <div className="grid">
          <SelectField
            id="g-ti"
            label={t('TI a jej kontrakt')}
            value={ti}
            onChange={(e) => onTi(e.target.value)}
          >
            {tis.map((item) => {
              // The roles the operator votes in there: one account may vote for several TIs.
              const held = [
                ...new Set([...(item.body_roles ?? []), ...(item.cosigner_roles ?? [])]),
              ];
              return (
                <option key={tiKey(item)} value={tiKey(item)}>
                  {item.name}
                  {item.withdrawn
                    ? t(' — dobieha ({0})', [item.tao])
                    : item.tao
                      ? ` — ${item.tao}`
                      : ''}
                  {held.length ? t(' · hlasujete ako {0}', [held.join(', ')]) : ''}
                </option>
              );
            })}
          </SelectField>
        </div>
      )}
      {error && <Notice tone="err">{error}</Notice>}
      {loading && !info && !error && <Notice>{t('Načítava sa stav kontraktu z ledgeru…')}</Notice>}
      {strangers.length > 0 && (
        <Notice tone="warn">
          {t(
            'Rolu C drží DID {0}, nie nakonfigurovaný orgán dohľadu {1}. Hlasuje a vetuje za ňu účet organizácie s týmto DID; ak ste túto rolu tomuto DID nepridelili zámerne, overte to s TAO.',
            [strangers.map((c) => c.did).join(', '), supervisorDid],
          )}
        </Notice>
      )}
      {!strangers.length && missingSupervisor && (
        <Notice tone="warn">
          {t('Orgán dohľadu ({0}) nie je spolupodpisovateľom tejto TI.', [supervisorDid])}
        </Notice>
      )}
      {info?.ti && info.accredited === false && (
        <Notice tone="warn">{accreditationLossText(standing?.loss)}</Notice>
      )}
      {(standing?.rolesWithoutLiveKey ?? []).map((role) => (
        <Notice key={role} tone="err">
          {t(
            'Kľúče roly {0} ({1}) vypršali: register DID už neuvádza žiadny z nich, takže za rolu nikto nepodpíše ani nevetuje. Obnovte platnosť kľúča v DID dokumente TI, alebo ho nechajte vymeniť za nový.',
            [role, roleName(role) ?? t('rola')],
          )}
        </Notice>
      ))}
      {expiring.length > 0 && (
        <Notice tone="warn">
          {t(
            'Platnosť kľúčov v registri DID čoskoro skončí: {0}. Potom kľúč stratí rolu bez akejkoľvek transakcie; predĺžte ju v DID dokumente TI.',
            [expiring.map((s) => `${s.role} (${when(s.expiresAt)})`).join(', ')],
          )}
        </Notice>
      )}
      {(standing?.sharedKeys ?? []).map((shared) => (
        <Notice key={shared.key + shared.cosigner} tone="err">
          {shared.owner === 'ti'
            ? t('Kľúč TI ovláda aj DID spolupodpisovateľa.')
            : t('Kľúč spolupodpisovateľa {0} uvádza aj iné DID a podpisuje v jeho role {1}.', [
                shared.ownerDid,
                shared.role,
              ])}{' '}
          {sharedKeyText(shared)}
        </Notice>
      ))}
      {ending && (
        <Notice tone="warn">
          {t(
            'Akreditácia TI na kontrakte končí {0}. Po tomto dátume TI nezapíše ani neobnoví žiadnu licenciu, kým TAO akreditáciu nepredĺži.',
            [when(info.accreditedUntil)],
          )}
        </Notice>
      )}
      {info && !info.ti && !error && (
        <Notice>
          {t(
            'Žiadna TI ešte nemá v kontrakte nastavených signatárov a pravidlá. Nastaví ich TAO po akreditácii TI.',
          )}
        </Notice>
      )}

      {info && (
        <KeyValue>
          <dt>{t('adresa')}</dt>
          <dd>{info.address}</dd>
          {info.ti && (
            <>
              <dt>TI</dt>
              <dd className="mono">{info.ti}</dd>
            </>
          )}
          <dt>{t('signatári')}</dt>
          <dd>
            {info.signers.map((s) => (
              <div key={s.address}>
                {s.address}
                <span className="muted ml-1">{label(s.address) || s.role}</span>
                {s.live === false && (
                  <span className="muted ml-1">
                    ⚠ {t('rola {0}: kľúč vypršal, register DID ho už neuvádza', [s.role])}
                  </span>
                )}
                {s.live && s.expiresAt && (
                  <span className="muted ml-1">
                    {t('v registri DID do {0}', [when(s.expiresAt)])}
                  </span>
                )}
              </div>
            ))}
          </dd>
          {info.cosigners.length > 0 && (
            <>
              <dt>{t('spolupodpisovatelia')}</dt>
              <dd>
                {info.cosigners.map((c) => (
                  <div key={c.did}>
                    <span className="mono">{c.did}</span>
                    <span className="muted ml-1">
                      {c.role} · {t('ktorýkoľvek platný kľúč tohto DID')}
                    </span>
                  </div>
                ))}
              </dd>
            </>
          )}
          {info.ti && (
            <>
              <dt>{t('pravidlá')}</dt>
              <dd>
                {POLICY_KINDS.map((kind) => (
                  <div key={kind}>
                    <b>{kindLabel(kind)}</b>:{' '}
                    {policyText(info.policies[kind], info.rolesPresent.length)}
                  </div>
                ))}
              </dd>
            </>
          )}
          {info.ti && (
            <>
              <dt>{t('akreditácia')}</dt>
              <dd>
                {info.accredited === null
                  ? t('nedá sa overiť')
                  : info.accredited
                    ? t('platná')
                    : t('neplatná')}
                <span className="muted ml-1">
                  {info.accreditedUntil
                    ? t('do {0}', [when(info.accreditedUntil)])
                    : t('bez dátumu konca na kontrakte')}
                </span>
              </dd>
            </>
          )}
          <dt>{t('platnosť návrhu')}</dt>
          <dd>
            {info.proposalTtl ? t('{0} dní', [round(info.proposalTtl / DAY)]) : t('bez obmedzenia')}
          </dd>
          <dt>{t('verzia pravidiel')}</dt>
          <dd>{info.version}</dd>
          <dt>{t('počet návrhov')}</dt>
          <dd>{info.proposalCount}</dd>
        </KeyValue>
      )}

      {info?.ti && (
        <details className="footnote">
          <summary>{t('Kompromitovaný kľúč TI')}</summary>
          <p>
            {info.accredited === false
              ? t(
                  'Bez akreditácie TI kvórum kľúč nevymení ani neodoberie. Odstráňte ho z DID dokumentu TI v registri DID: rolu tým stratí okamžite. Čo otvoril, môže potom uzavrieť ktorýkoľvek signatár.',
                )
              : t(
                  'Najrýchlejšie ho odstavíte v registri DID: odstráňte ho z DID dokumentu TI a rolu stratí okamžite. Zároveň hneď navrhnite jeho odobratie alebo výmenu a požiadajte niektorú rolu s právom veta, aby zrušila návrhy, ktoré otvoril: kým rolu má, môže držať jediné miesto na návrh o licencii.',
                )}
          </p>
        </details>
      )}

      <FormActions>
        <Button size="sm" variant="ghost" onClick={onRefresh} disabled={loading}>
          {loading ? t('Načítava sa…') : t('Obnoviť')}
        </Button>
      </FormActions>
    </Panel>
  );
}

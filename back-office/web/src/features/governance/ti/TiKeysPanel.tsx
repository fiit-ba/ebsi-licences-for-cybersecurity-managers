// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { useCallback, useEffect, useState } from 'react';
import { changeTiKeys, governanceAdmin, tiKeys } from '../../../shared/api/governance.ts';
import { explainVoteError } from '../../../blockchain/governance.ts';
import Badge from '../../../shared/ui/Badge.tsx';
import Button from '../../../shared/ui/Button.tsx';
import CodeText from '../../../shared/ui/CodeText.tsx';
import ConfirmDialog from '../../../shared/ui/ConfirmDialog.tsx';
import FormActions from '../../../shared/ui/FormActions.tsx';
import Notice from '../../../shared/ui/Notice.tsx';
import Panel from '../../../shared/ui/Panel.tsx';
import Table from '../../../shared/ui/Table.tsx';
import { t } from '../../../shared/i18n/index.ts';
import { short } from '../governanceFormat.ts';

/**
 * Explain a refusal of a key change.
 * @param error - Backend refusal.
 * @returns The localized explanation.
 */
function refusal(error) {
  const reasons = {
    KmsUnavailable: () => t('Táto inštalácia nemá KMS, v ktorom by kľúč vznikol.'),
    KeyCreationUncertain: () =>
      t(
        'Predchádzajúce vytváranie kľúča neohlásilo výsledok. Kým ho správca neobnoví, nový kľúč nevznikne.',
      ),
    IdentityRequired: () => t('TI ešte nemá priradený DID.'),
    KeyInUse: () => t('Kontrakt už tomuto kľúču dal rolu; podpisuje ním.'),
    NotTiManager: () => t('Kľúče TI spravuje len účet, ktorým sa TI zaregistrovala.'),
  };
  return reasons[error.reason]?.() ?? explainVoteError(error);
}

/**
 * The label of a key's state.
 * @param key - The key.
 * @returns A badge.
 */
function stateBadge(key) {
  if (key.state === 'active') return <Badge tone="approved">{t('podpisuje')}</Badge>;
  if (key.state === 'pending') return <Badge tone="pending">{t('čaká na výmenu')}</Badge>;
  return <Badge tone="rejected">{t('vyradený')}</Badge>;
}

/**
 * Whether something is so, as a badge: yes, no, or not known.
 * @param value - true, false, or null when not read.
 * @returns A badge, or a dash.
 */
function yesNo(value) {
  if (value === null || value === undefined) return '—';
  return value ? (
    <Badge tone="approved">{t('áno')}</Badge>
  ) : (
    <Badge tone="pending">{t('nie')}</Badge>
  );
}

/**
 * The TI's A and B keys, which sign for it on its contract. A new key is made in KMS from the TI's
 * own account; the TI lists it in its DID document with its own wallet, and proposes here that it
 * replace the key in its role. The change goes through the rule-change rule like any other: once
 * the contract executes it, the new key signs and the old one is retired. No private key leaves
 * KMS, and none is brought in.
 * @param options - Component inputs: {ti, contract, role, signers, onChanged}: the TI, its
 * contract, the operator's role for the TI (with which it proposes), the TI's signers as the
 * contract lists them, and what to reload after a proposal.
 * @returns The rendered React content.
 */
export default function TiKeysPanel(options) {
  const { ti, contract, role, signers = [], onChanged } = options;
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [outcome, setOutcome] = useState(null);
  const [pendingDiscard, setPendingDiscard] = useState(null);

  const load = useCallback(async () => {
    try {
      setState(await tiKeys());
      setError('');
    } catch (e) {
      setError(refusal(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  /**
   * Make a new key for a role, or discard one that waits.
   * @param body - The change.
   * @param key - What is busy meanwhile.
   * @returns No return value.
   */
  async function change(body, key) {
    setBusy(key);
    setError('');
    setOutcome(null);
    try {
      setState(await changeTiKeys(body));
    } catch (e) {
      setError(refusal(e));
    } finally {
      setBusy('');
    }
  }

  /**
   * Propose on the contract that a waiting key take its role: replace the key that holds the role
   * now, or add it when none does.
   * @param key - The waiting key.
   * @returns No return value.
   */
  async function propose(key) {
    // The role's key on the contract: one held here, else one the contract lists (made elsewhere).
    const current =
      (state?.keys ?? []).find(
        (other) => other.role === key.role && other.contract_role === key.role,
      )?.address ??
      signers.find((signer) => signer.role === key.role && signer.live !== false)?.address;
    const change = current
      ? { action: 'replace_signer', subject: current, replacement: key.address }
      : { action: 'add_signer', subject: key.address, signer_role: key.role };
    setBusy(`propose:${key.kid}`);
    setError('');
    setOutcome(null);
    try {
      const r = await governanceAdmin({ vote: 'propose', role, change, ti, contract });
      setOutcome({
        ok: true,
        text: t(
          'Výmena kľúča {0} je navrhnutá ako zmena pravidiel #{1}. Podpíše ju druhá rola a po časovom zámku ju vykoná ktorýkoľvek signatár; potom nový kľúč podpisuje.',
          [key.role, r.admin_proposal_id],
        ),
      });
      await onChanged?.();
    } catch (e) {
      setOutcome({ ok: false, text: explainVoteError(e) });
    } finally {
      setBusy('');
    }
  }

  const keys = state?.keys ?? [];
  const waiting = (r) => keys.find((key) => key.role === r && key.state === 'pending');

  return (
    <Panel
      hint={t(
        'Kľúče A a B podpisujú za TI v kontrakte; sú v KMS a nikto ich nevidí. Nový kľúč vznikne v KMS, vy ho pridáte do DID dokumentu TI svojou peňaženkou a navrhnete jeho výmenu v kontrakte. Po vykonaní výmeny podpisuje nový kľúč a starý sa vyradí.',
      )}
      title={t('Kľúče A a B')}
    >
      {error && <Notice tone="err">{error}</Notice>}
      {!state && !error && <p className="hint">{t('Načítava sa…')}</p>}
      {state?.contract_error && (
        <Notice tone="warn">
          {t('Kontrakt sa teraz nepodarilo prečítať, stav kľúčov v ňom nie je známy.')}
        </Notice>
      )}
      {state && (
        <Table>
          <thead>
            <tr>
              <th>{t('Rola')}</th>
              <th>{t('Kľúč')}</th>
              <th>{t('Stav')}</th>
              <th>{t('V DID dokumente')}</th>
              <th>{t('Rola v kontrakte')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => (
              <tr key={key.kid}>
                <td>{key.role}</td>
                <td>
                  <span className="mono" title={key.address}>
                    {short(key.address)}
                  </span>
                  <CodeText className="small-muted" wrap>
                    {key.kid}
                  </CodeText>
                </td>
                <td>{stateBadge(key)}</td>
                <td>{key.state === 'retired' ? '—' : yesNo(key.listed)}</td>
                <td>{key.contract_role === null ? '—' : key.contract_role || t('žiadna')}</td>
                <td>
                  {key.state === 'pending' && (
                    <FormActions>
                      <Button
                        size="sm"
                        disabled={
                          Boolean(busy) ||
                          !role ||
                          key.listed !== true ||
                          Boolean(key.contract_role)
                        }
                        title={
                          key.listed !== true
                            ? t('Najprv kľúč pridajte do DID dokumentu TI.')
                            : !role
                              ? t('Navrhnúť môže človek TI s rolou A alebo B.')
                              : ''
                        }
                        onClick={() => propose(key)}
                      >
                        {busy === `propose:${key.kid}` ? t('Odosiela sa…') : t('Navrhnúť výmenu')}
                      </Button>
                      {state.manager && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={Boolean(busy)}
                          onClick={() => setPendingDiscard(key)}
                        >
                          {t('Zahodiť')}
                        </Button>
                      )}
                    </FormActions>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {keys
        .filter((key) => key.state === 'pending' && key.listed !== true)
        .map((key) => (
          <Notice key={key.kid} tone="info">
            {t(
              'Pridajte nový kľúč {0} do DID dokumentu TI svojou peňaženkou, ako kontrolór DID, so vzťahom capabilityInvocation. Kontrakt prijme len kľúč, ktorý DID uvádza.',
              [key.role],
            )}
            <CodeText className="small-muted" wrap>
              {key.kid}
            </CodeText>
            <CodeText className="small-muted" wrap>
              {JSON.stringify(key.public_jwk)}
            </CodeText>
          </Notice>
        ))}

      {outcome && <Notice tone={outcome.ok ? 'ok' : 'err'}>{outcome.text}</Notice>}

      {state?.manager && (
        <FormActions>
          {['A', 'B'].map((r) => (
            <Button
              key={r}
              variant="ghost"
              disabled={Boolean(busy) || !state.can_create || Boolean(waiting(r))}
              title={waiting(r) ? t('Nový kľúč {0} už čaká na výmenu.', [r]) : ''}
              onClick={() => change({ action: 'create', role: r }, `create:${r}`)}
            >
              {busy === `create:${r}` ? t('Vytvára sa…') : t('Nový kľúč {0}', [r])}
            </Button>
          ))}
        </FormActions>
      )}
      <p className="footnote">
        {t(
          'Kým výmenu kontrakt nevykoná, podpisuje starý kľúč. Po výmene odoberte starý kľúč z DID dokumentu TI. Kľúč, ktorý sa vymieňa, nemôže vlastnú výmenu vetovať.',
        )}
      </p>

      <ConfirmDialog
        open={Boolean(pendingDiscard)}
        title={pendingDiscard ? t('Zahodiť nový kľúč {0}?', [pendingDiscard.role]) : ''}
        confirmLabel={t('Zahodiť kľúč')}
        cancelLabel={t('Zrušiť')}
        busy={busy === 'discard'}
        danger
        onCancel={() => setPendingDiscard(null)}
        onConfirm={async () => {
          await change({ action: 'discard', kid: pendingDiscard.kid }, 'discard');
          setPendingDiscard(null);
        }}
      >
        <p>
          {t(
            'Kľúč sa vyradí a nikdy nebude podpisovať. Ak ste jeho výmenu už navrhli, návrh vetujte.',
          )}
        </p>
      </ConfirmDialog>
    </Panel>
  );
}

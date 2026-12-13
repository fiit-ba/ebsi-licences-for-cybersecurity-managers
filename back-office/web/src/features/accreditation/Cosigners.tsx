// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// A TAO's view of one TI's cosigners on its governance contract, and the change
// of them. A changed list ends every open proposal and rule change of the TI,
// approved revocations included (audit §7): the TAO sees which before it
// confirms, and the back-office sends the change only for the counts confirmed.
// The contract changes cosigners only for a TI accredited now, and no cosigner
// whose DID lists one of the TI's keys.

import { useCallback, useEffect, useState } from 'react';
import { changeCosigners, cosignerPreview } from '../../shared/api/oversight.ts';
import {
  explainVoteError,
  proposalStateLabel,
  sharedKeyText,
} from '../../blockchain/governance.ts';
import { formatDateTime, t } from '../../shared/i18n/index.ts';
import Button from '../../shared/ui/Button.tsx';
import ConfirmDialog from '../../shared/ui/ConfirmDialog.tsx';
import Notice from '../../shared/ui/Notice.tsx';
import TextInput from '../../shared/ui/TextInput.tsx';

/** An EBSI DID, as the contract's DID Registry knows them. */
const EBSI_DID = /^did:ebsi:z[0-9A-Za-z]{1,100}$/;

const ROLE_LETTERS = 'ABCDEFGH'.split('');

/**
 * A proposal's or rule change's action, in the console's language.
 * @param action - The contract's action name.
 * @returns Its label.
 */
function actionLabel(action) {
  const labels = {
    suspend: () => t('pozastavenie'),
    revoke: () => t('odňatie'),
    reinstate: () => t('obnovenie'),
    add_signer: () => t('pridanie kľúča'),
    remove_signer: () => t('odobratie kľúča'),
    replace_signer: () => t('výmena kľúča'),
    set_policy: () => t('zmena pravidla'),
    set_proposal_ttl: () => t('zmena platnosti návrhov'),
  };
  return (labels[action] ?? (() => action))();
}

/**
 * The lists a cosigner change would end, as one sentence.
 * @param ending - The preview's `ending`.
 * @returns The sentence.
 */
function endingText(ending) {
  return t(
    'Zmena ukončí otvorené návrhy TI: {0}, z toho schválené odňatia: {1}, a otvorené zmeny pravidiel: {2}. Rozhodnúť o nich bude treba znova, s novými podpismi.',
    [ending.proposals.length, ending.approved_revocations, ending.rule_changes.length],
  );
}

/**
 * Render a TI's cosigners and the TAO's change of them.
 * @param options - `{ organizationId }`: the TI.
 * @returns The rendered React content.
 */
export default function Cosigners(options) {
  const { organizationId } = options;
  const [preview, setPreview] = useState(null);
  const [list, setList] = useState([]);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError('');
    cosignerPreview(organizationId)
      .then((value) => {
        setPreview(value);
        setList(value.cosigners.map((c) => ({ ...c })));
      })
      .catch((e) => setError(e.message));
  }, [organizationId]);
  useEffect(load, [load]);

  if (error && !preview) return <Notice tone="err">{error}</Notice>;
  if (!preview) return <p className="muted">{t('Načítava sa…')}</p>;

  const same =
    list.length === preview.cosigners.length &&
    list.every(
      (c, i) => c.did === preview.cosigners[i].did && c.role === preview.cosigners[i].role,
    );
  const supervisor = preview.supervisor_did;
  const cHolder = list.find((c) => c.role === 'C');
  // A key more than one cosigner's DID lists signs in the role of the first: the one whose signature
  // matters most comes first.
  const supervisorAt = list.findIndex((c) => c.did === supervisor);
  // The contract asks EBSI's DID Registry, which lists keys only for an EBSI DID.
  const malformed = list.filter((c) => c.did.trim() && !EBSI_DID.test(c.did.trim()));
  const withoutSupervisor = supervisor && (!cHolder || cHolder.did !== supervisor);

  /**
   * Send the change for the counts shown; a refusal because they changed shows the new ones.
   * @returns Completion.
   */
  async function send() {
    setBusy(true);
    setError('');
    try {
      const result = await changeCosigners({
        ti: organizationId,
        cosigners: list.map((c) => ({ did: c.did.trim(), role: c.role })),
        confirm_ending: same
          ? { proposals: 0, rule_changes: 0 }
          : {
              proposals: preview.ending.proposals.length,
              rule_changes: preview.ending.rule_changes.length,
            },
      });
      setConfirming(false);
      setDone(
        t(
          'Spolupodpisovatelia sú zmenení (transakcia {0}). Ukončené návrhy: {1}, zmeny pravidiel: {2}.',
          [
            result.transaction_hash,
            result.ended.proposals.length,
            result.ended.rule_changes.length,
          ],
        ),
      );
      load();
    } catch (e) {
      if (e.reason === 'EndingChanged' && e.payload?.preview) {
        setPreview(e.payload.preview);
        setError(t('Medzitým sa zmenilo, čo zmena ukončí. Skontrolujte to a potvrďte znova.'));
      } else {
        setConfirming(false);
        setError(explainVoteError(e));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="cosigners-panel">
      <p className="small-muted-md">
        {t(
          'Spolupodpisovatelia podpisujú a vetujú rozhodnutia TI vo svojej role; neotvárajú ich. Rola C patrí dozornému orgánu ({0}).',
          [supervisor || '—'],
        )}
      </p>
      <table className="cosigners-table">
        <thead>
          <tr>
            <th>{t('DID spolupodpisovateľa')}</th>
            <th>{t('Rola')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.map((c, index) => (
            <tr key={index}>
              <td>
                <TextInput
                  mono
                  aria-label={t('DID spolupodpisovateľa')}
                  value={c.did}
                  onChange={(e) =>
                    setList(list.map((x, i) => (i === index ? { ...x, did: e.target.value } : x)))
                  }
                />
              </td>
              <td>
                <select
                  aria-label={t('Rola')}
                  value={c.role}
                  onChange={(e) =>
                    setList(list.map((x, i) => (i === index ? { ...x, role: e.target.value } : x)))
                  }
                >
                  {ROLE_LETTERS.slice(2).map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setList(list.filter((_, i) => i !== index))}
                >
                  {t('Odobrať')}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="actions">
        <Button
          size="sm"
          variant="ghost"
          disabled={list.length >= ROLE_LETTERS.length}
          onClick={() => setList([...list, { did: '', role: 'C' }])}
        >
          {t('Pridať spolupodpisovateľa')}
        </Button>
        <Button
          size="sm"
          disabled={
            !preview.accredited ||
            same ||
            busy ||
            malformed.length > 0 ||
            list.some((c) => !c.did.trim())
          }
          title={
            preview.accredited ? '' : t('TI nie je na kontrakte akreditovaná; najprv ju predĺžte.')
          }
          onClick={() => {
            setDone('');
            setConfirming(true);
          }}
        >
          {t('Zmeniť spolupodpisovateľov')}
        </Button>
      </div>
      {malformed.map((c) => (
        <Notice key={c.did} tone="err">
          {t(
            'DID {0} nemá tvar did:ebsi:z… — zadajte ho raz, bez zopakovanej predpony did:ebsi:.',
            [c.did.trim()],
          )}
        </Notice>
      ))}
      {!preview.accredited && (
        <Notice tone="warn">
          {preview.accreditation_loss === 'tao'
            ? t(
                'Vaša organizácia (TAO) nie je akreditovaná: kontrakt spolupodpisovateľov zmeniť nedovolí, kým RootTAO akreditáciu neobnoví.',
              )
            : t(
                'Kontrakt TI teraz nepovažuje za akreditovanú, takže jej spolupodpisovateľov zmeniť nedovolí. Najprv predĺžte alebo obnovte jej akreditáciu.',
              )}
        </Notice>
      )}
      {(preview.shared_keys ?? []).map((shared) => (
        <Notice key={shared.key + shared.cosigner} tone="warn">
          {sharedKeyText(shared)}
        </Notice>
      ))}
      {supervisorAt > 0 && (
        <Notice tone="warn">
          {t(
            'Uveďte dozorný orgán ako prvého: kľúč, ktorý uvádzajú DID viacerých spolupodpisovateľov, podpisuje v role prvého z nich.',
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              setList([list[supervisorAt], ...list.filter((_, i) => i !== supervisorAt)])
            }
          >
            {t('Dať dozorný orgán na prvé miesto')}
          </Button>
        </Notice>
      )}
      {withoutSupervisor && (
        <Notice tone="warn">
          {t(
            'Rolu C by nemal dozorný orgán: jeho hlas a veto by mal niekto iný. Dozorný orgán dostane upozornenie.',
          )}
        </Notice>
      )}
      {!preview.complete && (
        <Notice tone="warn">
          {t(
            'Back-office ešte neprečítal všetky udalosti kontraktu; zoznam nižšie nemusí byť úplný.',
          )}
        </Notice>
      )}
      {!same && (preview.ending.proposals.length > 0 || preview.ending.rule_changes.length > 0) && (
        <Notice tone="warn">{endingText(preview.ending)}</Notice>
      )}
      {error && <Notice tone="err">{error}</Notice>}
      {done && <Notice tone="ok">{done}</Notice>}
      <ConfirmDialog
        open={confirming}
        busy={busy}
        danger
        title={t('Zmeniť spolupodpisovateľov TI?')}
        confirmLabel={busy ? t('Mení sa…') : t('Zmeniť a ukončiť návrhy')}
        cancelLabel={t('Zrušiť')}
        onCancel={() => setConfirming(false)}
        onConfirm={send}
      >
        <p>{endingText(preview.ending)}</p>
        {[...preview.ending.proposals, ...preview.ending.rule_changes].length > 0 && (
          <ul className="cosigners-ending">
            {preview.ending.proposals.map((ballot) => (
              <li key={'p' + ballot.id}>
                {t('návrh #{0}: {1}, {2}', [
                  ballot.id,
                  actionLabel(ballot.action),
                  proposalStateLabel(ballot.state),
                ])}
                {ballot.expires_at
                  ? ` · ${formatDateTime(new Date(ballot.expires_at * 1000))}`
                  : ''}
              </li>
            ))}
            {preview.ending.rule_changes.map((ballot) => (
              <li key={'a' + ballot.id}>
                {t('zmena pravidiel #{0}: {1}, {2}', [
                  ballot.id,
                  actionLabel(ballot.action),
                  proposalStateLabel(ballot.state),
                ])}
              </li>
            ))}
          </ul>
        )}
        {error && <Notice tone="err">{error}</Notice>}
      </ConfirmDialog>
    </div>
  );
}

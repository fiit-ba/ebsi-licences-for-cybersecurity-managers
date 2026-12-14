// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// The requests of the RootTAO (the supervisory authority) and of a TAO to a
// TI (audit §10, §16). Only a TI's own keys open a decision on chain: so they
// ask here, and the TI's status manager opens a case from the request - which
// then goes through the four-eyes approval and the contract's quorum, where
// role C signs or vetoes it - or declines it, saying why.

import { useCallback, useEffect, useState } from 'react';
import {
  declineSupervisorRequest,
  listSupervisorRequests,
  openSupervisorRequest,
} from '../../shared/api/oversight.ts';
import { proposalStateLabel } from '../../blockchain/governance.ts';
import { reasonLabel } from '../../shared/statusReasons.ts';
import { formatDateTime, t } from '../../shared/i18n/index.ts';
import Button from '../../shared/ui/Button.tsx';
import Notice from '../../shared/ui/Notice.tsx';
import Panel from '../../shared/ui/Panel.tsx';
import Table from '../../shared/ui/Table.tsx';
import TextInput from '../../shared/ui/TextInput.tsx';

const ACTIONS = {
  suspend: () => t('Pozastavenie'),
  revoke: () => t('Odňatie'),
};

const REQUESTERS = {
  rtao: () => t('RootTAO'),
  tao: () => t('TAO'),
};

/**
 * Where a request stands.
 * @param row - The request.
 * @returns A short description.
 */
function progress(row) {
  if (!row.answered_at) return t('čaká na odpoveď TI');
  if (row.declined) return t('TI odmietla: {0}', [row.answer_note]);
  if (row.applied_at) return t('vykonané');
  if (row.closed_at) return t('konanie skončilo bez zmeny');
  if (row.onchain_proposal_id)
    return t('návrh #{0} na chaine ({1}) — podpisuje alebo vetuje ho rola C v Riadení', [
      row.onchain_proposal_id,
      proposalStateLabel(row.onchain_state),
    ]);
  return row.decision === 'approved'
    ? t('schválené, čaká na kontrakt')
    : t('TI otvorila konanie, čaká na druhého schvaľovateľa');
}

/**
 * Render the RootTAO's and TAOs' requests the operator sees.
 * @param options - `{ refresh }`: a counter that reloads the list when it changes;
 * `onChanged`: called after the TI opened a case.
 * @returns The rendered React content, or nothing without requests.
 */
export default function SupervisorRequests(options) {
  const { refresh = 0, onChanged = () => {} } = options;
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState('');
  const [declining, setDeclining] = useState(null);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState(null);

  const load = useCallback(() => {
    listSupervisorRequests()
      .then((value) => setRows(value.results ?? []))
      .catch(() => setRows([]));
  }, []);
  useEffect(load, [load, refresh]);
  if (rows.length === 0) return null;

  /**
   * Run one answer and reload.
   * @param key - The busy key.
   * @param work - The request.
   * @param done - The success message.
   * @returns Completion.
   */
  async function answer(key, work, done) {
    setBusy(key);
    setMessage(null);
    try {
      await work();
      setMessage({ tone: 'ok', text: done });
      setDeclining(null);
      setNote('');
      load();
      onChanged();
    } catch (e) {
      setMessage({ tone: 'err', text: e.message });
    } finally {
      setBusy('');
    }
  }

  return (
    <Panel
      className="supervisor-requests"
      title={t('Žiadosti o pozastavenie a odňatie')}
      hint={t(
        'RootTAO ani TAO rozhodnutie na chaine neotvárajú: požiadajú TI. TI z žiadosti otvorí konanie (schvaľuje ho druhý správca statusov a potom kvórum kontraktu, kde ho rola C podpíše alebo vetuje), alebo ju odmietne s odôvodnením.',
      )}
    >
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <Table>
        <thead>
          <tr>
            <th>{t('Licencia')}</th>
            <th>{t('Úkon')}</th>
            <th>{t('Dôvod')}</th>
            <th>{t('Požiadal')}</th>
            <th>{t('Stav')}</th>
            <th>{t('Odpoveď')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.request_id} data-request={row.request_id}>
              <td className="mono" title={row.credential_id}>
                {row.licence_number || row.credential_id.slice(-12)}
                <div className="muted">{row.certification_body}</div>
              </td>
              <td>{(ACTIONS[row.action] ?? (() => row.action))()}</td>
              <td>
                {reasonLabel(row.reason_code)}
                {row.reason_note && <div className="muted">{row.reason_note}</div>}
              </td>
              <td>
                {row.requested_by}
                <div className="muted">
                  {(REQUESTERS[row.requester_kind] ?? (() => row.requester_kind))()} ·{' '}
                  {formatDateTime(new Date(row.requested_at))}
                </div>
              </td>
              <td>{progress(row)}</td>
              <td>
                {row.can_answer ? (
                  declining === row.request_id ? (
                    <div className="actions">
                      <TextInput
                        aria-label={t('Prečo')}
                        value={note}
                        maxLength={500}
                        placeholder={t('Prečo')}
                        onChange={(e) => setNote(e.target.value)}
                      />
                      <Button
                        size="sm"
                        className="danger"
                        disabled={!note.trim() || busy === row.request_id}
                        onClick={() =>
                          answer(
                            row.request_id,
                            () => declineSupervisorRequest(row.request_id, note.trim()),
                            row.requester_kind === 'tao'
                              ? t('Žiadosť je odmietnutá; TAO dostane upozornenie.')
                              : t('Žiadosť je odmietnutá; dozorný orgán dostane upozornenie.'),
                          )
                        }
                      >
                        {t('Odmietnuť')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeclining(null)}>
                        {t('Zrušiť')}
                      </Button>
                    </div>
                  ) : (
                    <div className="actions">
                      <Button
                        size="sm"
                        disabled={busy === row.request_id}
                        onClick={() =>
                          answer(
                            row.request_id,
                            () => openSupervisorRequest(row.request_id),
                            t('Konanie je otvorené. Schváliť ho musí iný správca statusov.'),
                          )
                        }
                      >
                        {t('Otvoriť konanie')}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="danger"
                        onClick={() => {
                          setNote('');
                          setDeclining(row.request_id);
                        }}
                      >
                        {t('Odmietnuť…')}
                      </Button>
                    </div>
                  )
                ) : (
                  <span className="muted">—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Panel>
  );
}

// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { useMemo, useState } from 'react';
import { governanceVote } from '../../shared/api/governance.ts';
import { explainVoteError } from '../../blockchain/governance.ts';
import ConfirmDialog from '../../shared/ui/ConfirmDialog.tsx';
import Panel from '../../shared/ui/Panel.tsx';
import { t } from '../../shared/i18n/index.ts';
import { useHighlightedRow } from '../../shared/useHighlightedRow.ts';
import AuditPanel from './components/AuditPanel.tsx';
import GovernanceOverview from './components/GovernanceOverview.tsx';
import ProposalTable from './components/ProposalTable.tsx';
import VotingPanel from './components/VotingPanel.tsx';
import {
  actionLabel,
  doneMessage,
  roleName,
  roleOfSigner,
  short,
  tiKey,
} from './governanceFormat.ts';
import RulesPanel from './rules/RulesPanel.tsx';
import useGovernanceData from './useGovernanceData.ts';
import useGovernanceRoles from './useGovernanceRoles.ts';

/**
 * The Revocation Governance Contract (component 10): its state, and voting.
 *
 * Every TAO has its own contract and every TI its own signers and rules on it; the tab shows one TI
 * at a time, on the contract of its TAO. A TI another TAO took over is there twice: its older
 * licences are decided on its former TAO's contract. State is read straight from the ledger rather
 * than from the back-office's copy of it. Votes are cast with role keys KMS protects (see
 * shared/api/governance.ts): the TI's A and B keys, and a cosigner's when its DID is the operator's
 * own TAO's or root's.
 * @param options - Existing component inputs: {contract}.
 * @returns The rendered React content.
 */
export default function GovernanceTab(options) {
  const [busy, setBusy] = useState('');
  const [outcome, setOutcome] = useState(null);
  const [pendingVeto, setPendingVeto] = useState(null);

  const { roles, role, setRole } = useGovernanceRoles();
  // The TI shown: the operator's choice, else the back-office's default (the operator's own).
  const tis = roles?.tis ?? [];
  const [chosenTi, setTi] = useState('');
  const shown =
    tis.find((item) => tiKey(item) === chosenTi) ??
    tis.find((item) => item.did === roles?.ti && !item.withdrawn) ??
    tis[0];
  const ti = shown?.did ?? roles?.ti ?? '';
  // Every TAO has its own contract: the chosen TI's, else the installation's only one.
  const contract = shown?.contract || options.contract;

  // The keys held here that vote for the TI shown, by role: its A and B, and its cosigners' held here.
  const addressOfRole = useMemo(
    () => (shown?.addresses ?? roles?.addresses ?? {}) as Record<string, string>,
    [roles, shown],
  );
  // The roles the operator votes in for this TI: its body roles, and the cosigner roles its own
  // organization's DID holds.
  const available = useMemo(
    () => [...new Set([...(roles?.roles ?? []), ...(shown?.cosigner_roles ?? [])])],
    [roles, shown],
  );
  const voterRole = available.includes(role) ? role : (available[0] ?? '');
  const voter = addressOfRole[voterRole] ?? '';
  const { info, proposals, error, loading, refresh } = useGovernanceData(contract, ti, voter);
  // A proposal a sign-in notice links to (?proposal=…).
  const highlightedProposal = useHighlightedRow('proposal', proposals.length > 0);

  const roleOfAddress = useMemo(
    () => Object.fromEntries(Object.entries(addressOfRole).map(([r, a]) => [a.toLowerCase(), r])),
    [addressOfRole],
  );

  /**
   * "A" or "A · certifikačný orgán · navrhovateľ"; a short address for a non-signer.
   * @param address - Governance contract address on the configured ledger.
   * @param compact - Whether to show the existing short role/address label.
   * @returns The known role label or the original/shortened address.
   */

  function label(address, compact = false) {
    if (!address) return '';
    const r = roleOfSigner(info, address) ?? roleOfAddress[address.toLowerCase()];
    if (r) return compact ? r : `${r} · ${roleName(r) ?? t('rola')}`;
    return compact ? short(address) : address;
  }

  // Unknown when the back-office does not say which address a role signs as; the
  // contract then has the last word.
  const voterIsSigner = !voter || !info ? true : Boolean(roleOfSigner(info, voter));
  const canAct = Boolean(voterRole);
  // A TI's rules and keys are its own: its operators see and change them, a TAO or the root does
  // not. They are changed with the TI's own A and B keys.
  const bodyRoles = roles?.roles ?? [];
  const tiOperator = bodyRoles.length > 0 || roles?.organization_kind === 'ti';
  const rulesRole = bodyRoles.includes(voterRole) ? voterRole : (bodyRoles[0] ?? '');

  /**
   * Submit the selected governance vote with the chosen role's key and refresh ledger state.
   * @param p - Ledger proposal with its current ballot and proposer.
   * @param kind - Existing action, vote or policy kind.
   * @param confirmed - Whether the existing destructive-action confirmation has completed.
   * @returns No return value; the existing operation updates its owned state or storage.
   */
  async function vote(p, kind, confirmed = false) {
    if (kind === 'cancel' && !confirmed) {
      setPendingVeto(p);
      return;
    }
    setBusy(`${p.id}:${kind}`);
    setOutcome(null);
    try {
      const r = await governanceVote(p.id, kind, voterRole, contract);
      setOutcome({
        ok: true,
        id: p.id,
        text: r.approved
          ? t(
              'Schválené v back-office ako druhý pracovník (štvor-oký princíp). Podpis roly B sa odosiela na chain.',
            )
          : doneMessage(kind),
        tx: r.transaction_hash,
      });
      await refresh();
      // The back-office signs and reconciles in the background.
      setTimeout(refresh, 4000);
    } catch (e) {
      setOutcome({ ok: false, id: p.id, text: explainVoteError(e) });
    } finally {
      setBusy('');
    }
  }

  if (!contract) {
    return (
      <Panel
        hint={t(
          'Nie je nakonfigurovaný žiadny kontrakt. Back-office beží len na štvor-okom princípe, čo je pilotný stav pred nasadením kontraktu.',
        )}
        title={t('Kontrakt riadenia')}
      >
        <p className="footnote">
          {t(
            'Obe kontroly sú súbežné a chránia pred odlišnými hrozbami, takže neprítomnosť kontraktu neoslabuje aplikačnú kontrolu. Nasadenie:',
          )}{' '}
          <code>cd contracts &amp;&amp; npm run deploy:besu</code>.
        </p>
      </Panel>
    );
  }

  return (
    <>
      <GovernanceOverview
        error={error}
        info={info}
        label={label}
        loading={loading}
        onRefresh={refresh}
        tis={tis}
        ti={shown ? tiKey(shown) : ''}
        onTi={setTi}
        supervisorDid={roles?.supervisor_did ?? ''}
      />

      <VotingPanel
        roles={roles && { ...roles, addresses: addressOfRole }}
        available={available}
        role={voterRole}
        onRole={setRole}
        ti={shown}
        tis={tis}
      />

      <ProposalTable
        proposals={proposals}
        highlighted={highlightedProposal}
        info={info}
        voter={voter}
        voterRole={voterRole}
        canAct={canAct}
        isSigner={voterIsSigner}
        busy={busy}
        outcome={outcome}
        onVote={vote}
      />

      {info?.ti && tiOperator && (
        <RulesPanel
          key={`${contract}|${info.ti}`}
          contract={contract}
          ti={info.ti}
          info={info}
          bounds={roles?.bounds}
          role={rulesRole}
          voter={addressOfRole[rulesRole] ?? ''}
          canAct={Boolean(rulesRole)}
          isSigner={voterIsSigner}
          label={label}
          proposals={proposals}
          onChanged={refresh}
        />
      )}

      <AuditPanel contract={contract} />

      <ConfirmDialog
        open={Boolean(pendingVeto)}
        title={
          pendingVeto
            ? t('Vetovať návrh #{0} ({1})?', [pendingVeto.id, actionLabel(pendingVeto.action)])
            : ''
        }
        confirmLabel={t('Vetovať návrh')}
        cancelLabel={t('Zrušiť')}
        busy={Boolean(pendingVeto && busy === `${pendingVeto.id}:cancel`)}
        danger
        onCancel={() => setPendingVeto(null)}
        onConfirm={async () => {
          await vote(pendingVeto, 'cancel', true);
          setPendingVeto(null);
        }}
      >
        <p>{t('Veto jedného oprávneného signatára návrh okamžite uzavrie.')}</p>
        <p className="muted">
          {t('Licencia zostane bez zmeny; rovnakú zmenu možno navrhnúť znova.')}
        </p>
      </ConfirmDialog>
    </>
  );
}

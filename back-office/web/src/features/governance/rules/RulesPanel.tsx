// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { useCallback, useEffect, useRef, useState } from 'react';
import { governanceAdmin, governanceCheck } from '../../../shared/api/governance.ts';
import {
  castAdminVote,
  explainVoteError,
  listAdminProposals,
  tiIdOf,
} from '../../../blockchain/governance.ts';
import Button from '../../../shared/ui/Button.tsx';
import ConfirmDialog from '../../../shared/ui/ConfirmDialog.tsx';
import FormActions from '../../../shared/ui/FormActions.tsx';
import Notice from '../../../shared/ui/Notice.tsx';
import Panel from '../../../shared/ui/Panel.tsx';
import { t } from '../../../shared/i18n/index.ts';
import { OPEN, adminDoneMessage, cosignerRoleWarning, short } from '../governanceFormat.ts';
import Progress from '../components/Progress.tsx';
import AdminProposalTable from './AdminProposalTable.tsx';
import RuleChangeForm from './RuleChangeForm.tsx';
import { changeFrom, formFor, verdictNotice } from './ruleChange.ts';

/**
 * One TI's rules on the contract and changing them (component 10.4, design decisions D19).
 *
 * A change goes through the contract's own admin policy. The back-office adds
 * its rule for the certification body's keys: stricter is theirs to propose,
 * looser - or a different set of signers - only after the supervisory
 * authority has signed. The console asks the back-office rather than
 * restating that rule (registry/governance/admin/check); the back-office is
 * what enforces it.
 *
 * A TI without accreditation changes no rules and no signers: the form is gone then, and what is
 * open can only be vetoed or closed.
 * @param options - Component inputs: {contract, ti, info, bounds, mode, role, voter, voterRole, voterRoles, listedBy, canAct, isSigner, label, proposals, onChanged}.
 * @returns The rendered React content.
 */
export default function RulesPanel(options) {
  const {
    contract,
    ti,
    info,
    bounds,
    mode,
    role,
    voter,
    voterRole,
    voterRoles,
    listedBy = [],
    canAct,
    isSigner,
    label,
    proposals = [],
    onChanged,
  } = options;

  const n = info.rolesPresent.length;
  const [changes, setChanges] = useState([]);
  const [cosign, setCosign] = useState({});
  const [form, setForm] = useState(() => formFor('set_policy', info));
  const [formTouched, setFormTouched] = useState(false);
  const [verdict, setVerdict] = useState(null);
  const [adminError, setAdminError] = useState('');
  const [busy, setBusy] = useState('');
  const [stage, setStage] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const [pendingVeto, setPendingVeto] = useState(null);
  const loadRequest = useRef(0);
  const mountedRef = useRef(true);

  const byBackend = mode === 'backend';
  const stopped = info.accredited === false;
  // Stored keys the DID Registry no longer lists: they hold no role, and clearing them changes none.
  const dead = info.signers.filter((signer) => signer.live === false);
  const { change, missing } = changeFrom(form);
  const key = JSON.stringify(change ?? null);

  const updateForm = (next) => {
    setFormTouched(true);
    setForm(next);
  };

  const load = useCallback(async () => {
    if (!mountedRef.current) return;
    const request = loadRequest.current + 1;
    loadRequest.current = request;
    const fresh = () => mountedRef.current && request === loadRequest.current;
    setAdminError('');
    try {
      const tiId = tiIdOf(ti).toLowerCase();
      const list = (await listAdminProposals(contract)).filter(
        (p) => String(p.tiId).toLowerCase() === tiId,
      );
      if (!fresh()) return;
      setChanges(list);
      // Whether the body's key may co-sign each open change, as the back-office sees it.
      if (byBackend && role) {
        // An approved one takes a signature again once its quorum is lost.
        const open = list.filter((p) => OPEN.has(p.state));
        const answers = await Promise.all(
          open.map((p) =>
            governanceCheck({ role, admin_proposal_id: String(p.id), contract }).catch(() => null),
          ),
        );
        if (!fresh()) return;
        setCosign(Object.fromEntries(open.map((p, i) => [p.id, answers[i]])));
      } else {
        setCosign({});
      }
    } catch (e) {
      if (fresh()) setAdminError(explainVoteError(e));
    }
  }, [byBackend, contract, role, ti]);

  // Set on every mount (StrictMode remounts once in development), and declared
  // before the load effect so the remount finds it set: effects run in order.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadRequest.current += 1;
    };
  }, []);

  useEffect(() => {
    load();
  }, [load, info.version]);

  useEffect(() => {
    if (!formTouched) {
      setForm((current) => formFor(current.action, info, current.kind));
    }
  }, [formTouched, info]);

  // Ask the back-office about the change in the form, once typing settles.
  useEffect(() => {
    setVerdict(null);
    if (!change || stopped) return undefined;
    let current = true;
    const asRole = voterRole || role;
    const timer = setTimeout(() => {
      // Before the roles load there is no role yet; the rule is then the body's.
      governanceCheck({ ...(asRole ? { role: asRole } : {}), change, ti, contract })
        .then((answer) => current && setVerdict(answer))
        .catch((e) => current && setVerdict({ error: explainVoteError(e) }));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, voterRole, role, info.version, ti, contract, stopped]);

  /**
   * Submit the current form and retain its existing busy, success and refusal states.
   * @param vote - Existing sign, execute, cancel, expire or propose operation.
   * @param target - Selected rule-change proposal; omitted when proposing a new change.
   * @param confirmed - Whether the existing destructive-action confirmation has completed.
   * @returns No return value; the existing operation updates its owned state or storage.
   */
  async function submit(vote: string, target?: { id: number }, confirmed = false) {
    if (!mountedRef.current) return;
    if (vote === 'cancel' && !confirmed) {
      setPendingVeto(target);
      return;
    }
    setBusy(vote === 'propose' ? 'propose' : `${target.id}:${vote}`);
    setOutcome(null);
    try {
      let tx;
      let quorum = null;
      let warning = '';
      if (mode === 'wallet') {
        const sent = await castAdminVote(
          contract,
          vote === 'propose' ? { vote, change, ti } : { vote, id: target.id },
          (name, hash) => mountedRef.current && setStage({ name, hash }),
        );
        tx = sent.hash;
        quorum = sent.quorum;
        warning = cosignerRoleWarning(listedBy, sent.signedAs);
      } else {
        const r = await governanceAdmin(
          vote === 'propose'
            ? { vote, role, change, ti, contract }
            : { vote, role, admin_proposal_id: String(target.id), contract },
        );
        tx = r.transaction_hash;
        // The signature completed the quorum: the change applied with it, or waits for its timelock.
        if (r.executable_at)
          quorum = {
            executed: r.state === 'executed',
            executableAt: Date.parse(r.executable_at) / 1000,
          };
      }
      if (!mountedRef.current) return;
      setOutcome({ ok: true, text: adminDoneMessage(vote, quorum) + warning, tx });
      await load();
      await onChanged();
      if (!mountedRef.current) return;
      setFormTouched(false);
      setForm((current) => formFor(current.action, info, current.kind));
    } catch (e) {
      if (mountedRef.current) setOutcome({ ok: false, text: explainVoteError(e) });
    } finally {
      if (mountedRef.current) {
        setBusy('');
        setStage(null);
      }
    }
  }

  // Only the TI's own keys open a rule change: the supervisory authority signs and vetoes.
  const supervisor = voterRole === 'C';
  const notice = missing
    ? { tone: 'info', text: missing }
    : verdictNotice(verdict ?? (supervisor ? {} : null), voterRole, true);
  // Through the back-office the back-office's answer decides; a wallet's own key
  // answers to the contract alone, which simulates the call before sending.
  const canPropose =
    Boolean(change) && !supervisor && (byBackend ? Boolean(verdict?.allowed) : true);
  // A later change of the same rule overtakes an earlier one that has not run yet.
  const sameRule = (other) =>
    change &&
    other.action === change.action &&
    (change.action === 'set_proposal_ttl' ||
      (change.action === 'set_policy' && other.kind === change.kind));
  const competing =
    change && !stopped ? changes.filter((p) => OPEN.has(p.state) && sameRule(p.change)) : [];
  // A looser policy restarts the timelock of every decision of its kind approved before it.
  const postponed =
    !stopped && change?.action === 'set_policy' && (verdict?.loosens ?? []).length
      ? (change.kind === 'admin'
          ? changes
          : proposals.filter((p) => p.action === change.kind)
        ).filter((p) => p.state === 'APPROVED')
      : [];

  return (
    <Panel
      hint={t(
        'Každá TI má v kontrakte vlastné kľúče a pravidlá. Každý kľúč patrí jednej role — A a B sú kľúče DID samotnej TI, C podpisuje ktorýkoľvek platný kľúč DID orgánu dohľadu — a kvórum počíta roly, nie kľúče. Každý druh rozhodnutia má vlastné pravidlo: koľko rolí, ktoré z nich povinne, ktoré môžu vetovať a aký časový zámok. Pravidlá mení kontrakt vlastným kvórom podľa pravidla zmeny pravidiel (komponent 10.4).',
      )}
      title={t('Pravidlá kontraktu')}
    >
      {stopped ? (
        <Notice tone="warn">
          {t(
            'TI nie je akreditovaná: kontrakt jej teraz nedovolí zmeniť pravidlá ani vymeniť kľúče. Otvorené zmeny možno len vetovať alebo uzavrieť.',
          )}
        </Notice>
      ) : (
        <RuleChangeForm bounds={bounds} form={form} info={info} label={label} onForm={updateForm} />
      )}

      {!stopped && dead.length > 0 && (
        <Notice tone="warn">
          {t(
            'Register DID už neuvádza tieto kľúče TI, takže nemajú rolu: {0}. Odobratie takého kľúča nič nemení na pravidlách a kontrakt ho neodmietne.',
            [dead.map((signer) => `${short(signer.address)} (${signer.role})`).join(', ')],
          )}
          <FormActions className="mt-1">
            {dead.map((signer) => (
              <Button
                key={signer.address}
                size="sm"
                variant="ghost"
                disabled={Boolean(busy)}
                onClick={() =>
                  updateForm({ ...formFor('remove_signer', info), subject: signer.address })
                }
              >
                {t('Pripraviť odobratie {0}', [short(signer.address)])}
              </Button>
            ))}
          </FormActions>
        </Notice>
      )}

      {adminError && <Notice tone="err">{adminError}</Notice>}
      {!stopped && notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      {competing.length > 0 && (
        <Notice tone="warn">
          {t(
            'Zmena toho istého pravidla je už otvorená (#{0}). Ktorá sa vykoná, tá prekoná tú druhú: staršia sa potom už vykonať nedá.',
            [competing.map((p) => p.id).join(', #')],
          )}
        </Notice>
      )}
      {postponed.length > 0 && (
        <Notice tone="warn">
          {t(
            'Uvoľnenie odloží {0} schválených rozhodnutí tohto druhu (#{1}): po vykonaní zmeny čakajú celý časový zámok odznova a ich lehota sa predĺži s ním.',
            [postponed.length, postponed.map((p) => p.id).join(', #')],
          )}
        </Notice>
      )}

      {!stopped && (
        <FormActions>
          <Button
            disabled={!canPropose || !canAct || !isSigner || Boolean(busy)}
            onClick={() => submit('propose')}
          >
            {busy === 'propose' ? t('Odosiela sa…') : t('Navrhnúť zmenu')}
          </Button>
        </FormActions>
      )}

      <Progress stage={stage} outcome={outcome} />

      <AdminProposalTable
        byBackend={byBackend}
        canAct={canAct}
        changes={changes}
        cosign={cosign}
        info={info}
        isSigner={isSigner}
        label={label}
        n={n}
        busy={busy}
        voter={voter}
        voterRole={voterRole}
        voterRoles={voterRoles}
        onVote={(target, nextVote) => submit(nextVote, target)}
      />

      <p className="footnote">
        {t(
          'Pravidlo pre kľúče certifikačného orgánu: sprísniť multisig môže sám; zmenu, ktorá ho uvoľňuje alebo mení signatárov, otvorí jeho kľúč, no druhý kľúč certifikačného orgánu sa k nej pripojí až po podpise orgánu dohľadu — ten istý princíp ako pri vete, kde je zastavenie ľahké a rozhodnutie ťažké. Zmeny pravidiel otvárajú len vlastné kľúče TI; orgán dohľadu ich podpisuje alebo vetuje. Vlastné kľúče (A, B) môže vymeniť sám. Kľúče orgánu dohľadu sú v jeho vlastnom DID a mení ich len on; spolupodpisovateľov TI nastavuje TAO. Nikdy nie pod 2 roly. Jeden človek dá za certifikačný orgán najviac jeden podpis na jednu zmenu.',
        )}
        {voterRole === 'C' &&
          t(
            ' Hlasujete ako orgán dohľadu: zmeny pravidiel podpisujete alebo vetujete, otvára ich kľúč certifikačného orgánu.',
          )}
      </p>
      <p className="footnote">
        {t(
          'Zmena pravidiel čaká po dosiahnutí kvóra aspoň tak dlho ako rozhodnutia, ktorých sa týka (v pilote 24 h), a vetovať ju môže signatár roly s právom veta alebo ten, kto ju navrhol — okrem kľúča, ktorý sa odoberá alebo vymieňa. Vykoná ju ktorýkoľvek signatár po uplynutí časového zámku. Pri vykonaní sa kvórum overuje znova podľa platných pravidiel a počítajú sa len podpisy kľúčov, ktoré sú stále signatármi; odobratý kľúč sa signatárom už nestane. Kvórum, ktoré sa stratí a znova obnoví podpisom, spustí časový zámok odznova, rovnako ako uvoľnenie pravidla. Schválené rozhodnutie si drží aj časový zámok a veto pravidla, ktoré platilo pri jeho kvóre. Neskoršia zmena toho istého pravidla prekoná staršiu, ešte nevykonanú. Štvor-oký princíp v back-office ostáva dvaja ľudia bez ohľadu na pravidlá na chaine — je to iná kontrola (komponent 10.4).',
        )}
      </p>
      <ConfirmDialog
        open={Boolean(pendingVeto)}
        title={pendingVeto ? t('Vetovať zmenu pravidiel #{0}?', [pendingVeto.id]) : ''}
        confirmLabel={t('Vetovať zmenu')}
        cancelLabel={t('Zrušiť')}
        busy={Boolean(pendingVeto && busy === `${pendingVeto.id}:cancel`)}
        danger
        onCancel={() => setPendingVeto(null)}
        onConfirm={async () => {
          await submit('cancel', pendingVeto, true);
          if (mountedRef.current) setPendingVeto(null);
        }}
      >
        <p>{t('Veto jedného oprávneného signatára zmenu pravidiel okamžite uzavrie.')}</p>
        <p className="muted">{t('Rovnakú zmenu pravidiel možno neskôr navrhnúť znova.')}</p>
      </ConfirmDialog>
    </Panel>
  );
}

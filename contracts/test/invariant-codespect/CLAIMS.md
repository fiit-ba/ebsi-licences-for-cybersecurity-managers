# Documented claims → fuzz coverage

Every testable statement about the contracts' behaviour in `README.md`,
`docs/sequence-diagrams.md` and the contracts' NatSpec, and the check that
covers it. **S** = stateful (the handler, `test/invariant-codespect/*Invariants*.t.sol`),
**P** = stateless property fuzz (`PropertyFuzz.t.sol`), **K** = a finding of
the audit report, asserted only with `FUZZ_KNOWN_ISSUES=true`.

Written against the audited commit `214e150` and maintained through the fix
review; every row below holds at the final commit `da6cfc7` unless it says
otherwise.

"Both ways" means the handler's model decides the outcome and the call must
succeed exactly when the model allows it (`V_UNAUTHORISED` / `V_LIVENESS`).

## Running

```bash
forge test --match-path 'test/invariant-codespect/*'                # everything (the review's campaign, foundry.toml defaults)
FOUNDRY_INVARIANT_RUNS=256 FOUNDRY_INVARIANT_DEPTH=500 \
  forge test --match-path 'test/invariant-codespect/*'              # a longer campaign
forge test --match-contract GovernanceInvariantsTest -vv            # + per-action stats (last run)
FUZZ_KNOWN_ISSUES=true forge test --match-path 'test/invariant-codespect/*'  # + known findings
FUZZ_KNOWN_ISSUES=true FUZZ_KNOWN_ONLY=known:stale-reinstate \
  FOUNDRY_INVARIANT_RUNS=300 forge test --match-test invariant_KNOWN_findings --match-contract GovernanceInvariantsTest
FOUNDRY_FUZZ_SEED=7 forge test --match-contract RandomConfigInvariantsTest -vv  # another random world
```

Known-finding categories, each an audit finding (all fixed at the final commit,
where `invariant_KNOWN_findings` holds):

| Category | Finding | Runs to reach it at `214e150` |
|---|---|---|
| `known:timelock-not-restarted` | [Medium] A quorum regained without a new signature keeps its old timelock | ~1500 |
| `known:stale-reinstate` | [Medium] An earlier approved reinstatement can undo an emergency suspension | ~300 |
| `known:setGovernance-no-did-check` | [High] A TAO key dropped from the DID Registry keeps the owner powers (`setGovernance`) | — (no longer raised: `setGovernance` is set-once and ends the ownership) |
| `known:transferOwnership-no-did` | same finding (`transferOwnership`) | — (no longer raised: the TAO is any key of its DID, no owner to transfer) |

## Variants (worlds)

| Contract | World |
|---|---|
| `GovernanceInvariantsTest` | as deployed: TI one `config/pilot.json`, TI two `config/production.json`; A, B keys, supervisor cosigner C. One invariant per property |
| `MultiKeyInvariantsTest` | backup keys per role, two supervisors (C, D), 3-of-4 policies (two cosigned roles, so cosigners alone meet no quorum), TI one's DID cosigning for TI two, C required/sole veto on TI two's revocations |
| `StrictSupervisorInvariantsTest` | component 10.2's alternative (`config/production.json`): C required on revocation, and here also on reinstatement and rule changes; every role may veto |
| `MinimalQuorumInvariantsTest` | the lowest bar `addTi` accepts: threshold 2 (`MIN_THRESHOLD`) everywhere and no timelock, so rule changes apply with their second signature; TI two has one own key, so the supervisor completes each of its quorums |
| `ZeroDelayInvariantsTest` | the pilot's roles, no status-policy timelock, rule changes 24 h: rule changes may lower the `admin` timelock to 0 while older ones still hold 24 h |
| `RandomConfigInvariantsTest` | random keys, roles 1..4, cosigners on roles no TI key holds, and policies `addTi` accepts (threshold ≥ 2 and above the cosigners' roles, `admin` covering the others), per `FOUNDRY_FUZZ_SEED` (printed with `-vv`) |

Every variant's environment varies the same things: DID Registry keys (any key
under any DID, incl. the TAO's), the TI's accreditation, its second attribute
(by this TAO / another TAO / revoked), the TAO's and the root's
accreditation, time, cosigner lists, and beacon upgrades mid-run.

## Registry (`CertificateRegistry`)

| Claim | Source | Check |
|---|---|---|
| Only an active own key of `keccak256(issuerDid)` registers, never a cosigner's; empty fields, `validUntil` set and ≤ `validFrom`, standing NONE or REVOKED refused | README, diagram 3, NatSpec | S both ways (`registerCertificate`), `invariant_NEW_registerOnlyByTheIssuingTi` |
| The key is computed on chain from the TI's DID and the id hash; a TI cannot take another's key | README "Audit verification", NatSpec | S (returned key), P `testFuzz_HashFormulas` |
| An id is recorded once per TI; the same id at two TIs is two certificates | NatSpec | S both ways (6 ids × 2 TIs) |
| The credential hash is neither checked nor unique (a copied hash blocks nothing) | README "The credential's hash" | S (all records share one hash; liveness) |
| A record changes only through `suspendNow` and an executed proposal, to the standing the action implies | README component 10, diagrams 4–5 | S `_checkRecords` (unexpected-standing) |
| REVOKED is terminal; nothing is proposed for a revoked certificate | README, NatSpec | S `_checkRecords`, both ways in `proposeAction`/`execute` |
| Issuer, validity, hash and `registeredAt` never change; `changedAt` marks each change | NatSpec (struct) | S record-mutated |
| `suspendNow`: one signature of the issuing TI's own key (a cosigner's cannot), VALID only, reason required, no accreditation check (a revoked TI withdraws its certificates) | README, diagram 4, NatSpec | S both ways (`suspendNow`, accreditation toggled), `invariant_NEW_suspendNowOnlyByTheIssuingTi` |
| A TI changes only its own certificates | NatSpec, diagram 5 | S both ways (cross-TI certificate picks) |
| Only governance calls `applyExecuted` | NatSpec | S `attackApplyExecuted` |
| Executing is applying: the standing changes in the same transaction as `ProposalExecuted`, after it | README "Executing is applying", diagram 5 | S events (order, proposal id, signer) |
| Ownership cannot be renounced | NatSpec | S `taoForbidden` |
| `setGovernance` needs code that names this registry; only the owner, once (it ends the ownership): the contracts are linked once and cannot be repointed | NatSpec, README | S `taoForbidden`, `attackTaoFunctions` |

## Accreditation and the TAO (`TiAccreditation`, `TiConfiguration`)

| Claim | Source | Check |
|---|---|---|
| `isActiveTi`: attribute type TI, by this TAO, every parent a TAO up to a RootTAO within 32 hops; unknown/revoked/other TAO/broken/cycle → not active | README "One contract per TAO", NatSpec | P `testFuzz_TrustChainWalk` (0–41 levels, breaks, cycles, other TAO); S via accreditation model at every layer |
| Accreditation is asked when something starts and when it takes effect, not on signatures, vetoes or `suspendNow` | README, diagram 1 | S both ways (sign/cancel/suspend model ignores it; propose/register/execute require it) |
| The EBSI registries are immutables: no transaction moves them, upgrades included | README, NatSpec | S `_checkAccess`, `upgradeBeacons` |
| `taoDid` set once | NatSpec | S `_checkAccess` |
| The TAO is any key the DID Registry lists for the TAO's DID, at that moment (`onlyTao`: `addTi`, `setCosigners`, `setTiAttribute`); no owner key | README "The TAO's key" | S both ways (`taoSetCosigners`, `taoSetTiAttribute`; TAO key toggled) |
| The TAO changes cosigners only of an accredited TI | README | S both ways (`taoSetCosigners`) |
| Only the TAO calls TAO functions | README | S `attackTaoFunctions` |
| A TI is set up once | NatSpec | S `taoForbidden` |
| `setTiAttribute` only to a live attribute ("a revoked attribute never comes back") | README | S both ways |
| Cosigners: never the TI's own DID, each DID once, roles 1..8, no role a TI key holds, together never a policy's threshold, every policy still reachable after a change | README "Roles and policies", NatSpec | S both ways (random lists), `invariant_FIX_cosignersNeverDecideAlone` |
| A TI's signer keys, policies and lifetime change only through its own quorum | README "Self-administration" | S `_checkConfiguration` (model of policies/TTL/roles vs `getTi`) |
| `getTi` returns everything; `version` counts applied rule changes and the TAO's attribute/cosigner changes | README | S `_checkConfiguration` |
| Ownership cannot be renounced; no re-initialization; implementations locked | README, NatSpec | S `taoForbidden`; P `testFuzz_ImplementationsCannotBeInitialized` |
| Beacon proxies; ERC-7201 namespaces keep state across an upgrade | README | S `upgradeBeacons` (every check keeps holding after) |
| `getImplementationInitSelector` / ERC-165 for EBSI's factory | NatSpec (component 10.0) | P `test_AdvertisesItsInitializerToTheFactory` |

## Roles and policies

| Claim | Source | Check |
|---|---|---|
| A key holds its role only while the DID Registry shows it under the TI's DID; its earlier signatures stop counting | README, diagram 1 | S `_checkRoles` (roleOf vs model, live), quorum model |
| A cosigner signs with any key of its DID; keys rotate there, not here | README | S (supervisor keys toggled, second key) |
| A TI's own key signs with its own role only (no cosigner fallback) | README | S `_checkRoles` |
| A quorum counts roles, not keys | README | S model (`MultiKeyInvariantsTest`), P `testFuzz_PolicySemantics` |
| `Role` / `RoleSet`: one bit per role, bit 0 for role 1 | README | P `testFuzz_RoleSetBits`, `testFuzz_RoleSetAlgebra` |
| Policy fields: threshold, required roles, veto roles (at least one present), timelock | README | P `testFuzz_PolicySemantics`; S `_checkConfiguration` (well formed, reachable) |
| Timelock ≤ `MAX_TIMELOCK`; lifetime ≥ longest timelock + `MIN_SIGNING_WINDOW`, ≤ `MAX_PROPOSAL_TTL` | README | S `_checkConfiguration` (out-of-bounds values proposed) |
| A removal that would leave a policy unmet or without a veto role is refused | README | S `_checkConfiguration` |
| A removed key is retired and never added again | README | S `_checkRoles`, retired-revived |
| A new or replacement key must be a valid key of the TI's DID | README, diagram 7 | S `_syncAdminExecutions` |

## Proposals and rule changes (`Ballots`, `StatusProposals`, `RuleChanges`)

| Claim | Source | Check |
|---|---|---|
| `proposeAction` counts as the proposer's signature | README, diagram 5 | S ballot-view |
| A reason is required unless REINSTATE | README "The reason" | S both ways |
| One open proposal per certificate; a stale one is expired when a new one opens | README, diagram 5 | S both ways, `_checkBallots`, events |
| `execute`: caller a signer, TI accredited, quorum re-checked with today's keys and policy, timelock elapsed, within lifetime | README "Flow", diagram 5 | S both ways |
| A quorum regained by a signature restarts the timelock (and re-emits `QuorumReached`); a signature that does not change it leaves the clock | README | S quorum-clock (exact `quorumReachedAt`), events |
| A quorum that comes back without a signature (a key listed again) keeps its original timelock, which a veto still stops; a looser policy restarts the timelock of every decision of its kind approved before | README, spec 10.4 | S model, **K** `known:timelock-not-restarted` |
| The lifetime runs from opening, is fixed at opening, covers the timelock | README | S expiry (exact: expired ⇔ past `expiresAt`) |
| Past its lifetime a proposal can be neither signed nor executed; `expireProposal` is permissionless, only then | README, NatSpec | S both ways |
| Veto: any one key of a veto role, signed or not, during the timelock; the proposer may withdraw while holding a role | README "The veto" | S both ways (`cancelProposal`) |
| The key a rule change removes or replaces cannot veto it | README | S both ways (`cancelAdminProposal`) |
| Rule changes: without a timelock, current or held from an earlier quorum, they apply with the completing signature; otherwise they wait | README, diagram 7 | S (auto-exec, `AdminProposalExecuted`), `invariant_NEW_timelockFixedAtQuorum` |
| A rule change is re-validated when applied, only while the TI is accredited | README | S (one way) |
| `getProposal`: `executableAt` = the later of the quorum plus the timelock held from it and the current timelock's end, `rolesSignedMask` live | README, diagram 5 | S ballot-view |
| Executed / cancelled / expired are final | diagram 6 | S terminal |
| An emergency suspension is not undone by an earlier approval | component 10.6 intent | **K** `known:stale-reinstate` |

## Hashes and audit (component 10.7)

| Claim | Source | Check |
|---|---|---|
| `certificateIdHash`, `statusKey`, `reason` formulas (SHA-256, `abi.encode`, domains) | README, `Hashes.sol` | P `testFuzz_HashFormulas`; S `auditReason` |
| "A DID and an id that concatenate alike" do not collide | README | P `testFuzz_KeysDoNotCollideOnConcatenation` |
| Domains are separate | `Hashes.sol` | P `testFuzz_DomainsAreSeparate` |
| `verifyProposalReason` is true only for the exact pre-image, never for a zero commitment | README, diagram 9 | S `auditReason` (tampered code, note, salt; notes with diacritics, trailing space, > 32 bytes, empty) |
| `computeStatusKey(TI, id)` leads to the proposal's key | README, diagram 9 | S `auditReason` |
| Events in the sequence diagrams (`CertificateRegistered`, `CertificateStandingChanged`, `ProposalCreated/Signed/Expired/Cancelled/Executed`, `QuorumReached`, `AdminProposalExecuted`) | diagrams 3–7 | S events |

## Implied by the design, not stated (candidate findings)

These assert by default. At the audited commit they found the findings named
below; at the final commit all of them hold. Check the spec
(`docs/SPECIFICATION.md`) before treating a break as a finding.

| Property | Check | Audited `214e150` | Final `da6cfc7` |
|---|---|---|---|
| The TAO's key never holds one of a TI's own roles (a cosigner's role through a DID the TAO names is documented, spec "The TAO's key") | `invariant_NEW_taoHoldsNoRoleInATi` | **broken** (then stated for any role): [High] A TAO can name its own DIDs as cosigners and act as a TI's quorum | holds |
| Cosigners alone never meet a threshold, and hold no TI key's role | `invariant_FIX_cosignersNeverDecideAlone` | (added for the fix) | holds |
| A proposal waits the timelock in force when its quorum was reached | `invariant_NEW_timelockFixedAtQuorum` | broken by PoC: [High] Under the pilot rules two roles can strip the veto and the timelock from an approved revocation | holds |
| A signature counts under the role it was given with, or not at all | `invariant_NEW_signaturesKeepTheirRole` | **broken**: [Medium] Signatures count under the signer's current role, not the role they were given with | holds |
| A role able to veto at quorum keeps the veto until the timelock ends (narrowed to the residual the spec documents under "Veto": a removal approved before the quorum may take the role's last key; `VetoResidual.t.sol`) | `invariant_NEW_vetoHeldThroughTimelock` | **broken**: the pilot-rules High above | holds |
| The TAO alone cannot take a role's veto during a timelock | `invariant_NEW_taoDoesNotDisarmAVetoInATimelock` | **broken**: [Medium] The TAO can remove the supervisory authority's veto from a decision that is already pending | holds |
| `suspendNow` only by the issuing TI's own keys (spec §10.6) | `invariant_NEW_suspendNowOnlyByTheIssuingTi` | **broken**: [Medium] Cosigner keys act as the TI's own keys in `suspendNow` and `registerCertificate` | holds |
| Only the issuing TI's own keys register (spec §4) | `invariant_NEW_registerOnlyByTheIssuingTi` | **broken**: same Medium | holds |
| A de-accredited TI's suspended licences can be put to revocation (spec §10.6) | `invariant_NEW_deaccreditedTisLicencesStayRevocable` | **broken**: [Low] A TI that lost its accreditation can never revoke its licences | holds |
| A quorum once reached can still be executed (spec §10.4) | `invariant_NEW_reachedQuorumStaysExecutable` | broken by PoC: [Low] A quorum reached late in a proposal's lifetime can never be executed | holds |
| A signer is never blocked by a proposal that nobody can stop (at the audited commit: that the signer itself cannot stop; narrowed to the residual the spec documents under "Veto") | `invariant_NEW_signersNotBlockedByUnstoppableProposals` | **broken**: [Low] With a narrowed veto, one signer's proposal blocks every other signer from acting on a licence | holds |
| No rule change applied on one role (spec §10.4) | `invariant_NEW_noRuleChangeByOneRole` | broken in 1-role configurations: [Low] The contract accepts policies that let one role decide alone | holds (`MIN_THRESHOLD` = 2) |
| The audit trail (roles as signed) shows each executed quorum (spec §10.2, §10.7) | `invariant_NEW_auditTrailShowsTheQuorum` | holds at random; the signatures Medium is the way to break it | holds |
| A certificate's whole history can be read from events (README) | `_checkEventsAndAudit` (history) | holds | holds |
| No rule change applies for an inactive TI (README) | `_checkModelAgreement` | holds | holds |
| Every proposal names a record of its own TI | `_checkEventsAndAudit` | holds | holds |
| A ballot's subject, reason and proposer never change; signatures are append-only, unique, and match `hasSigned` (spec §10.3, §10.4) | `_checkBallots` (ballot-integrity) | holds | holds |

## Not covered here

- Off-chain behaviour: the verifier's decision tree (diagram 8), the back-office, the wallet.
- Deployment through EBSI's factory and the scripts (`Deploy.s.sol`, `AddTi.s.sol`,
  `RotateSigners.s.sol`); the existing unit and integration tests cover them.
- `test/vectors/hashes.json` known answers: `test/HashVectors.t.sol` (the property tests check the formulas, not the vectors).
- The TAO repointing to a *different* contract (`setGovernance` / `setCertificateRegistry` with a
  new address): impossible at the final commit (linked once); at the audited commit an
  owner power, so not a violation the fuzzer could flag.
- Events on rule-change creation, signer changes and TAO changes are not asserted (their effects are).

## Documented claims added for the fix review

| Claim (quoted) | Source | Invariant |
|---|---|---|
| "Every policy's `threshold` is at least `MIN_THRESHOLD` (2 roles)" | README "No single key decides"; spec 10.4 Self-administration | `invariant_DOC_noSingleKeyDecides` |
| "Rule changes are at least as strict as the decisions they govern" (ADMIN timelock ≥, veto roles ⊇) | README; spec 10.4 | `invariant_DOC_ruleChangesAtLeastAsStrict` |
| "`effectiveStatus` returns … whether the issuing TI is accredited now: by the rule of `isActiveTi`, and before the `accreditedUntil` … Its `valid` holds only for `VALID`, `ACCREDITED` and now within the record's dates" | spec "The issuer must be accredited now" | `invariant_DOC_effectiveStatusFollowsItsRule` |
| "once approved, a proposal stays open at least `MIN_SIGNING_WINDOW` (a day) past its `executableAt` … capped at `MAX_PROPOSAL_TTL` from opening" | README "An approval can always be carried out" | `invariant_DOC_approvalCanBeCarriedOut` |
| "it neither revives an expired proposal" | spec 10.4 Proposal lifetime | `invariant_DOC_expiredStaysExpired` (the handler warps past a lifetime 2 times in 32) |

## README "Invariants" list: additions

| Claim (quoted) | Invariant / test |
|---|---|
| "never more than `MAX_PROPOSAL_TTL` after it opened" | `invariant_DOC_lifetimeNeverPastTheCap` |
| "suspension and revocation require a non-zero `reasonHash`" | `invariant_DOC_reasonsRequired` |
| "The `statusKey` is computed on chain from `issuerDid` and `certificateIdHash`" (checked against the documented SHA-256 formula, not `Hashes`) | `invariant_DOC_statusKeysComputedOnChain` |
| "each module keeps its state in its own ERC-7201 namespace (`plr.storage.<Module>`)" | `invariant_DOC_storageNamespaces` |
| "`Hashes` matches the known answers in `test/vectors/hashes.json`" | `PropertyFuzz.test_HashesMatchTheKnownAnswers` |

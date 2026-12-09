# Stateful fuzzing suite: CertificateGovernance and CertificateRegistry

A Foundry invariant suite for both contracts. Its properties come from the
specification (`docs/SPECIFICATION.md`), `README.md`, the sequence diagrams
(`docs/sequence-diagrams.md`) and the NatSpec, never from the code, so a
failure means the code and the documents disagree.

The suite was built during the CODESPECT audit (audited commit `214e150`) and
kept up to date through the fix review. It builds and passes at the final
commit `da6cfc7`. `CLAIMS.md` maps every documented claim to the check that
covers it.

## Files

| File | Contents |
|---|---|
| `GovernanceHandler.sol` | The actions the fuzzer calls (29, listed below). It decides, from the model, whether each call should succeed, and flags any disagreement. |
| `GovernanceModel.sol` | An independent model of both contracts: roles, signatures, quorums, timelocks, vetoes, lifetimes, accreditation and records. |
| `InvariantBase.sol` | Deploys the world (beacon proxies, stub EBSI registries, keys, TIs) and holds every check (`_check*`). |
| `World.sol` | The key and DID universe shared by the handler and the tests. |
| `InvariantRegistries.sol` | Stub DID Registry and Trusted Issuers Registry that the handler can change during a run. |
| `GovernanceInvariants.t.sol` | The main world, with one invariant per property. |
| `Variants.t.sol`, `ZeroDelayVariant.t.sol` | The same checks in five other configurations. |
| `PropertyFuzz.t.sol` | Stateless property tests: policy semantics, `RoleSet`, hash formulas, trust-chain walk, initializers. |
| `HandlerReach.t.sol` | Two fixed sequences that check the handler can still carry a revocation and a rule change through to execution (see below). |
| `VetoResidual.t.sol` | A fixed sequence for the residual the spec accepts under "Veto": a removal approved before a revocation's quorum takes role A's last key during its timelock, and `invariant_NEW_vetoHeldThroughTimelock` accepts it. |
| `CLAIMS.md` | Every documented claim, its source and the check that covers it. |

## Running

Run these from `contracts/`. The contracts compile with via-IR, so the first
build takes a few minutes.

```bash
# Everything, at the defaults in foundry.toml (32 runs of 150 calls per
# invariant, the campaign used in the review)
forge test --match-path 'test/invariant-codespect/*'

# A longer campaign
FOUNDRY_INVARIANT_RUNS=256 FOUNDRY_INVARIANT_DEPTH=500 \
  forge test --match-path 'test/invariant-codespect/*'

# A quick smoke test, about a minute after compiling
FOUNDRY_INVARIANT_RUNS=4 FOUNDRY_INVARIANT_DEPTH=50 \
  forge test --match-path 'test/invariant-codespect/*'

# Main world only, with per-action statistics (successes / calls)
forge test --match-contract GovernanceInvariantsTest -vv

# One invariant
forge test --match-contract GovernanceInvariantsTest --match-test invariant_NEW_vetoHeldThroughTimelock

# Stateless properties only
forge test --match-path test/invariant-codespect/PropertyFuzz.t.sol

# The handler still reaches executed decisions and rule changes
forge test --match-contract HandlerReachTest

# The veto residual the spec accepts
forge test --match-contract VetoResidualTest

# Another random world (the configuration is printed with -vv)
FOUNDRY_FUZZ_SEED=7 forge test --match-contract RandomConfigInvariantsTest -vv

# Also assert the audit findings reproduced by invariant_KNOWN_findings
FUZZ_KNOWN_ISSUES=true forge test --match-path 'test/invariant-codespect/*'

# One of those findings on its own, with more runs
FUZZ_KNOWN_ISSUES=true FUZZ_KNOWN_ONLY=known:stale-reinstate FOUNDRY_INVARIANT_RUNS=300 \
  forge test --match-contract GovernanceInvariantsTest --match-test invariant_KNOWN_findings
```

The handler catches every revert itself, so `reverts` in Foundry's summary is
always 0. A call the model allows but the contract refuses is flagged as a
liveness violation. A call refused for a reason the model does not decide
(for example, a rule change that no longer fits the TI's rules at execution)
just makes no progress. Run with `-vv` to see how often each action succeeded,
and `HandlerReachTest` to check the actions can still succeed at all.

Foundry keeps a failing sequence in `cache/invariant/failures/` and replays it
on the next run. Delete that folder after a fix, or the old failure is
replayed first.

### Environment variables

| Variable | Effect |
|---|---|
| `FOUNDRY_INVARIANT_RUNS`, `FOUNDRY_INVARIANT_DEPTH` | Runs per invariant and calls per run. |
| `FOUNDRY_FUZZ_SEED` | Fixes the random sequences and the `RandomConfigInvariantsTest` world. |
| `FUZZ_KNOWN_ISSUES=true` | `invariant_KNOWN_findings` asserts. Without it the check is skipped, so the normal run stays green while those findings are open. |
| `FUZZ_KNOWN_ONLY=<category>` | With the above, asserts only one category (see below). |

## What the fuzzer does

Each run deploys both contracts behind beacon proxies with two TIs, then
calls random sequences of these actions:

- **Records:** `registerCertificate`, `suspendNow`, `auditReason`
- **Status proposals:** `proposeAction`, `signProposal`, `execute`, `cancelProposal`, `expireProposal`
- **Rule changes:** `proposeAddSigner`, `proposeRemoveSigner`, `proposeReplaceSigner`, `proposePolicy`, `proposeProposalTtl`, `signAdminProposal`, `executeAdminProposal`, `cancelAdminProposal`, `expireAdminProposal`
- **The TAO:** `taoAddTi` (up to four TIs), `taoSetCosigners`, `taoSetTiAttribute`, `taoRepoint`, `taoForbidden`
- **Attacks:** `attackTaoFunctions` (TAO functions from other accounts), `attackApplyExecuted` (writing standings around governance)
- **Environment:** `toggleAccreditation` (TI, TAO and root in the TIR), `toggleDidKey` (any key under any DID, the TAO's included), `expireDidKey`, `warp`, `upgradeBeacons` (new implementations mid-run)

Every action is checked both ways: a call the model forbids must revert
(`V_UNAUTHORISED`), and a call the model allows must succeed (`V_LIVENESS`).
The invariants then read the flags the handler raised and compare the
contracts' state and events with the model.

## Worlds

| Contract | Configuration |
|---|---|
| `GovernanceInvariantsTest` | As deployed: TI one uses `config/pilot.json`, TI two `config/production.json`; role A and B keys, the supervisory authority as cosigner C. One invariant per property. |
| `MultiKeyInvariantsTest` | Backup keys per role, two supervisors (C and D), 3-of-4 policies; TI one's DID cosigns for TI two; C is required and the only veto on TI two's revocations. |
| `StrictSupervisorInvariantsTest` | The specification's alternative (`config/production.json`): C is required on revocation, and here also on reinstatement and rule changes; every role may veto. |
| `MinimalQuorumInvariantsTest` | The lowest bar `addTi` accepts: two roles everywhere and no timelock, so rule changes apply with their second signature. TI two has one key of its own, so C completes each of its quorums. |
| `ZeroDelayInvariantsTest` | Pilot roles, no status-policy timelock, rule changes wait 24 h, so rule changes can lower the `admin` timelock to 0 while older ones still hold 24 h. |
| `RandomConfigInvariantsTest` | Random keys, roles 1–4, cosigners and policies that `addTi` accepts, chosen by `FOUNDRY_FUZZ_SEED`. |

The five variants run every check in one campaign
(`invariant_allDocumentedProperties`), plus separate campaigns for the
properties that are hardest to reach.

## Invariants

### Core behaviour (main world)

| Invariant | Property |
|---|---|
| `invariant_contractAgreesWithTheModel` | Nothing succeeds that the documents forbid, and everything they allow succeeds: registration, suspension, proposals, signatures, execution, vetoes, expiry, rule changes and TAO powers. |
| `invariant_recordsChangeOnlyAsDocumented` | A standing changes only through registration, `suspendNow` and an executed proposal, to the value each implies. REVOKED is terminal. A record's issuer, validity, hash and `registeredAt` never change, and `changedAt` marks each change. |
| `invariant_accessAndImmutables` | Only governance writes standings and only the TAO acts as the TAO. Nobody renounces ownership, initializes again or sets a TI up twice. The EBSI registries and the TAO's DID never move, upgrades included. |
| `invariant_rolesFollowTheDidRegistry` | `roleOf` follows the DID Registry live. Own keys never fall back to a cosigner role, cosigners sign with any key of their DID, and retired keys never return. |
| `invariant_configurationStaysSatisfiableAndOwned` | `getTi` matches the model. Every policy stays well formed and reachable with a role that can veto, and timelocks and the lifetime stay within bounds. |
| `invariant_ballotLifecycle` | A ballot's subject, reason and proposer never change. Signatures are append-only and unique, terminal states are final, and a proposal expires exactly at the lifetime fixed when it opened. `quorumReachedAt` moves only when a signature gains or regains the quorum, and ids are sequential. |
| `invariant_eventsAndAuditVerification` | Events follow the sequence diagrams, a certificate's history can be read from them, and audit verification (`verifyProposalReason`, `computeStatusKey`) works as the README describes. |

### Properties the design implies (main world)

Before the fixes these found most of the audit's findings, and at the final
commit they all hold.

| Invariant | Property |
|---|---|
| `invariant_NEW_taoHoldsNoRoleInATi` | The TAO's key never holds one of a TI's own roles. Holding a cosigner's role through a DID the TAO names is documented and not flagged. |
| `invariant_FIX_cosignersNeverDecideAlone` | No cosigner holds a role a TI key holds, and keys that are not the TI's never meet a threshold on their own. |
| `invariant_NEW_timelockFixedAtQuorum` | A decision waits at least the timelock in force when its quorum was reached, rule changes included. |
| `invariant_NEW_vetoHeldThroughTimelock` | A role that could veto at the quorum keeps the veto until the decision executes. |
| `invariant_NEW_taoDoesNotDisarmAVetoInATimelock` | The TAO alone cannot take a role's veto from a pending decision. |
| `invariant_NEW_signaturesKeepTheirRole` | A signature counts under the role it was given with, or not at all. |
| `invariant_NEW_auditTrailShowsTheQuorum` | The audit trail (roles as signed) shows each executed quorum. |
| `invariant_NEW_suspendNowOnlyByTheIssuingTi` | Only the issuing TI's own keys can `suspendNow`. |
| `invariant_NEW_registerOnlyByTheIssuingTi` | Only the issuing TI's own keys can register its licences. |
| `invariant_NEW_deaccreditedTisLicencesStayRevocable` | A TI that lost its accreditation can still revoke its suspended licences. |
| `invariant_NEW_reachedQuorumStaysExecutable` | A quorum once reached can still be executed. |
| `invariant_NEW_signersNotBlockedByUnstoppableProposals` | No signer is blocked by a proposal that nobody can stop. Under a narrowed veto, a live key's proposal may hold a licence's slot until a veto holder cancels it, which the spec documents; the check flags only a proposal that no veto holder, withdrawal or orphan rule can close. |
| `invariant_NEW_noRuleChangeByOneRole` | No rule change applies on the signatures of one role. |

### Documented rules added by the fixes (main world)

| Invariant | Property (documentation) |
|---|---|
| `invariant_DOC_noSingleKeyDecides` | Every policy needs at least `MIN_THRESHOLD` (2) roles (README "No single key decides"). |
| `invariant_DOC_ruleChangesAtLeastAsStrict` | The `admin` timelock is at least every status policy's, and its veto roles include their veto and required roles (spec 10.4). |
| `invariant_DOC_effectiveStatusFollowsItsRule` | `effectiveStatus` returns the record, the accreditation by `isActiveTi` and `accreditedUntil`, and `valid` only for VALID, accredited and within the record's dates. |
| `invariant_DOC_approvalCanBeCarriedOut` | An approved proposal stays open at least a day past `executableAt`, capped at `MAX_PROPOSAL_TTL` from opening. |
| `invariant_DOC_expiredStaysExpired` | An expired proposal never comes back, even after a rule change. |
| `invariant_DOC_lifetimeNeverPastTheCap` | No proposal or rule change stays open more than `MAX_PROPOSAL_TTL` after it opened. |
| `invariant_DOC_reasonsRequired` | Suspension and revocation need a non-zero `reasonHash`. |
| `invariant_DOC_statusKeysComputedOnChain` | Each `statusKey` equals the documented SHA-256 formula over `issuerDid` and `certificateIdHash`. |
| `invariant_DOC_storageNamespaces` | Each module keeps its state in its own ERC-7201 namespace (`plr.storage.<Module>`). |

### Audit findings (`invariant_KNOWN_findings`)

These assert only with `FUZZ_KNOWN_ISSUES=true`. All four findings are fixed
at the final commit, where the check holds.

| Category | Finding |
|---|---|
| `known:timelock-not-restarted` | [Medium] A quorum regained without a new signature keeps its old timelock |
| `known:stale-reinstate` | [Medium] An earlier approved reinstatement can undo an emergency suspension |
| `known:setGovernance-no-did-check` | [High] A TAO key dropped from the DID Registry keeps the owner powers (`setGovernance`) |
| `known:transferOwnership-no-did` | Same finding (`transferOwnership`) |

### Variants (every world except the main one)

| Invariant | Covers |
|---|---|
| `invariant_allDocumentedProperties` | Every check above, in one campaign. |
| `invariant_NEW_timelockFixedAtQuorum`, `invariant_NEW_vetoHeldThroughTimelock`, `invariant_NEW_signaturesKeepTheirRole`, `invariant_NEW_taoHoldsNoRoleInATi` | As in the main world, each in its own campaign. |
| `invariant_NEW_specLifecycle` | `suspendNow` only by the TI, a reached quorum stays executable, a de-accredited TI can revoke. |
| `invariant_NEW_authorityAndAudit` | Registration only by the TI, the audit trail, no rule change by one role, no signer blocked, the TAO cannot disarm a veto. |
| `invariant_KNOWN_findings` | As above. |

### Stateless properties (`PropertyFuzz.t.sol`)

| Test | Property |
|---|---|
| `testFuzz_PolicySemantics` | `meets`, `reachable` and `wellFormed` match their documented definitions, and meeting a quorum is monotonic in roles. |
| `testFuzz_RoleSetBits`, `testFuzz_RoleSetAlgebra` | One bit per role (bit 0 for role 1); set operations behave as sets. |
| `testFuzz_HashFormulas` | `certificateIdHash`, `statusKey`, `reason` and `computeTiId` follow the documented formulas. |
| `testFuzz_KeysDoNotCollideOnConcatenation` | A DID and an id that concatenate alike give different keys. |
| `testFuzz_DomainsAreSeparate` | The hash domains differ. |
| `test_HashesMatchTheKnownAnswers` | `Hashes` matches `test/vectors/hashes.json`. |
| `testFuzz_TrustChainWalk` | `isActiveTi` accepts a chain of TAOs up to a RootTAO within 32 steps and rejects revoked, missing, wrongly typed, foreign and cyclic chains. |
| `testFuzz_ImplementationsCannotBeInitialized` | Implementations are locked. |
| `test_AdvertisesItsInitializerToTheFactory` | `getImplementationInitSelector` and ERC-165 for EBSI's Contracts Factory. |

## Reading a failure

Each invariant checks one category of flag the handler raises, and its failure
message is the first violation recorded, for example `signAdminProposal
succeeded where the model forbids it` or `a rule change applied at a regained
quorum before its held timelock`. Rerun the failing invariant alone with `-vvvv`
to get the shrunk call sequence. Before treating a break as a bug, check the
specification: where the documents allow something the model forbids, the
model is wrong. `CLAIMS.md` gives the source of each property.

## Not covered

- Off-chain behaviour: the verifier's decision tree, the back office and the wallet.
- Deployment through EBSI's factory and the scripts in `scripts/`; the unit and integration tests cover them.
- Events on rule-change creation, signer changes and TAO changes are not asserted; their effects are.

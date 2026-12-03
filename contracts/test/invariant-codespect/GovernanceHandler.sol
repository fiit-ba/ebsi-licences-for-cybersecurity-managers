pragma solidity 0.8.26;

import {Vm} from "forge-std/Test.sol";
import {UpgradeableBeacon} from "@openzeppelin/contracts/proxy/beacon/UpgradeableBeacon.sol";
import {CertificateGovernance} from "../../contracts/CertificateGovernance.sol";
import {CertificateRegistry} from "../../contracts/CertificateRegistry.sol";
import {IGovernanceTypes} from "../../contracts/interfaces/IGovernanceTypes.sol";
import {IEbsiIssuersRegistry} from "../../contracts/interfaces/IEbsiRegistries.sol";
import {ICertificateRegistry} from "../../contracts/interfaces/ICertificateRegistry.sol";
import {IStatusProposals} from "../../contracts/interfaces/IStatusProposals.sol";
import {IRuleChanges} from "../../contracts/interfaces/IRuleChanges.sol";
import {ITiConfiguration} from "../../contracts/interfaces/ITiConfiguration.sol";
import {Hashes} from "../../contracts/libraries/Hashes.sol";
import {PolicyRules} from "../../contracts/libraries/PolicyRules.sol";
import {Role, RoleSet} from "../../contracts/libraries/Roles.sol";
import {StubIssuersRegistry} from "../RegistryStubs.sol";
import {ControllableDidRegistry} from "./InvariantRegistries.sol";
import {GovernanceModel} from "./GovernanceModel.sol";
import "./World.sol";

struct Env {
    CertificateGovernance governance;
    CertificateRegistry registry;
    ControllableDidRegistry didr;
    StubIssuersRegistry issuers;
    UpgradeableBeacon governanceBeacon;
    UpgradeableBeacon registryBeacon;
    address tao;
    address[] keys;
    /// Fresh implementations to upgrade the beacons to, deployed by the test.
    address[] governanceImplementations;
    address[] registryImplementations;
}

/**
 * Every external action on CertificateGovernance and CertificateRegistry, as
 * a fuzzed actor, plus the TAO's powers, the environment (DID Registry,
 * Trusted Issuers Registry, time), beacon upgrades and attacker calls.
 *
 * Each action: model expectation → call → compare (success both ways where
 * the model decides it fully; events; effects) → `_snapshot()`.
 *
 * Selection is biased towards meaningful calls (keys of the TI, open ballots,
 * keys that have not signed yet), with a random fallback kept for the
 * negative paths. The fuzzer feeds 0 and edge values often, so every rare or
 * disruptive branch sits on a non-zero remainder.
 */
contract GovernanceHandler is GovernanceModel {
    using PolicyRules for IGovernanceTypes.Policy;

    CosignerSpec[][MAX_TI] internal initialCos;
    address[] internal governanceImpls;
    address[] internal registryImpls;
    uint256 internal upgrades;

    constructor(Env memory env, TiSpec[2] memory specs) {
        governance = env.governance;
        registry = env.registry;
        didr = env.didr;
        issuers = env.issuers;
        governanceBeacon = env.governanceBeacon;
        registryBeacon = env.registryBeacon;
        tao = env.tao;
        keyList = env.keys;
        governanceImpls = env.governanceImplementations;
        registryImpls = env.registryImplementations;

        nTi = 2;
        (tiDidIdx[0], tiDidIdx[1]) = (D_TI0, D_TI1);
        for (uint8 t = 0; t < 2; t++) {
            tiId[t] = keccak256(bytes(tiDid(t)));
            for (uint256 i = 0; i < specs[t].signers.length; i++) {
                mRole[t][specs[t].signers[i]] = specs[t].roles[i];
            }
            for (uint256 i = 0; i < specs[t].cosigners.length; i++) {
                mCos[t].push(specs[t].cosigners[i]);
                initialCos[t].push(specs[t].cosigners[i]);
            }
            for (uint8 k = 0; k < 4; k++) {
                mPolicy[t][k] = specs[t].policies[k];
                mUntil[t] = uint64(block.timestamp) + 3650 days; // fix c7c4224, as InvariantBase sets it
            }
            mTtl[t] = specs[t].ttl;
            mAttr[t][0] = 1;
            for (uint256 i = 0; i < keyList.length; i++) {
                address key = keyList[i];
                bool mine = didr.controls(tiDid(t), key);
                for (uint256 c = 0; c < specs[t].cosigners.length; c++) {
                    if (didr.controls(didName(specs[t].cosigners[c].did), key)) mine = true;
                }
                if (mine) pool[t].push(key);
            }
        }
        for (uint256 i = 0; i < N_IDS; i++) {
            idHash[i] = Hashes.certificateIdHash(string.concat("urn:uuid:fuzz-", vm.toString(i)));
            for (uint8 t = 0; t < 2; t++) {
                certKey[t][i] = Hashes.statusKey(tiDid(t), idHash[i]);
                if (i >= N_PREREGISTERED) continue;
                vm.prank(specs[t].signers[0]);
                registry.registerCertificate(idHash[i], tiDid(t), 1, 0, CREDENTIAL, IGovernanceTypes.Standing.VALID);
                CertGhost storage g = certs[certKey[t][i]];
                g.registered = true;
                g.ti = t;
                g.standing = IGovernanceTypes.Standing.VALID;
                g.validFrom = 1;
                g.registeredAt = _now();
                g.credentialHash = CREDENTIAL;
                evStanding[certKey[t][i]] = uint8(IGovernanceTypes.Standing.VALID);
            }
        }
    }

    modifier step(bytes32 name) {
        stepPolicyChange = false;
        stepTaoCosigners = false;
        expectSet = false;
        stepEpoch++;
        delete expectedEvents;
        delete expectedWhat;
        calls[name]++;
        vm.recordLogs();
        _;
        _applyHistory(vm.getRecordedLogs());
        _snapshot();
    }

    // =======================================================================
    // Registry
    // =======================================================================

    struct RegisterArgs {
        uint8 t;
        address who;
        bytes32 key;
        bytes32 id;
        string issuer;
        uint64 validFrom;
        uint64 validUntil;
        bytes32 credential;
        IGovernanceTypes.Standing standing;
        bool ok;
    }

    function registerCertificate(
        uint256 actorSeed,
        uint256 tiSeed,
        uint256 idSeed,
        uint8 standingSeed,
        uint64 validFrom,
        uint64 validUntil,
        uint8 fieldSeed
    ) external step("registerCertificate") {
        RegisterArgs memory a;
        a.t = uint8(tiSeed % nTi);
        a.who = _proposerFor(a.t, actorSeed);
        uint256 i = idSeed % N_IDS;
        a.key = certKey[a.t][i];
        a.id = fieldSeed % 32 == 29 ? bytes32(0) : idHash[i];
        a.issuer = fieldSeed % 32 == 30 ? "" : tiDid(a.t);
        a.credential = fieldSeed % 32 == 31 ? bytes32(0) : CREDENTIAL;
        uint8 sv = standingSeed % 8;
        a.standing = sv >= 5 ? IGovernanceTypes.Standing(sv - 5) : IGovernanceTypes.Standing.VALID;
        a.validFrom = validFrom % 4_000_000_000;
        if (validUntil % 3 == 0) a.validUntil = 0;
        else if (validUntil % 7 != 0) a.validUntil = a.validFrom + 1 + (validUntil % 1_000_000);
        else a.validUntil = validUntil % 4_000_000_000; // sometimes inverted
        // Fix f839855: a record starts VALID or SUSPENDED only.
        a.ok = (a.standing == IGovernanceTypes.Standing.VALID || a.standing == IGovernanceTypes.Standing.SUSPENDED)
            && a.credential != bytes32(0) && a.id != bytes32(0)
            && bytes(a.issuer).length != 0 && (a.validUntil == 0 || a.validUntil > a.validFrom) && _ownSigner(a.t, a.who)
            && modelAccredited(a.t) && !certs[a.key].registered;

        vm.recordLogs();
        vm.prank(a.who);
        try registry.registerCertificate(a.id, a.issuer, a.validFrom, a.validUntil, a.credential, a.standing) returns (
            bytes32 returned
        ) {
            successes["registerCertificate"]++;
            if (!a.ok) _flag(V_UNAUTHORISED, "registerCertificate succeeded where the model forbids it");
            if (returned != a.key) _flag(V_COUNTER, "registerCertificate returned another key");
            Vm.Log[] memory logs = _takeLogs();
            uint256 at = _requireLog(
                logs, address(registry), ICertificateRegistry.CertificateRegistered.selector, a.key, "CertificateRegistered"
            );
            if (
                at != type(uint256).max
                    && (
                        logs[at].topics[2] != _word(a.who)
                            || keccak256(logs[at].data)
                                != keccak256(abi.encode(a.credential, a.validFrom, a.validUntil, a.standing))
                    )
            ) _flag(V_EVENTS, "CertificateRegistered's signer or fields differ from the call");
            certs[a.key] = CertGhost(true, a.t, a.standing, a.validFrom, a.validUntil, _now(), a.credential, 0);
            if (Role.unwrap(mRole[a.t][a.who]) == 0) {
                _flag(N_REGISTER_NOT_BY_TI, "a licence registered by a key that is not one of the issuing TI's own");
            }
        } catch {
            if (a.ok) _flag(V_LIVENESS, "registerCertificate reverted where the model allows it");
        }
    }

    function suspendNow(uint256 actorSeed, uint256 certSeed) external step("suspendNow") {
        bytes32 key = _anyCert(certSeed);
        CertGhost storage g = certs[key];
        address who = _proposerFor(g.ti, actorSeed);
        bytes32 reason = certSeed % 16 == 15 ? bytes32(0) : keccak256(abi.encode("suspendNow", certSeed));
        // No accreditation check: a revoked TI withdraws its certificates this way.
        bool ok = reason != bytes32(0) && g.registered && _ownSigner(g.ti, who)
            && g.standing == IGovernanceTypes.Standing.VALID;

        vm.recordLogs();
        vm.prank(who);
        try registry.suspendNow(key, reason) {
            successes["suspendNow"]++;
            if (!ok) _flag(V_UNAUTHORISED, "suspendNow succeeded where the model forbids it");
            g.lastSuspendNowAt = _now();
            if (Role.unwrap(mRole[g.ti][who]) == 0) {
                _flag(N_SUSPEND_NOT_BY_TI, "suspendNow by a key that is not one of the issuing TI's own keys");
            }
            _expect(key, IGovernanceTypes.Standing.SUSPENDED);
            _checkStandingLog(_takeLogs(), key, 0, who, "suspendNow");
        } catch {
            if (ok) _flag(V_LIVENESS, "suspendNow reverted where the model allows it");
        }
    }

    // =======================================================================
    // Status proposals
    // =======================================================================

    struct ProposeArgs {
        uint8 t;
        address who;
        bytes32 key;
        IGovernanceTypes.ActionType action;
        bytes32 reason;
        ReasonPreimage preimage;
        uint256 previous;
        bool previousStale;
        bool ok;
    }

    function proposeAction(uint256 actorSeed, uint256 tiSeed, uint256 certSeed, uint8 actionSeed, bytes32 salt)
        external
        step("proposeAction")
    {
        ProposeArgs memory a;
        a.t = uint8(tiSeed % nTi);
        a.who = _proposerFor(a.t, actorSeed);
        a.key = _certFor(a.t, certSeed);
        a.action = IGovernanceTypes.ActionType(actionSeed % 3);
        if (certSeed % 8 != 7) {
            a.preimage = ReasonPreimage(true, uint8(actionSeed >> 2), uint8(actionSeed >> 4), salt);
            a.reason = Hashes.reason(_reasonCode(a.preimage.code), _reasonNote(a.preimage.note), salt);
        }
        CertGhost storage g = certs[a.key];
        a.previous = governance.openProposalFor(a.key);
        a.previousStale = a.previous != 0 && !rawClosed[a.previous]
            && (_now() >= _mEnd(a.previous) || _mLapsed(a.previous) || _mOvertaken(a.previous));
        bool blocked = a.previous != 0 && !rawClosed[a.previous] && !a.previousStale;
        bool cannotStop;
        if (blocked) {
            IGovernanceTypes.ProposalView memory prev = governance.getProposal(a.previous);
            IGovernanceTypes.Policy memory pp =
                governance.getTi(prev.tiId).policies[uint8(IGovernanceTypes.PolicyKind(uint8(prev.actionType)))];
            // Fix 0a90452, narrowed by c4e33c6: any signer closes an orphan unless it is
            // an approval a live quorum still backs.
            bool orphan = Role.unwrap(modelRole(a.t, prev.proposer)) == 0
                && (prev.state != IGovernanceTypes.ProposalState.APPROVED
                    || !pp.meets(_mSigned(a.previous, a.t, prev.signatures)));
            // Under a narrowed veto a live key's proposal may hold the slot until a veto
            // holder cancels it (documented, spec "Veto"): blocked only if no one can.
            cannotStop = prev.proposer != a.who && !_mVeto(a.previous, pp.vetoRoleMask, modelRole(a.t, a.who)) && !orphan
                && !_vetoHolderPresent(a.previous, a.t, pp.vetoRoleMask);
        }
        a.ok = _ownSigner(a.t, a.who)
            && (modelAccredited(a.t) || a.action != IGovernanceTypes.ActionType.REINSTATE) // fix 00bed65
            && (a.reason != bytes32(0) || a.action == IGovernanceTypes.ActionType.REINSTATE) && g.registered
            && g.ti == a.t && _fits(a.action, g.standing) && !blocked;

        bytes32 ti = tiId[a.t];
        vm.recordLogs();
        vm.prank(a.who);
        try governance.proposeAction(ti, a.key, a.action, a.reason) returns (uint256 id) {
            successes["proposeAction"]++;
            if (!a.ok) _flag(V_UNAUTHORISED, "proposeAction succeeded where the model forbids it");
            if (id != ++gProposalCount) _flag(V_COUNTER, "proposeAction returned an unexpected id");
            ballotTi[id] = a.t;
            ballotEpoch[id] = mEpoch[a.t];
            ballotRestorations[id] = mRestorations[a.t];
            openedAt[id] = _now();
            expiresAt[id] = _now() + mTtl[a.t];
            if (a.preimage.set) reasonOf[id] = a.preimage;
            if (a.previousStale) rawClosed[a.previous] = true;
            roleAtSigning[id][a.who] = modelRole(a.t, a.who);
            everSigned[id][a.who] = true;
            if (governance.getProposal(id).quorumReachedAt != 0) _onQuorum(id, a.t, mPolicy[a.t][uint8(a.action)]);
            _checkOpened(id, a.who, _takeLogs(), a.previousStale ? a.previous : 0, a.key);
        } catch {
            if (a.ok) _flag(V_LIVENESS, "proposeAction reverted where the model allows it");
            if (
                blocked && cannotStop && _hasRole(a.t, a.who) && modelAccredited(a.t) && g.registered && g.ti == a.t
                    && g.standing != IGovernanceTypes.Standing.REVOKED
            ) _flag(N_BLOCKED, "a signer is blocked by an open proposal it can neither veto nor withdraw");
            if (
                !modelAccredited(a.t) && a.action == IGovernanceTypes.ActionType.REVOKE && _ownSigner(a.t, a.who)
                    && a.reason != bytes32(0) && g.registered && g.ti == a.t
                    && g.standing == IGovernanceTypes.Standing.SUSPENDED && !blocked
            ) _flag(N_DEACCREDITED_UNREVOCABLE, "a de-accredited TI's suspended licence cannot be put to a revocation");
        }
    }

    /// The proposer's call is its signature; the events say so; a stale
    /// proposal for the same certificate was expired on the way.
    function _checkOpened(uint256 id, address who, Vm.Log[] memory logs, uint256 expired, bytes32 key) internal {
        IGovernanceTypes.ProposalView memory p = governance.getProposal(id);
        if (p.signatures.length != 1 || p.signatures[0] != who || p.proposer != who) {
            _flag(V_BALLOT_VIEW, "the proposer's call is not its signature");
        }
        _requireLog(logs, address(governance), IStatusProposals.ProposalCreated.selector, bytes32(id), "ProposalCreated");
        _requireLog(logs, address(governance), IStatusProposals.ProposalSigned.selector, bytes32(id), "ProposalSigned");
        _checkSignedLog(logs, false, id, who, ballotTi[id], new address[](0));
        if (expired != 0) {
            uint256 at = _requireLog(
                logs, address(governance), IStatusProposals.ProposalExpired.selector, bytes32(expired), "stale expired"
            );
            if (at != type(uint256).max && logs[at].topics[2] != key) _flag(V_EVENTS, "ProposalExpired names another key");
        }
        _checkQuorumLog(logs, id, false, p.quorumReachedAt != 0, p.actionType);
    }

    struct SignArgs {
        uint256 id;
        uint8 t;
        address who;
        IGovernanceTypes.ProposalView p;
        IGovernanceTypes.Policy policy;
        bool reached;
        bool ok;
    }

    function signProposal(uint256 actorSeed, uint256 idSeed) external step("signProposal") {
        if (gProposalCount == 0) return;
        SignArgs memory a;
        a.id = _pickId(idSeed, gProposalCount, false);
        a.t = ballotTi[a.id];
        a.who = _freshSigner(a.t, actorSeed, a.id, false);
        a.p = governance.getProposal(a.id);
        a.policy = governance.getTi(a.p.tiId).policies[uint8(IGovernanceTypes.PolicyKind(uint8(a.p.actionType)))];
        a.ok = _isOpen(a.p.state) && _hasRole(a.t, a.who) && !everSigned[a.id][a.who]
            && !_mSigned(a.id, a.t, a.p.signatures).contains(modelRole(a.t, a.who)); // fix 535a80c
        a.reached = _reaches(a.id, a.t, a.p.signatures, a.who, a.policy, a.p.state);

        vm.recordLogs();
        vm.prank(a.who);
        try governance.signProposal(a.id) {
            successes["signProposal"]++;
            if (!a.ok) _flag(V_UNAUTHORISED, "signProposal succeeded where the model forbids it");
            roleAtSigning[a.id][a.who] = modelRole(a.t, a.who);
            everSigned[a.id][a.who] = true;
            if (a.reached) _onQuorum(a.id, a.t, a.policy);
            uint64 after_ = governance.getProposal(a.id).quorumReachedAt;
            _checkQuorumClock(a.reached, a.p.quorumReachedAt, after_);
            Vm.Log[] memory logs = _takeLogs();
            _requireLog(logs, address(governance), IStatusProposals.ProposalSigned.selector, bytes32(a.id), "ProposalSigned");
            _checkSignedLog(logs, false, a.id, a.who, a.t, a.p.signatures);
            _checkQuorumLog(logs, a.id, false, a.reached, a.p.actionType);
        } catch {
            if (a.ok) _flag(V_LIVENESS, "signProposal reverted where the model allows it");
        }
    }

    /// Whether `who`'s signature reaches the quorum, as the README states it:
    /// the policy is met after it, and it was not met before (or the ballot
    /// had never reached it). Only then does the timelock (re)start.
    function _reaches(
        uint256 bk,
        uint8 t,
        address[] memory signatures,
        address who,
        IGovernanceTypes.Policy memory policy,
        IGovernanceTypes.ProposalState state
    ) internal view returns (bool) {
        RoleSet before = _mSigned(bk, t, signatures);
        bool metAfter = policy.meets(before.with(modelRole(t, who)));
        return metAfter && (state == IGovernanceTypes.ProposalState.PROPOSED || !policy.meets(before));
    }

    /// ProposalSigned / AdminProposalSigned carry the signer's role and the
    /// roles signed after it, as the model has them.
    function _checkSignedLog(
        Vm.Log[] memory logs,
        bool admin,
        uint256 id,
        address who,
        uint8 t,
        address[] memory before
    ) internal {
        bytes32 topic = admin ? IRuleChanges.AdminProposalSigned.selector : IStatusProposals.ProposalSigned.selector;
        bytes32[] memory topics = _topics3(topic, bytes32(id), _word(who));
        Role role = modelRole(t, who);
        RoleSet mask = _mSigned(admin ? id | ADMIN_BIT : id, t, before).with(role);
        if (!_hasExactLog(logs, topics, abi.encode(role, mask))) _flag(V_EVENTS, "a Signed event's role or mask is off");
    }

    function _hasExactLog(Vm.Log[] memory logs, bytes32[] memory topics, bytes memory data)
        internal
        view
        returns (bool)
    {
        bytes32 h = _eventHash(topics, data);
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter == address(governance) && _eventHash(logs[i].topics, logs[i].data) == h) return true;
        }
        return false;
    }

    function _checkQuorumClock(bool reached, uint64 before, uint64 after_) internal {
        if (reached ? after_ != _now() : after_ != before) {
            _flag(V_QUORUM_CLOCK, "quorumReachedAt moved other than when a signature (re)gained the quorum");
        }
    }

    function _checkQuorumLog(Vm.Log[] memory logs, uint256 id, bool admin, bool reached, IGovernanceTypes.ActionType action)
        internal
    {
        bytes32 topic = admin ? IRuleChanges.AdminQuorumReached.selector : IStatusProposals.QuorumReached.selector;
        uint256 at = _findLog(logs, address(governance), topic, bytes32(id));
        if (reached != (at != type(uint256).max)) {
            _flag(V_EVENTS, "QuorumReached emitted other than when the quorum is (re)gained");
            return;
        }
        if (!reached) return;
        uint64 timelock = admin
            ? mPolicyAt(ballotTi[id | ADMIN_BIT], uint8(IGovernanceTypes.PolicyKind.ADMIN)).timelock
            : mPolicyAt(ballotTi[id], uint8(action)).timelock;
        if (abi.decode(logs[at].data, (uint64)) != _now() + timelock) _flag(V_EVENTS, "QuorumReached's executableAt");
    }

    /// The policy as it stood when the call ran (before a rule change it
    /// applied in the same call reached the model).
    function mPolicyAt(uint8 t, uint8 kind) internal view returns (IGovernanceTypes.Policy memory) {
        return mPolicy[t][kind];
    }

    struct ExecuteArgs {
        uint256 id;
        uint8 t;
        address who;
        IGovernanceTypes.ProposalView p;
        IGovernanceTypes.Policy policy;
        bool met;
        bool ok;
        uint64 since;
        uint64 lastSuspend;
    }

    function execute(uint256 actorSeed, uint256 idSeed) external step("execute") {
        if (gProposalCount == 0) return;
        ExecuteArgs memory a;
        a.id = _pickApproved(idSeed, gProposalCount, false);
        a.t = ballotTi[a.id];
        a.who = _roleHolderFor(a.t, actorSeed);
        a.p = governance.getProposal(a.id);
        a.policy = governance.getTi(a.p.tiId).policies[uint8(IGovernanceTypes.PolicyKind(uint8(a.p.actionType)))];
        a.met = a.policy.meets(_mSigned(a.id, a.t, a.p.signatures));
        a.ok = a.p.state == IGovernanceTypes.ProposalState.APPROVED
            && (modelAccredited(a.t) || a.p.actionType != IGovernanceTypes.ActionType.REINSTATE) && _hasRole(a.t, a.who)
            && a.met && _now() >= _mExecAt(a.id, a.t, uint8(a.p.actionType), a.p.quorumReachedAt)
            && certs[a.p.statusKey].standing != IGovernanceTypes.Standing.REVOKED && !_mOvertaken(a.id);
        a.since = quorumSince[a.id];
        a.lastSuspend = certs[a.p.statusKey].lastSuspendNowAt;
        bool isTheOpenOne = governance.openProposalFor(a.p.statusKey) == a.id;

        vm.recordLogs();
        vm.prank(a.who);
        try governance.execute(a.id) {
            successes["execute"]++;
            rawClosed[a.id] = true;
            if (!isTheOpenOne) _flag(V_UNAUTHORISED, "executed a proposal that was not the licence's open one");
            if (!a.ok) _flag(V_UNAUTHORISED, "execute succeeded where the model forbids it");
            if (a.met && _now() < a.since + a.policy.timelock) {
                _flag(K_TIMELOCK, "execute before the live quorum held for the timelock");
            }
            if (!a.policy.meets(_rolesSignedWith(a.id, a.p.signatures))) {
                _flag(N_AUDIT_TRAIL, "an executed proposal's signatures, as given, do not meet its policy");
            }
            if (_now() < a.p.quorumReachedAt + timelockAtQuorum[a.id]) {
                _flag(N_TIMELOCK_SHORTENED, "a proposal executed before the timelock in force at its quorum");
            }
            if (a.p.actionType == IGovernanceTypes.ActionType.REINSTATE && a.lastSuspend > a.p.quorumReachedAt) {
                _flag(K_STALE_REINSTATE, "a reinstatement approved before suspendNow undid it");
            }
            _expect(a.p.statusKey, _standingFor(a.p.actionType));
            Vm.Log[] memory logs = _takeLogs();
            uint256 executed = _requireLog(
                logs, address(governance), IStatusProposals.ProposalExecuted.selector, bytes32(a.id), "ProposalExecuted"
            );
            uint256 changed = _checkStandingLog(logs, a.p.statusKey, a.id, a.who, "execute");
            if (executed != type(uint256).max && changed != type(uint256).max && changed < executed) {
                _flag(V_EVENTS, "the record changed before ProposalExecuted");
            }
            if (governance.openProposalFor(a.p.statusKey) == a.id) _flag(V_BALLOT_VIEW, "an executed proposal still blocks");
        } catch {
            if (a.ok) _flag(V_LIVENESS, "execute reverted where the model allows it");
        }
    }

    function _checkStandingLog(Vm.Log[] memory logs, bytes32 key, uint256 proposalId, address by, string memory what)
        internal
        returns (uint256 at)
    {
        at = _requireLog(logs, address(registry), ICertificateRegistry.CertificateStandingChanged.selector, key, what);
        if (at == type(uint256).max) return at;
        if (logs[at].topics[2] != bytes32(proposalId) || logs[at].topics[3] != bytes32(uint256(uint160(by)))) {
            _flag(V_EVENTS, "CertificateStandingChanged names another proposal or signer");
        }
    }

    function cancelProposal(uint256 actorSeed, uint256 idSeed) external step("cancelProposal") {
        if (gProposalCount == 0) return;
        uint256 id = _bound(idSeed, 1, gProposalCount); // uniform: a veto lands less often than a signature
        uint8 t = ballotTi[id];
        address who = _roleHolderFor(t, actorSeed);
        IGovernanceTypes.ProposalView memory p = governance.getProposal(id);
        IGovernanceTypes.Policy memory policy =
            governance.getTi(p.tiId).policies[uint8(IGovernanceTypes.PolicyKind(uint8(p.actionType)))];
        Role role = modelRole(t, who);
        // Fix 0a90452: any signer closes an orphan (proposer holds no role, no live quorum).
        bool orphan = Role.unwrap(modelRole(t, p.proposer)) == 0 && !policy.meets(_mSigned(id, t, p.signatures));
        bool ok = _isOpen(p.state) && Role.unwrap(role) != 0
            && (who == p.proposer || _mVeto(id, policy.vetoRoleMask, role) || orphan);

        vm.recordLogs();
        vm.prank(who);
        try governance.cancelProposal(id, keccak256("veto")) {
            successes["cancelProposal"]++;
            rawClosed[id] = true;
            if (!ok) _flag(V_UNAUTHORISED, "cancelProposal succeeded where the model forbids it");
            _requireLog(
                _takeLogs(), address(governance), IStatusProposals.ProposalCancelled.selector, bytes32(id), "cancel"
            );
            if (governance.openProposalFor(p.statusKey) == id) _flag(V_BALLOT_VIEW, "a cancelled proposal still blocks");
        } catch {
            if (ok) _flag(V_LIVENESS, "cancelProposal reverted where the model allows it");
        }
    }

    function expireProposal(uint256 actorSeed, uint256 idSeed) external step("expireProposal") {
        if (gProposalCount == 0) return;
        uint256 id = _pickId(idSeed, gProposalCount, false);
        bool overtaken = _mOvertaken(id);
        // Fix 43a87fe: an overtaken proposal reads EXPIRED before anyone expires it.
        if (overtaken && governance.getProposal(id).state != IGovernanceTypes.ProposalState.EXPIRED) {
            _flag(V_BALLOT_VIEW, "an overtaken proposal does not read EXPIRED");
        }
        bool ok = !rawClosed[id] && (_now() >= _mEnd(id) || _mLapsed(id) || overtaken); // permissionless
        vm.prank(keyList[actorSeed % keyList.length]);
        try governance.expireProposal(id) {
            successes["expireProposal"]++;
            rawClosed[id] = true;
            if (!ok) _flag(V_UNAUTHORISED, "expireProposal succeeded within the lifetime or on a closed proposal");
        } catch {
            if (ok) _flag(V_LIVENESS, "expireProposal reverted on a proposal past its lifetime");
        }
    }

    /// Component 10.7: the reason's commitment checks against its pre-image
    /// and nothing else; a proposal without one verifies nothing; the
    /// auditor gets from the TI and the id to the proposal's key.
    function auditReason(uint256 idSeed, uint8 tamper) external step("auditReason") {
        if (gProposalCount == 0) return;
        uint256 id = _bound(idSeed, 1, gProposalCount);
        ReasonPreimage memory r = reasonOf[id];
        string memory code = _reasonCode(r.code);
        string memory note = _reasonNote(r.note);
        bytes32 salt = r.salt;
        uint8 how = tamper % 5; // 0..1 untouched; 2 code, 3 note, 4 salt
        if (how == 2) code = _reasonCode(r.code + 1);
        if (how == 3) note = string.concat(note, " ");
        if (how == 4) salt = bytes32(uint256(salt) ^ 1);
        bool expected = r.set && how < 2;
        if (governance.verifyProposalReason(id, code, note, salt) != expected) {
            _flag(V_AUDIT, "verifyProposalReason disagrees with the commitment");
        }
        if (governance.computeReasonHash(code, note, salt) != sha256(abi.encode("PLR-REASON-V1", code, note, salt))) {
            _flag(V_AUDIT, "computeReasonHash is not SHA-256(abi.encode(\"PLR-REASON-V1\", code, note, salt))");
        }
        IGovernanceTypes.ProposalView memory p = governance.getProposal(id);
        uint8 t = certs[p.statusKey].ti;
        for (uint256 i = 0; i < N_IDS; i++) {
            if (certKey[t][i] != p.statusKey) continue;
            string memory certificateId = string.concat("urn:uuid:fuzz-", vm.toString(i));
            if (registry.computeStatusKey(tiDid(t), certificateId) != p.statusKey) {
                _flag(V_AUDIT, "computeStatusKey does not lead from the TI and id to the proposal's key");
            }
        }
        successes["auditReason"]++;
    }

    // =======================================================================
    // Rule changes
    // =======================================================================

    function proposeAddSigner(uint256 actorSeed, uint256 tiSeed, uint256 subjectSeed, uint8 roleSeed)
        external
        step("proposeAddSigner")
    {
        uint8 t = uint8(tiSeed % nTi);
        address who = _proposerFor(t, actorSeed);
        address subject = _newKeyFor(t, subjectSeed);
        Role role = Role.wrap(roleSeed % 8 == 7 ? 0 : uint8(1 + roleSeed % 4)); // 0 is invalid
        bytes32 ti = tiId[t];
        uint64 ttl = mTtl[t];
        vm.prank(who);
        try governance.proposeAddSigner(ti, subject, role) returns (uint256 id) {
            _adminOpened("proposeAddSigner", id, t, who, ttl);
        } catch {}
    }

    function proposeRemoveSigner(uint256 actorSeed, uint256 tiSeed, uint256 subjectSeed)
        external
        step("proposeRemoveSigner")
    {
        uint8 t = uint8(tiSeed % nTi);
        address who = _proposerFor(t, actorSeed);
        address subject = _signerFor(t, subjectSeed);
        bytes32 ti = tiId[t];
        uint64 ttl = mTtl[t];
        vm.prank(who);
        try governance.proposeRemoveSigner(ti, subject) returns (uint256 id) {
            _adminOpened("proposeRemoveSigner", id, t, who, ttl);
        } catch {}
    }

    function proposeReplaceSigner(uint256 actorSeed, uint256 tiSeed, uint256 subjectSeed, uint256 replacementSeed)
        external
        step("proposeReplaceSigner")
    {
        uint8 t = uint8(tiSeed % nTi);
        address who = _proposerFor(t, actorSeed);
        address subject = _proposerFor(t, subjectSeed);
        address replacement = _newKeyFor(t, replacementSeed);
        bytes32 ti = tiId[t];
        uint64 ttl = mTtl[t];
        vm.prank(who);
        try governance.proposeReplaceSigner(ti, subject, replacement) returns (uint256 id) {
            _adminOpened("proposeReplaceSigner", id, t, who, ttl);
        } catch {}
    }

    function proposePolicy(
        uint256 actorSeed,
        uint256 tiSeed,
        uint8 kindSeed,
        uint8 threshold,
        uint8 requiredSeed,
        uint8 vetoSeed,
        uint8 timelockSeed
    ) external step("proposePolicy") {
        uint8 t = uint8(tiSeed % nTi);
        address who = _proposerFor(t, actorSeed);
        uint64[5] memory timelocks = [uint64(0), 1 hours, 1 days, 3 days, 91 days]; // 91 days is out of bounds
        IGovernanceTypes.Policy memory p = IGovernanceTypes.Policy(
            threshold % 5, RoleSet.wrap(requiredSeed % 16), RoleSet.wrap(vetoSeed % 16), timelocks[timelockSeed % 5]
        );
        // Half the time a policy the contract will accept (random masks mostly are not).
        if (kindSeed & 0x10 == 0) p = _validPolicy(t, kindSeed % 4, threshold, requiredSeed, vetoSeed, timelockSeed);
        bytes32 ti = tiId[t];
        uint64 ttl = mTtl[t];
        vm.prank(who);
        try governance.proposePolicy(
            ti, IGovernanceTypes.PolicyKind(kindSeed % 4), p.threshold, p.requiredRoleMask, p.vetoRoleMask, p.timelock
        ) returns (uint256 id) {
            _adminOpened("proposePolicy", id, t, who, ttl);
        } catch {}
    }

    /// A policy of `kind` the contract accepts for TI `t`: well formed and reachable
    /// with the TI's roles, a threshold of at least `MIN_THRESHOLD` (2) above the
    /// cosigners' roles, a timelock within the lifetime, and ADMIN still covering
    /// every status policy (`PolicyRules.covers`). Zero when no such policy exists.
    function _validPolicy(uint8 t, uint8 kind, uint8 threshold, uint8 requiredSeed, uint8 vetoSeed, uint8 timelockSeed)
        internal
        view
        returns (IGovernanceTypes.Policy memory p)
    {
        RoleSet present = modelRolesPresent(t);
        uint8 n = present.count();
        RoleSet cosigned;
        for (uint256 i = 0; i < mCos[t].length; i++) {
            cosigned = cosigned.with(mCos[t][i].role);
        }
        uint8 floor = cosigned.count() + 1 > 2 ? cosigned.count() + 1 : 2;
        if (n < floor) return p;
        p.threshold = floor + threshold % (n - floor + 1);
        uint8 required = requiredSeed & RoleSet.unwrap(present);
        uint8 veto = vetoSeed & RoleSet.unwrap(present);
        if (veto == 0) veto = RoleSet.unwrap(present);
        uint64[4] memory timelocks = [uint64(0), 1 hours, 1 days, 2 days];
        uint64 timelock = timelocks[timelockSeed % 4];
        if (kind == uint8(IGovernanceTypes.PolicyKind.ADMIN)) {
            // Waits as long as each status policy; vetoed by each role that vetoes or is required there.
            bool anyRequired;
            for (uint8 k = 0; k < 3; k++) {
                IGovernanceTypes.Policy memory other = mPolicy[t][k];
                if (other.timelock > timelock) timelock = other.timelock;
                veto |= RoleSet.unwrap(other.vetoRoleMask) | RoleSet.unwrap(other.requiredRoleMask);
                if (RoleSet.unwrap(other.requiredRoleMask) != 0) anyRequired = true;
            }
            if (anyRequired && timelock == 0) timelock = 1 hours;
        } else {
            // Covered by the TI's ADMIN policy.
            IGovernanceTypes.Policy memory admin = mPolicy[t][uint8(IGovernanceTypes.PolicyKind.ADMIN)];
            if (timelock > admin.timelock) timelock = admin.timelock;
            if (timelock + 1 days > mTtl[t]) timelock = 0; // MIN_SIGNING_WINDOW
            uint8 adminVeto = RoleSet.unwrap(admin.vetoRoleMask);
            veto &= adminVeto;
            if (veto == 0) veto = adminVeto & RoleSet.unwrap(present);
            required = admin.timelock == 0 ? 0 : required & adminVeto;
        }
        while (RoleSet.wrap(required).count() > p.threshold) {
            required &= required - 1;
        }
        p.requiredRoleMask = RoleSet.wrap(required);
        p.vetoRoleMask = RoleSet.wrap(veto);
        p.timelock = timelock;
    }

    function proposeProposalTtl(uint256 actorSeed, uint256 tiSeed, uint8 ttlSeed) external step("proposeProposalTtl") {
        uint8 t = uint8(tiSeed % nTi);
        address who = _proposerFor(t, actorSeed);
        uint64[5] memory ttls = [uint64(1 days), 7 days, 30 days, 30 days, 366 days]; // 366 days is out of bounds
        bytes32 ti = tiId[t];
        uint64 ttl = mTtl[t];
        vm.prank(who);
        try governance.proposeProposalTtl(ti, ttls[ttlSeed % 5]) returns (uint256 id) {
            _adminOpened("proposeProposalTtl", id, t, who, ttl);
        } catch {}
    }

    function _adminOpened(bytes32 name, uint256 id, uint8 t, address who, uint64 ttl) internal {
        successes[name]++;
        if (!_ownSigner(t, who) || !modelAccredited(t)) {
            _flag(V_UNAUTHORISED, "a rule change opened by a non-signer or for an inactive TI");
        }
        if (id != ++gAdminCount) _flag(V_COUNTER, "a rule change got an unexpected id");
        ballotTi[id | ADMIN_BIT] = t;
        ballotEpoch[id | ADMIN_BIT] = mEpoch[t];
        ballotRestorations[id | ADMIN_BIT] = mRestorations[t];
        openedAt[id | ADMIN_BIT] = _now();
        expiresAt[id | ADMIN_BIT] = _now() + ttl;
        IGovernanceTypes.AdminProposalView memory p = governance.getAdminProposal(id);
        roleAtSigning[id | ADMIN_BIT][who] = modelRole(t, who);
        everSigned[id | ADMIN_BIT][who] = true;
        if (p.quorumReachedAt != 0) _onQuorum(id | ADMIN_BIT, t, mPolicy[t][uint8(IGovernanceTypes.PolicyKind.ADMIN)]);
        if (p.signatures.length != 1 || p.signatures[0] != who || p.proposer != who) {
            _flag(V_BALLOT_VIEW, "the proposer's call is not its signature (rule change)");
        }
    }

    function signAdminProposal(uint256 actorSeed, uint256 idSeed) external step("signAdminProposal") {
        if (gAdminCount == 0) return;
        uint256 id = _pickId(idSeed, gAdminCount, true);
        uint8 t = ballotTi[id | ADMIN_BIT];
        address who = _freshSigner(t, actorSeed, id, true);
        IGovernanceTypes.AdminProposalView memory p = governance.getAdminProposal(id);
        IGovernanceTypes.Policy memory policy = governance.getTi(p.tiId).policies[uint8(IGovernanceTypes.PolicyKind.ADMIN)];
        bool allowed = _isOpen(p.state) && _hasRole(t, who) && !everSigned[id | ADMIN_BIT][who]
            && !_mSigned(id | ADMIN_BIT, t, p.signatures).contains(modelRole(t, who)); // fix 535a80c
        bool reached = _reaches(id | ADMIN_BIT, t, p.signatures, who, policy, p.state);

        vm.recordLogs();
        vm.prank(who);
        try governance.signAdminProposal(id) {
            successes["signAdminProposal"]++;
            if (!allowed) _flag(V_UNAUTHORISED, "signAdminProposal succeeded where the model forbids it");
            roleAtSigning[id | ADMIN_BIT][who] = modelRole(t, who);
            everSigned[id | ADMIN_BIT][who] = true;
            if (reached) _onQuorum(id | ADMIN_BIT, t, policy);
            IGovernanceTypes.AdminProposalView memory q = governance.getAdminProposal(id);
            _checkQuorumClock(reached, p.quorumReachedAt, q.quorumReachedAt);
            Vm.Log[] memory logs = _takeLogs();
            _checkSignedLog(logs, true, id, who, t, p.signatures);
            _checkQuorumLog(logs, id, true, reached, IGovernanceTypes.ActionType.SUSPEND);
            // Without a timelock the change applies with the signature that completes the quorum,
            // unless it holds a timelock from an earlier quorum (6ce47ee, README: "A quorum
            // regained later keeps what was stored").
            if (reached && policy.timelock == 0) {
                bool due = _mExecAt(id | ADMIN_BIT, t, 3, q.quorumReachedAt) <= _now();
                if (due && q.state != IGovernanceTypes.ProposalState.EXECUTED) {
                    _flag(V_LIVENESS, "a rule change without a timelock did not apply at quorum");
                }
                if (!due && q.state == IGovernanceTypes.ProposalState.EXECUTED) {
                    _flag(N_TIMELOCK_SHORTENED, "a rule change applied at a regained quorum before its held timelock");
                }
                if (due) {
                    _requireLog(logs, address(governance), IRuleChanges.AdminProposalExecuted.selector, bytes32(id), "auto-exec");
                }
            }
        } catch (bytes memory err) {
            if (allowed && _gateError(err, false)) {
                _flag(V_LIVENESS, "signAdminProposal reverted where the model allows it");
            }
        }
    }

    function executeAdminProposal(uint256 actorSeed, uint256 idSeed) external step("executeAdminProposal") {
        if (gAdminCount == 0) return;
        uint256 id = _pickApproved(idSeed, gAdminCount, true);
        uint256 bk = id | ADMIN_BIT;
        uint8 t = ballotTi[bk];
        address who = _roleHolderFor(t, actorSeed);
        IGovernanceTypes.AdminProposalView memory p = governance.getAdminProposal(id);
        // Half the time, an approved change still in its timelock is waited out: left to
        // `warp`, the churn of vetoes, lapsing keys and lifetimes rarely lets one apply.
        if ((actorSeed >> 8) % 2 == 0 && p.state == IGovernanceTypes.ProposalState.APPROVED) {
            uint64 at = _mExecAt(bk, t, 3, p.quorumReachedAt);
            if (at > _now() && at < expiresAt[bk]) {
                vm.warp(at);
                p = governance.getAdminProposal(id);
            }
        }
        IGovernanceTypes.Policy memory policy = governance.getTi(p.tiId).policies[uint8(IGovernanceTypes.PolicyKind.ADMIN)];
        bool met = policy.meets(_mSigned(bk, t, p.signatures));
        bool allowed = p.state == IGovernanceTypes.ProposalState.APPROVED && modelAccredited(t) && _hasRole(t, who)
            && met && _now() >= _mExecAt(bk, t, 3, p.quorumReachedAt);
        uint64 since = quorumSince[bk];

        vm.prank(who);
        try governance.executeAdminProposal(id) {
            successes["executeAdminProposal"]++;
            if (!allowed) _flag(V_UNAUTHORISED, "executeAdminProposal succeeded where the model forbids it");
            if (met && _now() < since + policy.timelock) {
                _flag(K_TIMELOCK, "executeAdminProposal before the live quorum held for the timelock");
            }
            if (_now() < p.quorumReachedAt + timelockAtQuorum[bk]) {
                _flag(N_TIMELOCK_SHORTENED, "a rule change executed before the timelock in force at its quorum");
            }
        } catch (bytes memory err) {
            // The change itself is checked again at execution and may no longer fit the
            // TI's rules: only a refusal on what the model decides counts.
            if (allowed && _gateError(err, true)) {
                _flag(V_LIVENESS, "executeAdminProposal reverted where the model allows it");
            }
        }
    }

    function cancelAdminProposal(uint256 actorSeed, uint256 idSeed) external step("cancelAdminProposal") {
        if (gAdminCount == 0) return;
        uint256 id = _bound(idSeed, 1, gAdminCount);
        uint8 t = ballotTi[id | ADMIN_BIT];
        address who = _roleHolderFor(t, actorSeed);
        IGovernanceTypes.AdminProposalView memory p = governance.getAdminProposal(id);
        IGovernanceTypes.Policy memory policy = governance.getTi(p.tiId).policies[uint8(IGovernanceTypes.PolicyKind.ADMIN)];
        Role role = modelRole(t, who);
        bool ownRemoval = (
            p.change.action == IGovernanceTypes.AdminAction.REMOVE_SIGNER
                || p.change.action == IGovernanceTypes.AdminAction.REPLACE_SIGNER
        ) && p.change.subject == who;
        bool orphan = Role.unwrap(modelRole(t, p.proposer)) == 0
            && !policy.meets(_mSigned(id | ADMIN_BIT, t, p.signatures)); // fix 0a90452
        bool ok = _isOpen(p.state) && Role.unwrap(role) != 0 && !ownRemoval
            && (who == p.proposer || _mVeto(id | ADMIN_BIT, policy.vetoRoleMask, role) || orphan);

        vm.prank(who);
        try governance.cancelAdminProposal(id) {
            successes["cancelAdminProposal"]++;
            rawClosed[id | ADMIN_BIT] = true;
            if (!ok) _flag(V_UNAUTHORISED, "cancelAdminProposal succeeded where the model forbids it");
        } catch {
            if (ok) _flag(V_LIVENESS, "cancelAdminProposal reverted where the model allows it");
        }
    }

    function expireAdminProposal(uint256 idSeed) external step("expireAdminProposal") {
        if (gAdminCount == 0) return;
        uint256 id = _pickId(idSeed, gAdminCount, true);
        uint256 bk = id | ADMIN_BIT;
        bool ok = !rawClosed[bk] && (_now() >= _mEnd(bk) || _mLapsed(bk));
        try governance.expireAdminProposal(id) {
            successes["expireAdminProposal"]++;
            rawClosed[bk] = true;
            if (!ok) _flag(V_UNAUTHORISED, "expireAdminProposal succeeded within the lifetime or on a closed one");
        } catch {
            if (ok) _flag(V_LIVENESS, "expireAdminProposal reverted past the lifetime");
        }
    }

    // =======================================================================
    // The TAO
    // =======================================================================

    /// Two times in three the TI's original cosigners; otherwise a random
    /// list: the other supervisor, the other TI, the TAO's own DID, the TI
    /// itself (refused), a DID twice (refused), roles 0..5 (0 refused).
    function taoSetCosigners(uint256 tiSeed, uint256 listSeed) external step("taoSetCosigners") {
        uint8 t = uint8(tiSeed % nTi);
        CosignerSpec[] memory list = listSeed % 3 != 2 ? initialCos[t] : _randomCosigners(t, listSeed);
        // Fix 477f95a: only for an accredited TI.
        bool ok = _taoValid() && modelAccredited(t) && _cosignersAcceptable(t, list);
        IGovernanceTypes.Cosigner[] memory arg = new IGovernanceTypes.Cosigner[](list.length);
        for (uint256 i = 0; i < list.length; i++) {
            arg[i] = IGovernanceTypes.Cosigner(didName(list[i].did), list[i].role);
        }
        bytes32 ti = tiId[t];
        vm.prank(tao);
        try governance.setCosigners(ti, arg) {
            successes["taoSetCosigners"]++;
            stepTaoCosigners = true;
            _expectEvent(_eventHash(_topics2(ITiConfiguration.CosignersChanged.selector, ti), abi.encode(arg)), "CosignersChanged");
            if (!ok) _flag(V_UNAUTHORISED, "setCosigners accepted a list or a TAO key the documents refuse");
            if (!_sameCos(mCos[t], list)) mEpoch[t]++; // fix 727d667
            delete mCos[t];
            for (uint256 i = 0; i < list.length; i++) {
                mCos[t].push(list[i]);
            }
            mVersion[t]++;
        } catch {
            if (ok) _flag(V_LIVENESS, "setCosigners refused an acceptable list from a valid TAO key");
        }
    }

    function _sameCos(CosignerSpec[] storage cur, CosignerSpec[] memory next) internal view returns (bool) {
        if (cur.length != next.length) return false;
        for (uint256 i = 0; i < next.length; i++) {
            if (cur[i].did != next[i].did || Role.unwrap(cur[i].role) != Role.unwrap(next[i].role)) return false;
        }
        return true;
    }

    function _randomCosigners(uint8 t, uint256 seed) internal view returns (CosignerSpec[] memory list) {
        list = new CosignerSpec[]((seed >> 2) % 4);
        for (uint256 i = 0; i < list.length; i++) {
            uint256 r = seed >> (8 + 8 * i);
            uint8 pick = uint8(r % 6);
            uint8 did = pick == 0 ? D_SUP : pick == 1 ? D_SUP2 : pick == 2 ? tiDidIdx[(t + 1) % nTi] : pick == 3 ? D_TAO : pick == 4 ? tiDidIdx[t] : D_SUP;
            list[i] = CosignerSpec(did, Role.wrap(uint8((r >> 3) % 6)));
        }
    }

    /// Never the TI's own DID, each DID once, roles 1..8, and every policy
    /// still reachable (with a veto role) with the roles that remain.
    function _cosignersAcceptable(uint8 t, CosignerSpec[] memory list) internal view returns (bool) {
        RoleSet present;
        for (uint256 i = 0; i < keyList.length; i++) {
            if (_ownSigner(t, keyList[i])) present = present.with(mRole[t][keyList[i]]); // fix 80571be
        }
        for (uint256 i = 0; i < list.length; i++) {
            uint8 r = Role.unwrap(list[i].role);
            if (list[i].did == tiDidIdx[t] || r == 0 || r > 8) return false;
            for (uint256 j = 0; j < i; j++) {
                if (list[j].did == list[i].did) return false;
            }
            present = present.with(list[i].role);
        }
        for (uint8 k = 0; k < 4; k++) {
            if (!mPolicy[t][k].reachable(present)) return false;
        }
        // Fix fb2ac25: no cosigner in a TI key's role (stored roles, whatever the
        // DID Registry says), and the cosigners' distinct roles meet no threshold.
        RoleSet signerRoles;
        for (uint256 i = 0; i < keyList.length; i++) {
            signerRoles = signerRoles.with(mRole[t][keyList[i]]);
        }
        RoleSet cosigned;
        for (uint256 i = 0; i < list.length; i++) {
            cosigned = cosigned.with(list[i].role);
        }
        if (signerRoles.intersects(cosigned)) return false;
        // Fix 87c14a6: no stored TI key controls a cosigner's DID.
        for (uint256 i = 0; i < list.length; i++) {
            for (uint256 j = 0; j < keyList.length; j++) {
                if (Role.unwrap(mRole[t][keyList[j]]) != 0 && didr.controls(didName(list[i].did), keyList[j])) return false;
            }
        }
        for (uint8 k = 0; k < 4; k++) {
            if (cosigned.count() >= mPolicy[t][k].threshold) return false;
        }
        return true;
    }

    /// The TAO sets a TI up mid-run (spec 10.2: "The TAO sets up each TI").
    /// Candidates: a fresh DID, or a supervisor's DID becoming a TI while it
    /// may still be another TI's cosigner; sometimes an existing TI's DID or an
    /// unaccredited one, which must be refused. Its two keys come from the
    /// whole key set, so one key can serve two TIs.
    function taoAddTi(uint256 seed) external step("taoAddTi") {
        if (nTi == MAX_TI) return;
        uint8[5] memory candidates = [D_TI2, D_TI3, D_SUP2, D_SUP, D_TI0];
        uint8 didIdx = candidates[seed % 5];
        bool accredit = (seed >> 8) % 5 != 4;
        string memory did = didName(didIdx);
        bool exists;
        for (uint8 t = 0; t < nTi; t++) {
            if (tiDidIdx[t] == didIdx) exists = true;
        }
        if (accredit && !exists) {
            issuers.accredit(did, TI_ATTRIBUTE_0, IEbsiIssuersRegistry.IssuerType.TI, TAO_DID, TAO_ATTRIBUTE);
        }
        address k1 = keyList[(seed >> 16) % keyList.length];
        address k2 = keyList[(seed >> 24) % keyList.length];
        if (k2 == k1) k2 = keyList[((seed >> 24) + 1) % keyList.length];
        if (!exists) {
            didr.set(did, k1, true);
            didr.set(did, k2, true);
        }
        IGovernanceTypes.TiSetup memory s = _newTiSetup(did, k1, k2, didIdx == D_SUP ? D_SUP2 : D_SUP);
        uint8 cosDidIdx = didIdx == D_SUP ? D_SUP2 : D_SUP;
        // Fix 87c14a6: no TI key controls a cosigner's DID.
        bool shares = didr.controls(didName(cosDidIdx), k1) || didr.controls(didName(cosDidIdx), k2);
        // Accredited by this call or an earlier refused one (the registry keeps it).
        bool accredited = governance.isActiveTi(did, TI_ATTRIBUTE_0);
        bool ok = _taoValid() && !exists && accredited && !taoRevoked && !rootRevoked && !shares;

        vm.prank(tao);
        try governance.addTi(s) returns (bytes32 id) {
            successes["taoAddTi"]++;
            if (!ok) _flag(V_UNAUTHORISED, "addTi succeeded for an existing, unaccredited TI or a stale TAO key");
            if (id != keccak256(bytes(did))) _flag(V_COUNTER, "addTi returned another TI id");
            _modelNewTi(id, didIdx, s);
            _expectEvent(
                _eventHash(_topics2(ITiConfiguration.TiConfigured.selector, id), abi.encode(did, TI_ATTRIBUTE_0, s.accreditedUntil)),
                "TiConfigured"
            );
        } catch {
            if (ok) _flag(V_LIVENESS, "addTi refused a fresh, accredited TI from a valid TAO key");
        }
    }

    /// The pilot's rules, keys for A and B, one supervisor as cosigner C.
    function _newTiSetup(string memory did, address k1, address k2, uint8 cosignerDid)
        internal
        view
        returns (IGovernanceTypes.TiSetup memory s)
    {
        s.did = did;
        s.attributeId = TI_ATTRIBUTE_0;
        s.signers = new address[](2);
        (s.signers[0], s.signers[1]) = (k1, k2);
        s.roles = new Role[](2);
        (s.roles[0], s.roles[1]) = (Role.wrap(1), Role.wrap(2));
        s.cosigners = new IGovernanceTypes.Cosigner[](1);
        s.cosigners[0] = IGovernanceTypes.Cosigner(didName(cosignerDid), Role.wrap(3));
        for (uint8 k = 0; k < 4; k++) {
            s.policies[k] = IGovernanceTypes.Policy(2, RoleSet.wrap(0), RoleSet.wrap(7), k == 1 || k == 3 ? 1 days : 0);
        }
        s.proposalTtl = 30 days;
        s.accreditedUntil = uint64(block.timestamp) + 3650 days; // fix c7c4224
    }

    function _modelNewTi(bytes32 id, uint8 didIdx, IGovernanceTypes.TiSetup memory s) internal {
        uint8 t = nTi++;
        tiDidIdx[t] = didIdx;
        tiId[t] = id;
        mRole[t][s.signers[0]] = s.roles[0];
        mRole[t][s.signers[1]] = s.roles[1];
        uint8 cosDid = didIdx == D_SUP ? D_SUP2 : D_SUP;
        mCos[t].push(CosignerSpec(cosDid, Role.wrap(3)));
        initialCos[t].push(CosignerSpec(cosDid, Role.wrap(3)));
        for (uint8 k = 0; k < 4; k++) {
            mPolicy[t][k] = s.policies[k];
        }
        mTtl[t] = s.proposalTtl;
        mUntil[t] = s.accreditedUntil;
        mAttr[t][0] = 1;
        for (uint256 i = 0; i < keyList.length; i++) {
            if (didr.controls(s.did, keyList[i]) || didr.controls(didName(cosDid), keyList[i])) pool[t].push(keyList[i]);
        }
        for (uint256 i = 0; i < N_IDS; i++) {
            certKey[t][i] = Hashes.statusKey(s.did, idHash[i]);
            if (i >= N_PREREGISTERED) continue;
            // As for the setup TIs: a few licences on record, so the new TI has something to decide on.
            vm.prank(s.signers[0]);
            registry.registerCertificate(idHash[i], s.did, 1, 0, CREDENTIAL, IGovernanceTypes.Standing.VALID);
            CertGhost storage g = certs[certKey[t][i]];
            (g.registered, g.ti, g.standing, g.validFrom, g.registeredAt, g.credentialHash) =
                (true, t, IGovernanceTypes.Standing.VALID, 1, _now(), CREDENTIAL);
        }
    }

    /// The TAO follows a TI to another accreditation, only to a live one, with
    /// an end date (fix c7c4224): sometimes now (refused), hours or days ahead
    /// (it lapses during later warps), or years ahead.
    function taoSetTiAttribute(uint256 tiSeed, uint8 attributeSeed) external step("taoSetTiAttribute") {
        uint8 t = uint8(tiSeed % nTi);
        uint8 a = attributeSeed % 2;
        uint64[4] memory ends = [_now(), _now() + 2 hours, _now() + 3 days, _now() + 3650 days];
        uint64 until = ends[(attributeSeed >> 1) % 4];
        bool ok = _taoValid() && modelActive(t, a) && until > _now();
        bool restored = !modelAccredited(t);
        bytes32 ti = tiId[t];
        vm.prank(tao);
        try governance.setTiAttribute(ti, _attributeId(a), until) {
            successes["taoSetTiAttribute"]++;
            _expectEvent(
                _eventHash(_topics2(ITiConfiguration.TiAttributeChanged.selector, ti), abi.encode(_attributeId(a), until)),
                "TiAttributeChanged"
            );
            if (!ok) _flag(V_UNAUTHORISED, "setTiAttribute moved a TI to an attribute that is not live or a past end");
            if (restored) mRestorations[t]++; // fixes 00bed65, c7c4224: restored
            mTiAttr[t] = a;
            mUntil[t] = until;
            mVersion[t]++;
        } catch {
            if (ok) _flag(V_LIVENESS, "setTiAttribute refused a live attribute from a valid TAO key");
        }
    }

    /// Fix 0ace95e: nothing repoints the pair after deployment, and governance
    /// has no owner to transfer. Every attempt must fail, whatever the key.
    function taoRepoint(uint8 which) external step("taoRepoint") {
        bool ok;
        vm.startPrank(tao);
        if (which % 3 == 2) {
            (ok,) = address(governance).call(abi.encodeWithSignature("transferOwnership(address)", tao));
            if (ok) _flag(V_UNAUTHORISED, "governance ownership transferred after fix 0ace95e");
        } else if (which % 3 == 0) {
            (ok,) = address(governance).call(abi.encodeWithSignature("setCertificateRegistry(address)", address(registry)));
            if (ok) _flag(V_UNAUTHORISED, "governance repointed to a registry after fix 0ace95e");
        } else {
            try registry.setGovernance(address(governance)) {
                _flag(V_UNAUTHORISED, "registry relinked after its governance was set");
            } catch {}
        }
        vm.stopPrank();
        successes["taoRepoint"]++;
    }

    /// What nobody may do, the TAO included: set a TI up twice, renounce
    /// ownership, initialize again, point a contract at an address without code.
    function taoForbidden(uint8 which, uint256 tiSeed) external step("taoForbidden") {
        uint8 t = uint8(tiSeed % nTi);
        uint8 w = which % 7;
        bool succeeded;
        vm.startPrank(tao);
        if (w == 0) {
            succeeded = _tryAddTiAgain(t);
        } else if (w == 1) {
            (succeeded,) = address(governance).call(abi.encodeWithSignature("renounceOwnership()"));
        } else if (w == 2) {
            try registry.renounceOwnership() {
                succeeded = true;
            } catch {}
        } else if (w == 3) {
            try governance.initialize(TAO_DID, address(registry)) {
                succeeded = true;
            } catch {}
        } else if (w == 4) {
            try registry.initialize(tao) {
                succeeded = true;
            } catch {}
        } else if (w == 5) {
            try registry.setGovernance(keyList[0]) {
                succeeded = true;
            } catch {}
        } else {
            (succeeded,) = address(governance).call(abi.encodeWithSignature("setCertificateRegistry(address)", keyList[0]));
        }
        vm.stopPrank();
        if (succeeded) _flag(V_OUTSIDER, "a forbidden owner action succeeded");
    }

    function _tryAddTiAgain(uint8 t) internal returns (bool) {
        IGovernanceTypes.TiSetup memory s;
        s.did = tiDid(t);
        s.attributeId = _attributeId(mTiAttr[t]);
        s.signers = new address[](1);
        s.signers[0] = pool[t][0];
        s.roles = new Role[](1);
        s.roles[0] = Role.wrap(1);
        for (uint8 k = 0; k < 4; k++) {
            s.policies[k] = mPolicy[t][k];
        }
        s.proposalTtl = mTtl[t];
        s.accreditedUntil = uint64(block.timestamp) + 1 days;
        try governance.addTi(s) {
            return true;
        } catch {
            return false;
        }
    }

    /// Only the TAO acts as the TAO.
    function attackTaoFunctions(uint256 actorSeed, uint8 which) external step("attackTaoFunctions") {
        address who = keyList[actorSeed % keyList.length];
        // Fix 0ace95e: any key the DID Registry lists for the TAO's DID is the TAO.
        if (didr.controls(TAO_DID, who)) return;
        bytes32 ti = tiId[which % nTi];
        bool succeeded;
        vm.startPrank(who);
        if (which % 4 == 0) {
            try governance.setCosigners(ti, new IGovernanceTypes.Cosigner[](0)) {
                succeeded = true;
            } catch {}
        } else if (which % 4 == 1) {
            try governance.setTiAttribute(ti, TI_ATTRIBUTE_0, uint64(block.timestamp) + 1 days) {
                succeeded = true;
            } catch {}
        } else if (which % 4 == 2) {
            (succeeded,) =
                address(governance).call(abi.encodeWithSignature("setCertificateRegistry(address)", address(registry)));
        } else {
            try registry.setGovernance(address(governance)) {
                succeeded = true;
            } catch {}
        }
        vm.stopPrank();
        if (succeeded) _flag(V_OUTSIDER, "a TAO function succeeded for another account");
    }

    function attackApplyExecuted(uint256 actorSeed, uint256 certSeed, uint8 actionSeed)
        external
        step("attackApplyExecuted")
    {
        bytes32 key = _anyCert(certSeed);
        bytes32 ti = tiId[certs[key].ti];
        vm.prank(keyList[actorSeed % keyList.length]);
        try registry.applyExecuted(ti, key, IGovernanceTypes.ActionType(actionSeed % 3), 0, keccak256("x"), address(this)) {
            _flag(V_OUTSIDER, "applyExecuted succeeded from outside governance");
        } catch {}
    }

    // =======================================================================
    // Environment
    // =======================================================================

    /// The Trusted Issuers Registry: the TI's attribute (revoked a third of
    /// the time, restored always), the TI's other attribute (cycles through
    /// TI by this TAO, TI by another TAO, revoked), the TAO, the root.
    function toggleAccreditation(uint256 seed) external step("toggleAccreditation") {
        uint8 t = uint8((seed >> 3) % nTi);
        uint8 layer = uint8(seed % 8);
        bool breakIt = (seed >> 4) % 3 == 2;
        if (layer < 4) {
            uint8 a = mTiAttr[t];
            if (mAttr[t][a] == 1) {
                if (breakIt) _writeAttribute(t, a, 3);
            } else {
                _writeAttribute(t, a, 1);
            }
        } else if (layer < 6) {
            uint8 o = 1 - mTiAttr[t];
            uint8 s = mAttr[t][o];
            _writeAttribute(t, o, s == 0 ? 1 : s == 1 ? 2 : s == 2 ? 3 : 1);
        } else if (layer == 6) {
            if (!taoRevoked && !breakIt) return;
            taoRevoked = !taoRevoked;
            issuers.accredit(
                TAO_DID,
                TAO_ATTRIBUTE,
                taoRevoked ? IEbsiIssuersRegistry.IssuerType.Revoked : IEbsiIssuersRegistry.IssuerType.TAO,
                ROOT_DID,
                ROOT_ATTRIBUTE
            );
        } else {
            if (!rootRevoked && !breakIt) return;
            rootRevoked = !rootRevoked;
            issuers.accredit(
                ROOT_DID,
                ROOT_ATTRIBUTE,
                rootRevoked ? IEbsiIssuersRegistry.IssuerType.Revoked : IEbsiIssuersRegistry.IssuerType.RootTAO,
                ROOT_DID,
                bytes32(0)
            );
        }
    }

    /// The DID Registry starts or stops showing a key under a DID (a third
    /// of the time drops one, always restores).
    function toggleDidKey(uint256 actorSeed, uint8 didSeed) external step("toggleDidKey") {
        bool taoKey = didSeed % 16 == 15;
        address key = taoKey ? tao : keyList[actorSeed % keyList.length];
        string memory did = taoKey ? TAO_DID : didName(uint8(didSeed % N_DIDS));
        bool on = didr.controls(did, key);
        if (on && (actorSeed / 7) % 3 != 2) return;
        didr.set(did, key, !on);
    }

    /// A key's validity window gets an end, 1 hour to 3 days ahead: it
    /// lapses on its own during later warps, as EBSI keys do. toggleDidKey's
    /// restore is the renewal (EBSI's same-key roll).
    function expireDidKey(uint256 actorSeed, uint8 didSeed, uint32 hoursSeed) external step("expireDidKey") {
        address key = keyList[actorSeed % keyList.length];
        uint8 di = uint8(didSeed % 6); // TIs and supervisors, not the TAO
        string memory did = didName(di == D_TAO ? D_TI3 : di);
        if (!didr.controls(did, key)) {
            didr.set(did, key, true); // renew a lapsed or dropped key
            return;
        }
        didr.setUntil(did, key, _now() + _bound(hoursSeed, 1 hours, 3 days));
        successes["expireDidKey"]++;
    }

    function warp(uint32 secondsSeed) external step("warp") {
        // Mostly minutes to hours; sometimes past a 24h timelock; rarely past every lifetime.
        uint256 r = secondsSeed % 32;
        uint256 delta = r >= 30
            ? 31 days
            : r >= 24 ? _bound(secondsSeed, 1 days, 2 days) : _bound(secondsSeed, 1 minutes, 6 hours);
        vm.warp(vm.getBlockTimestamp() + delta);
    }

    /// The beacons' owner moves both proxies to a fresh build of the same
    /// code: everything the model knows must still read the same, and the
    /// EBSI registries (immutables of the implementation) must not move.
    function upgradeBeacons(uint256 seed) external step("upgradeBeacons") {
        if (seed % 4 != 3) return; // rare
        upgrades++;
        governanceBeacon.upgradeTo(governanceImpls[upgrades % governanceImpls.length]);
        registryBeacon.upgradeTo(registryImpls[upgrades % registryImpls.length]);
        successes["upgradeBeacons"]++;
        if (governance.didRegistry() != address(didr) || governance.issuersRegistry() != address(issuers)) {
            _flag(V_UPGRADE, "an upgrade moved the EBSI registries");
        }
        if (keccak256(bytes(governance.taoDid())) != keccak256(bytes(TAO_DID))) _flag(V_UPGRADE, "taoDid lost");
        if (registry.governance() != address(governance) || governance.certificateRegistry() != address(registry)) {
            _flag(V_UPGRADE, "an upgrade lost the wiring");
        }
    }

    // =======================================================================
    // Selection
    // =======================================================================

    /// Usually a key of TI `t` or of its cosigners; sometimes anyone.
    function _signerFor(uint8 t, uint256 seed) internal view returns (address) {
        if (seed % 5 == 4 || pool[t].length == 0) return keyList[(seed / 5) % keyList.length];
        return pool[t][(seed / 5) % pool[t].length];
    }

    /// Three times in four one of TI `t`'s own keys its DID lists (the only
    /// keys that can register, suspend or propose); otherwise as `_signerFor`.
    function _proposerFor(uint8 t, uint256 seed) internal view returns (address) {
        if (seed % 4 != 3) {
            address[] storage list = pool[t];
            for (uint256 k = 0; k < list.length; k++) {
                address key = list[(seed / 4 + k) % list.length];
                if (_ownSigner(t, key)) return key;
            }
        }
        return _signerFor(t, seed);
    }

    /// Usually one of TI `t`'s certificates; sometimes any.
    function _certFor(uint8 t, uint256 seed) internal view returns (bytes32) {
        if (seed % 5 == 4) return _anyCert(seed / 5);
        return certKey[t][(seed / 5) % N_IDS];
    }

    function _anyCert(uint256 seed) internal view returns (bytes32) {
        return certKey[seed % nTi][(seed / 4) % N_IDS];
    }

    /// Three times in four the newest open ballot; otherwise any.
    function _pickId(uint256 seed, uint256 count, bool admin) internal view returns (uint256) {
        return _pick(seed, count, admin, false);
    }

    /// As `_pickId`, preferring a ballot that has reached its quorum.
    function _pickApproved(uint256 seed, uint256 count, bool admin) internal view returns (uint256) {
        return _pick(seed, count, admin, true);
    }

    function _pick(uint256 seed, uint256 count, bool admin, bool approvedOnly) internal view returns (uint256) {
        if (seed % 4 != 3) {
            for (uint256 id = count; id > 0 && id + 12 > count; id--) {
                IGovernanceTypes.ProposalState st = admin ? governance.getAdminProposal(id).state : governance.getProposal(id).state;
                if (approvedOnly ? st == IGovernanceTypes.ProposalState.APPROVED : _isOpen(st)) return id;
            }
        }
        return _bound(seed / 4, 1, count);
    }

    /// Three times in four a key of TI `t` that holds a role and has not
    /// signed ballot `id`, preferring a role nobody has signed in yet;
    /// otherwise as `_signerFor`.
    function _freshSigner(uint8 t, uint256 seed, uint256 id, bool admin) internal view returns (address) {
        if (seed % 4 != 3) {
            uint256 bk = admin ? id | ADMIN_BIT : id;
            address[] storage list = pool[t];
            RoleSet signedRoles;
            for (uint256 k = 0; k < list.length; k++) {
                Role given = roleAtSigning[bk][list[k]];
                if (everSigned[bk][list[k]] && Role.unwrap(given) != 0) signedRoles = signedRoles.with(given);
            }
            for (uint256 pass = 0; pass < 2; pass++) {
                for (uint256 k = 0; k < list.length; k++) {
                    address key = list[(seed / 4 + k) % list.length];
                    if (!_hasRole(t, key) || everSigned[bk][key]) continue;
                    if (pass == 0 && signedRoles.contains(modelRole(t, key))) continue;
                    return key;
                }
            }
        }
        return _signerFor(t, seed);
    }

    /// Three times in four a key TI `t`'s DID lists that holds none of its roles
    /// (what a new signer must be); otherwise as `_signerFor`.
    function _newKeyFor(uint8 t, uint256 seed) internal view returns (address) {
        if (seed % 4 != 3) {
            for (uint256 k = 0; k < keyList.length; k++) {
                address key = keyList[(seed / 4 + k) % keyList.length];
                if (Role.unwrap(mRole[t][key]) == 0 && didr.controls(tiDid(t), key)) return key;
            }
        }
        return _signerFor(t, seed);
    }

    /// A refusal on the ballot's state, its signer or the timelock (what the model
    /// decides), not on the change still fitting the TI's rules (what it does not).
    function _gateError(bytes memory err, bool executing) internal pure returns (bool) {
        if (err.length < 4) return false;
        bytes4 sel = bytes4(err);
        return sel == IGovernanceTypes.ProposalNotOpen.selector || sel == IGovernanceTypes.UnknownProposal.selector
            || sel == IGovernanceTypes.NotASigner.selector || sel == IGovernanceTypes.AlreadySigned.selector
            || sel == IGovernanceTypes.RoleAlreadySigned.selector
            || (executing
                && (sel == IGovernanceTypes.QuorumNotReached.selector
                    || sel == IGovernanceTypes.TimelockNotElapsed.selector || sel == IGovernanceTypes.TiNotActive.selector));
    }

    /// Three times in four a key that holds a role in TI `t` (own or cosigner),
    /// the keys that can execute or veto; otherwise as `_signerFor`.
    function _roleHolderFor(uint8 t, uint256 seed) internal view returns (address) {
        if (seed % 4 != 3) {
            address[] storage list = pool[t];
            for (uint256 k = 0; k < list.length; k++) {
                address key = list[(seed / 4 + k) % list.length];
                if (_hasRole(t, key)) return key;
            }
        }
        return _signerFor(t, seed);
    }
}

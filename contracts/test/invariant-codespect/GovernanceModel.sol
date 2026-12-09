pragma solidity 0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {UpgradeableBeacon} from "@openzeppelin/contracts/proxy/beacon/UpgradeableBeacon.sol";
import {CertificateGovernance} from "../../contracts/CertificateGovernance.sol";
import {CertificateRegistry} from "../../contracts/CertificateRegistry.sol";
import {IGovernanceTypes} from "../../contracts/interfaces/IGovernanceTypes.sol";
import {IEbsiIssuersRegistry} from "../../contracts/interfaces/IEbsiRegistries.sol";
import {ICertificateRegistry} from "../../contracts/interfaces/ICertificateRegistry.sol";
import {IStatusProposals} from "../../contracts/interfaces/IStatusProposals.sol";
import {IRuleChanges} from "../../contracts/interfaces/IRuleChanges.sol";
import {ITiConfiguration} from "../../contracts/interfaces/ITiConfiguration.sol";
import {PolicyRules} from "../../contracts/libraries/PolicyRules.sol";
import {Role, RoleSet} from "../../contracts/libraries/Roles.sol";
import {StubIssuersRegistry} from "../RegistryStubs.sol";
import {ControllableDidRegistry} from "./InvariantRegistries.sol";
import "./World.sol";

/**
 * The handler's independent model of the two contracts, the ghost state of
 * every record and ballot, and the per-step snapshot that compares them.
 * GovernanceHandler (the actions) inherits it; the invariants read it.
 *
 * What the model holds, and what changes it:
 *   roles, retired keys       admin executions (ADD/REMOVE/REPLACE_SIGNER)
 *   policies, proposal TTL    admin executions (SET_POLICY / SET_PROPOSAL_TTL)
 *   cosigner lists            the TAO (setCosigners)
 *   accreditation attribute   the TAO (setTiAttribute)
 *   config version            each of the above
 *   accreditation state       the environment (Trusted Issuers Registry)
 *   key validity              the environment (DID Registry), read live
 */
abstract contract GovernanceModel is Test {
    using PolicyRules for IGovernanceTypes.Policy;

    // -----------------------------------------------------------------------
    // Violation categories: each invariant asserts one of them is clean
    // -----------------------------------------------------------------------

    bytes32 public constant V_UNEXPECTED_STANDING = "unexpected-standing";
    bytes32 public constant V_REVOKED_CHANGED = "revoked-changed";
    bytes32 public constant V_RECORD_MUTATED = "record-mutated";
    bytes32 public constant V_UNAUTHORISED = "unauthorised-success";
    bytes32 public constant V_LIVENESS = "liveness";
    bytes32 public constant V_TERMINAL = "terminal-changed";
    bytes32 public constant V_EXPIRY = "expiry";
    bytes32 public constant V_QUORUM_CLOCK = "quorum-clock";
    bytes32 public constant V_BALLOT_VIEW = "ballot-view";
    bytes32 public constant V_RETIRED = "retired-revived";
    bytes32 public constant V_OUTSIDER = "outsider";
    bytes32 public constant V_COUNTER = "counter";
    bytes32 public constant V_EVENTS = "events";
    bytes32 public constant V_AUDIT = "audit";
    bytes32 public constant V_CONFIG = "config";
    bytes32 public constant V_UPGRADE = "upgrade";

    /// Audit finding [Medium] "A quorum regained without a new signature keeps its old timelock".
    bytes32 public constant K_TIMELOCK = "known:timelock-not-restarted";
    /// Audit finding [Medium] "An earlier approved reinstatement can undo an emergency suspension".
    bytes32 public constant K_STALE_REINSTATE = "known:stale-reinstate";
    /// Audit finding [High] "A TAO key dropped from the DID Registry keeps the owner powers" (`setGovernance`).
    bytes32 public constant K_SETGOV_NO_DID = "known:setGovernance-no-did-check";
    /// Audit finding [High] "A TAO key dropped from the DID Registry keeps the owner powers" (`transferOwnership`).
    bytes32 public constant K_TRANSFER_NO_DID = "known:transferOwnership-no-did";

    /// NEW: properties the design implies but the documents never state.
    /// The TAO's key holds one of a TI's own roles. Holding a cosigner's role
    /// through a DID the TAO names is documented (spec "The TAO's key": "a
    /// TAO that names a DID it controls holds signer C's vote and veto") and
    /// not flagged; cosigners alone never meet a threshold.
    bytes32 public constant N_TAO_SIGNER = "new:tao-holds-a-role";
    /// A proposal executed before the timelock in force when its quorum was reached.
    bytes32 public constant N_TIMELOCK_SHORTENED = "new:timelock-shortened";
    /// A signature counts under a different role than the one it was given with.
    bytes32 public constant N_SIGNATURE_REINTERPRETED = "new:signature-changes-role";
    /// A role that could veto when the quorum was reached lost it during the timelock.
    bytes32 public constant N_VETO_SHRUNK = "new:veto-removed-in-timelock";

    /// spec 10.6: "on chain it is always the key of the TI that issued the license that signs".
    bytes32 public constant N_SUSPEND_NOT_BY_TI = "new:suspendNow-not-by-the-ti";
    /// spec 10.4: "a quorum once reached can always still be executed".
    bytes32 public constant N_QUORUM_UNEXECUTABLE = "new:quorum-cannot-execute";
    bytes32 public constant D_EXPIRED_REVIVED = "doc:expired-proposal-revived";
    /// spec 10.6: a de-accredited TI's suspended licences get "a revocation case ... decided in the ordinary way".
    bytes32 public constant N_DEACCREDITED_UNREVOCABLE = "new:deaccredited-unrevocable";

    /// spec 4: registerCertificate is "one signature (the TI's role A key)".
    bytes32 public constant N_REGISTER_NOT_BY_TI = "new:register-not-by-the-ti";
    /// spec 10.2/10.7: the history shows each executed decision had its quorum.
    bytes32 public constant N_AUDIT_TRAIL = "new:audit-trail-no-quorum";
    /// spec 10.4: "no single administrator can add a signer or lower the threshold".
    bytes32 public constant N_SINGLE_ADMIN = "new:rule-change-by-one-role";
    /// A signer blocked by an open proposal that nobody can stop: it cannot veto or
    /// withdraw it, it is no closable orphan, and no key of a veto role is left.
    bytes32 public constant N_BLOCKED = "new:blocked-by-unstoppable";
    /// README: "its whole history can be read from events".
    bytes32 public constant V_HISTORY = "history";
    /// A ballot's fields changed, or its signatures were not append-only and unique.
    bytes32 public constant V_BALLOT_INTEGRITY = "ballot-integrity";
    /// The TAO alone (setCosigners) took the veto from a role during a timelock.
    bytes32 public constant N_TAO_DISARMS_VETO = "new:tao-removes-veto-in-timelock";

    mapping(bytes32 => string) public violation;
    mapping(bytes32 => uint256) public violationCount;

    // -----------------------------------------------------------------------
    // World
    // -----------------------------------------------------------------------

    CertificateGovernance public governance;
    CertificateRegistry public registry;
    ControllableDidRegistry public didr;
    StubIssuersRegistry public issuers;
    UpgradeableBeacon public governanceBeacon;
    UpgradeableBeacon public registryBeacon;
    address public tao;

    uint256 public constant N_IDS = 6;
    uint256 public constant N_PREREGISTERED = 4;
    Role internal constant NO_ROLE = Role.wrap(0);

    address[] internal keyList;
    address[][MAX_TI] internal pool; // per TI: its own keys and its cosigners' keys
    bytes32[MAX_TI] public tiId;
    /// How many TIs exist (2 from setup, up to MAX_TI with taoAddTi), and each one's DID.
    uint8 public nTi;
    uint8[MAX_TI] public tiDidIdx;
    bytes32[N_IDS] internal idHash;
    bytes32[N_IDS][MAX_TI] public certKey;
    bytes32 internal constant CREDENTIAL = keccak256("credential");

    // -----------------------------------------------------------------------
    // Model
    // -----------------------------------------------------------------------

    mapping(uint8 => mapping(address => Role)) public mRole;
    mapping(uint8 => mapping(address => bool)) public mRetired;
    CosignerSpec[][MAX_TI] internal mCos;
    mapping(uint8 => mapping(uint8 => IGovernanceTypes.Policy)) internal mPolicy;
    uint64[MAX_TI] public mTtl;
    uint64[MAX_TI] public mVersion;
    uint8[MAX_TI] public mTiAttr; // 0 or 1: TI_ATTRIBUTE_0 / _1

    /// Each TI attribute: 0 never written, 1 TI by this TAO, 2 TI by another
    /// TAO, 3 revoked.
    uint8[2][MAX_TI] public mAttr;
    bool public taoRevoked;
    bool public rootRevoked;

    struct CertGhost {
        bool registered;
        uint8 ti;
        IGovernanceTypes.Standing standing;
        uint64 validFrom;
        uint64 validUntil;
        uint64 registeredAt;
        bytes32 credentialHash;
        uint64 lastSuspendNowAt;
    }

    mapping(bytes32 => CertGhost) public certs;

    struct ReasonPreimage {
        bool set;
        uint8 code;
        uint8 note;
        bytes32 salt;
    }

    uint256 public gProposalCount;
    uint256 public gAdminCount;
    uint256 internal constant ADMIN_BIT = 1 << 255;
    // Ballot ghost, keyed by ballot key (status id, or admin id | ADMIN_BIT)
    mapping(uint256 => uint8) internal ballotTi;
    // Fix 0ab5351: hasSigned is gone; who signed each ballot, kept even if its entry is taken over.
    mapping(uint256 => mapping(address => bool)) internal everSigned;
    mapping(uint256 => address[]) internal prevSigs;
    // Fixes 727d667/7c3fed0: a ballot lapses once the TI's epoch moves past the one it opened in.
    mapping(uint8 => uint64) internal mEpoch;
    mapping(uint256 => uint64) internal ballotEpoch;
    // Fix 00bed65: restorations end only REINSTATE and rule-change ballots.
    mapping(uint8 => uint32) internal mRestorations;
    // Fix c7c4224: the TAO's accreditedUntil per TI (0 = no end).
    mapping(uint8 => uint64) internal mUntil;
    // Fix 8460248: when each ballot opened, for the extended end.
    mapping(uint256 => uint64) internal openedAt;
    // Fix b8c2513: the end stored when the quorum is (re)reached.
    mapping(uint256 => uint64) internal storedEnd;
    // Fix 6ce47ee: the longest timelock and every veto role in force at any of a ballot's quorums.
    mapping(uint256 => uint64) internal heldT;
    mapping(uint256 => RoleSet) internal heldV;
    // Fix a5006b1: when each rule (4 policy kinds, then the lifetime) was last set by a rule change.
    mapping(uint8 => mapping(uint8 => uint64)) internal mSetAt;
    mapping(uint256 => uint32) internal ballotRestorations;
    // Fix 7bb2411: when a rule change last loosened each policy kind.
    mapping(uint8 => mapping(uint8 => uint64)) internal mLoosened;
    mapping(uint256 => uint64) internal expiresAt;
    mapping(uint256 => bool) internal rawClosed;
    mapping(uint256 => IGovernanceTypes.ProposalState) internal terminal;
    mapping(uint256 => uint64) internal quorumSince;
    mapping(uint256 => uint64) internal quorumPrevSince;
    mapping(uint256 => bool) internal quorumEverMet;
    mapping(uint256 => bool) internal adminApplied;
    mapping(uint256 => ReasonPreimage) internal reasonOf;
    mapping(uint256 => uint64) internal timelockAtQuorum;
    mapping(uint256 => RoleSet) internal vetoAtQuorum;
    // Accepted residual (spec "Veto"): when a signer removal left a TI's role without a
    // key, the time that removal reached its quorum, per TI and role.
    mapping(uint8 => mapping(uint8 => uint64)) internal emptiedByRemovalApprovedAt;
    mapping(uint256 => mapping(address => Role)) internal roleAtSigning;
    // What the events alone say
    mapping(bytes32 => uint8) internal evStanding;
    mapping(uint256 => bool) internal evClosed;
    mapping(uint256 => bytes32) internal evKey;
    mapping(uint256 => bytes32) internal fieldsHash;
    mapping(uint256 => uint256) internal sigLen;
    mapping(uint256 => bytes32) internal sigPrefix;
    // Events seen in each step, by content, and the ones a step must have emitted
    uint256 internal stepEpoch;
    mapping(uint256 => mapping(bytes32 => bool)) internal seenEvent;
    bytes32[] internal expectedEvents;
    string[] internal expectedWhat;
    bool internal stepTaoCosigners;

    // Per step
    bool internal stepPolicyChange;
    bool internal expectSet;
    bytes32 internal expectKey;
    IGovernanceTypes.Standing internal expectStanding;

    // Statistics for the run summary
    mapping(bytes32 => uint256) public calls;
    mapping(bytes32 => uint256) public successes;

    // =======================================================================
    // Model queries
    // =======================================================================

    /// `roleOf` as the documents describe it: a TI's own key holds its role
    /// while the DID Registry shows it under the TI's DID, and never falls
    /// back to a cosigner role; any other key holds the role of the first
    /// cosigner DID the DID Registry shows it under.
    function modelRole(uint8 t, address key) public view returns (Role) {
        Role own = mRole[t][key];
        if (Role.unwrap(own) != 0) return didr.controls(tiDid(t), key) ? own : NO_ROLE;
        CosignerSpec[] storage list = mCos[t];
        for (uint256 i = 0; i < list.length; i++) {
            if (didr.controls(didName(list[i].did), key)) return list[i].role;
        }
        return NO_ROLE;
    }

    function tiDid(uint8 t) public view returns (string memory) {
        return didName(tiDidIdx[t]);
    }

    /// Whether the Trusted Issuers Registry shows `t`'s attribute `a` as a TI
    /// accreditation by this TAO, under a live TAO, under a live root.
    function modelActive(uint8 t, uint8 a) public view returns (bool) {
        return mAttr[t][a] == 1 && !taoRevoked && !rootRevoked;
    }

    function idHashOf(uint256 i) external view returns (bytes32) {
        return idHash[i];
    }

    function modelAccredited(uint8 t) public view returns (bool) {
        return modelActive(t, mTiAttr[t]) && (mUntil[t] == 0 || _now() < mUntil[t]);
    }

    /// Roles that hold a stored key or a cosigner (what reachability counts).
    /// The roles the configuration gives (stored TI roles and cosigners), whatever the
    /// DID Registry says: what a rule or cosigner change could take a veto from.
    function modelRolesConfigured(uint8 t) public view returns (RoleSet present) {
        for (uint256 i = 0; i < keyList.length; i++) {
            present = present.with(mRole[t][keyList[i]]);
        }
        CosignerSpec[] storage list = mCos[t];
        for (uint256 i = 0; i < list.length; i++) {
            present = present.with(list[i].role);
        }
    }

    function modelRolesPresent(uint8 t) public view returns (RoleSet present) {
        // Fix 80571be: a TI key's role counts only while the TI's DID lists the key.
        for (uint256 i = 0; i < keyList.length; i++) {
            if (_ownSigner(t, keyList[i])) present = present.with(mRole[t][keyList[i]]);
        }
        CosignerSpec[] storage list = mCos[t];
        for (uint256 i = 0; i < list.length; i++) {
            present = present.with(list[i].role);
        }
    }

    function modelPolicy(uint8 t, uint8 kind) public view returns (IGovernanceTypes.Policy memory) {
        return mPolicy[t][kind];
    }

    function modelCosigners(uint8 t) external view returns (CosignerSpec[] memory) {
        return mCos[t];
    }

    function keys() external view returns (address[] memory) {
        return keyList;
    }

    /// Fix 5c6c25a: one of the TI's own keys, listed under the TI's DID now.
    function _ownSigner(uint8 t, address key) internal view returns (bool) {
        return Role.unwrap(mRole[t][key]) != 0 && didr.controls(tiDid(t), key);
    }

    function _hasRole(uint8 t, address key) internal view returns (bool) {
        return Role.unwrap(modelRole(t, key)) != 0;
    }

    /// Fix b3f2b88: a signature counts only while its key keeps the role it signed in.
    /// Fix 8b2bdb8: a cosigner key keeps it while any cosigner DID of that role lists
    /// it (spec: "a signature counts while the DID of its role still lists its key"),
    /// even when another cosigner DID listed earlier now lists it too.
    function _mSigned(uint256 bk, uint8 t, address[] memory signatures) internal view returns (RoleSet roles) {
        for (uint256 i = 0; i < signatures.length; i++) {
            Role given = roleAtSigning[bk][signatures[i]];
            if (Role.unwrap(given) != 0 && _holdsRole(t, signatures[i], given)) roles = roles.with(given);
        }
    }

    /// Whether `key` holds `role` in TI `t` now: its own role while the TI's DID
    /// lists it, or the role of any cosigner DID that lists it.
    function _holdsRole(uint8 t, address key, Role role) internal view returns (bool) {
        Role own = mRole[t][key];
        if (Role.unwrap(own) != 0) return Role.unwrap(own) == Role.unwrap(role) && didr.controls(tiDid(t), key);
        CosignerSpec[] storage list = mCos[t];
        for (uint256 i = 0; i < list.length; i++) {
            if (Role.unwrap(list[i].role) == Role.unwrap(role) && didr.controls(didName(list[i].did), key)) return true;
        }
        return false;
    }

    function _modelRolesSigned(uint8 t, address[] memory signatures) internal view returns (RoleSet roles) {
        for (uint256 i = 0; i < signatures.length; i++) {
            roles = roles.with(modelRole(t, signatures[i]));
        }
    }

    /// Fix 43a87fe: an action fits a standing it changes.
    function _fits(IGovernanceTypes.ActionType action, IGovernanceTypes.Standing standing) internal pure returns (bool) {
        if (action == IGovernanceTypes.ActionType.SUSPEND) return standing == IGovernanceTypes.Standing.VALID;
        if (action == IGovernanceTypes.ActionType.REINSTATE) return standing == IGovernanceTypes.Standing.SUSPENDED;
        return standing == IGovernanceTypes.Standing.VALID || standing == IGovernanceTypes.Standing.SUSPENDED;
    }

    /// Fix 43a87fe, from the model's standing: an open proposal is overtaken when
    /// its action no longer fits, or it is a REINSTATE opened before the last change.
    function _mOvertaken(uint256 id) internal view returns (bool) {
        if (rawClosed[id]) return false;
        IGovernanceTypes.ProposalView memory p = governance.getProposal(id);
        if (!_fits(p.actionType, certs[p.statusKey].standing)) return true;
        return p.actionType == IGovernanceTypes.ActionType.REINSTATE
            && registry.certificateStatus(p.statusKey).changedAt > p.proposedAt;
    }

    /// Fix 8460248: an approved ballot stays open a day past its executableAt,
    /// up to a year from opening; computed on every read.
    function _mEnd(uint256 bk) internal view returns (uint64) {
        uint8 t = ballotTi[bk];
        bool admin = (bk & ADMIN_BIT) != 0;
        uint256 id = admin ? bk & ~ADMIN_BIT : bk;
        uint64 reachedAt = admin ? governance.getAdminProposal(id).quorumReachedAt : governance.getProposal(id).quorumReachedAt;
        if (reachedAt == 0) return expiresAt[bk];
        uint8 kind = admin ? 3 : uint8(governance.getProposal(id).actionType);
        uint64 stored = storedEnd[bk] == 0 ? expiresAt[bk] : storedEnd[bk];
        // Fix b8c2513: a change of the policy at or after the stored end moves nothing.
        if (mSetAt[t][kind] >= stored) return stored;
        uint64 needed = _mStart(t, kind, reachedAt) + mPolicy[t][kind].timelock + 1 days;
        uint64 cap = openedAt[bk] + 365 days;
        if (needed > cap) needed = cap;
        return needed > stored ? needed : stored;
    }

    /// Fix 6ce47ee: executable after the held timelock from the quorum, and after
    /// the current one from the quorum or a later loosening.
    function _mExecAt(uint256 bk, uint8 t, uint8 kind, uint64 reachedAt) internal view returns (uint64) {
        uint64 held = reachedAt + heldT[bk];
        uint64 current = _mStart(t, kind, reachedAt) + mPolicy[t][kind].timelock;
        return held > current ? held : current;
    }

    function _mVeto(uint256 bk, RoleSet current, Role role) internal view returns (bool) {
        return RoleSet.wrap(RoleSet.unwrap(current) | RoleSet.unwrap(heldV[bk])).contains(role);
    }

    /// Whether some key of TI `t` can veto ballot `bk` now.
    function _vetoHolderPresent(uint256 bk, uint8 t, RoleSet current) internal view returns (bool) {
        for (uint256 i = 0; i < keyList.length; i++) {
            Role role = modelRole(t, keyList[i]);
            if (Role.unwrap(role) != 0 && _mVeto(bk, current, role)) return true;
        }
        return false;
    }

    function _mLapsed(uint256 bk) internal view returns (bool) {
        uint8 t = ballotTi[bk];
        if (ballotEpoch[bk] < mEpoch[t]) return true;
        bool admin = (bk & ADMIN_BIT) != 0;
        bool raisesTrust = admin || governance.getProposal(bk).actionType == IGovernanceTypes.ActionType.REINSTATE;
        if (raisesTrust && ballotRestorations[bk] < mRestorations[t]) return true;
        if (!admin) return false;
        // Fix a5006b1: a policy or lifetime change opened before a later change of the same rule.
        IGovernanceTypes.AdminChange memory c = governance.getAdminProposal(bk & ~ADMIN_BIT).change;
        if (c.action == IGovernanceTypes.AdminAction.SET_POLICY) return mSetAt[t][uint8(c.kind)] > openedAt[bk];
        if (c.action == IGovernanceTypes.AdminAction.SET_PROPOSAL_TTL) return mSetAt[t][4] > openedAt[bk];
        return false;
    }

    /// Fix 7bb2411: the timelock runs from the quorum or a later loosening.
    function _mStart(uint8 t, uint8 kind, uint64 reachedAt) internal view returns (uint64) {
        uint64 l = mLoosened[t][kind];
        return l > reachedAt ? l : reachedAt;
    }

    function _asStrictAs(IGovernanceTypes.Policy memory n, IGovernanceTypes.Policy memory o)
        internal
        pure
        returns (bool)
    {
        return n.threshold >= o.threshold && n.requiredRoleMask.includesAll(o.requiredRoleMask)
            && n.vetoRoleMask.includesAll(o.vetoRoleMask) && n.timelock >= o.timelock;
    }

    function _controlsACosignerDid(uint8 t, address key) internal view returns (bool) {
        for (uint256 i = 0; i < mCos[t].length; i++) {
            if (didr.controls(didName(mCos[t][i].did), key)) return true;
        }
        return false;
    }

    function _taoValid() internal view returns (bool) {
        return didr.controls(TAO_DID, tao);
    }

    // =======================================================================
    // Snapshot, after every action
    // =======================================================================

    function _snapshot() internal {
        _syncAdminExecutions();
        for (uint256 i = 0; i < expectedEvents.length; i++) {
            if (!seenEvent[stepEpoch][expectedEvents[i]]) _flag(V_EVENTS, expectedWhat[i]);
        }
        uint64 now_ = _now();
        for (uint8 t = 0; t < nTi; t++) {
            if (_ownSigner(t, tao)) _flag(N_TAO_SIGNER, "the TAO's key holds one of a TI's own roles");
        }
        for (uint8 t = 0; t < nTi; t++) {
            for (uint256 i = 0; i < N_IDS; i++) {
                _checkRecord(certKey[t][i], now_);
            }
        }
        for (uint256 id = 1; id <= gProposalCount; id++) {
            _trackBallot(id, false, now_);
        }
        for (uint256 id = 1; id <= gAdminCount; id++) {
            _trackBallot(id, true, now_);
        }
    }

    function _checkRecord(bytes32 key, uint64 now_) internal {
        IGovernanceTypes.Certificate memory c = registry.certificateStatus(key);
        CertGhost storage g = certs[key];
        if (evStanding[key] != uint8(c.standing)) _flag(V_HISTORY, "the events do not give a record's standing");
        if (!g.registered) {
            if (c.standing != IGovernanceTypes.Standing.NONE) {
                _flag(V_UNEXPECTED_STANDING, "an unregistered key has a record");
            }
            return;
        }
        if (
            c.credentialHash != g.credentialHash || c.validFrom != g.validFrom || c.validUntil != g.validUntil
                || c.registeredAt != g.registeredAt || keccak256(bytes(c.issuerDid)) != tiId[g.ti]
                || c.changedAt < c.registeredAt || c.changedAt > _now()
        ) _flag(V_RECORD_MUTATED, "a record's immutable fields changed, or changedAt is off");
        if (c.standing != g.standing) {
            if (g.standing == IGovernanceTypes.Standing.REVOKED) _flag(V_REVOKED_CHANGED, "a REVOKED record changed");
            if (!(expectSet && expectKey == key && expectStanding == c.standing)) {
                _flag(V_UNEXPECTED_STANDING, "a standing changed without a call that may change it");
            }
            if (c.changedAt != now_) _flag(V_RECORD_MUTATED, "changedAt does not mark the change");
            g.standing = c.standing;
        }
    }

    /// Terminal states are final; expiry happens exactly at the lifetime fixed
    /// at opening; the views agree with the ballot; and how long each open
    /// ballot's live quorum has held without a break (a policy relaxation
    /// keeps the earlier start: the README accepts that).
    function _trackBallot(uint256 id, bool admin, uint64 now_) internal {
        uint256 bk = admin ? id | ADMIN_BIT : id;
        IGovernanceTypes.ProposalState st = admin ? governance.getAdminProposal(id).state : governance.getProposal(id).state;
        if (evClosed[bk] != rawClosed[bk]) _flag(V_HISTORY, "the events do not say which ballots closed");
        _checkBallotIntegrity(id, bk, admin);
        if (!admin && evKey[id] != governance.getProposal(id).statusKey) {
            _flag(V_HISTORY, "ProposalCreated does not name the proposal's certificate");
        }

        if (terminal[bk] == IGovernanceTypes.ProposalState.EXPIRED && _isOpen(st)) {
            _flag(D_EXPIRED_REVIVED, "a proposal that read EXPIRED is open again (spec 10.4: neither revives an expired proposal)");
        }
        if (terminal[bk] != IGovernanceTypes.ProposalState.NONE && st != terminal[bk]) {
            _flag(V_TERMINAL, "a ballot left its terminal state");
        }
        if (!rawClosed[bk]) {
            bool pastTtl = now_ >= _mEnd(bk) || _mLapsed(bk) || (!admin && _mOvertaken(id)); // fixes 43a87fe, 727d667
            if (pastTtl != (st == IGovernanceTypes.ProposalState.EXPIRED)) {
                _flag(V_EXPIRY, "a ballot's expiry differs from the lifetime it opened with");
            }
        } else if (_isOpen(st)) {
            _flag(V_TERMINAL, "a closed ballot reads as open");
        }
        if (!_isOpen(st)) {
            if (terminal[bk] == IGovernanceTypes.ProposalState.NONE) terminal[bk] = st;
            return;
        }

        (IGovernanceTypes.Policy memory policy, address[] memory sigs, uint64 reachedAt, uint64 execAt, RoleSet mask) =
            _ballotView(id, admin);
        uint8 t = ballotTi[bk];
        RoleSet signed = _mSigned(bk, t, sigs);
        // The contract's own count must leave out every signature whose key's role changed.
        if (RoleSet.unwrap(mask) != RoleSet.unwrap(signed)) {
            _flag(N_SIGNATURE_REINTERPRETED, "a signature counts under another role than it was given with");
        }
        if (st == IGovernanceTypes.ProposalState.APPROVED && execAt >= _mEnd(bk)) {
            _flag(N_QUORUM_UNEXECUTABLE, "an approved ballot becomes executable only after it expires");
        }
        if (st == IGovernanceTypes.ProposalState.APPROVED && reachedAt != 0 && now_ < reachedAt + timelockAtQuorum[bk]) {
            RoleSet capable = RoleSet.wrap(
                ((RoleSet.unwrap(policy.vetoRoleMask) | RoleSet.unwrap(heldV[bk])) & RoleSet.unwrap(modelRolesConfigured(t)))
                    | RoleSet.unwrap(_emptiedByEarlierRemoval(t, reachedAt))
            );
            if (!capable.includesAll(vetoAtQuorum[bk])) {
                if (stepTaoCosigners) _flag(N_TAO_DISARMS_VETO, "the TAO alone took a role's veto during a timelock");
                _flag(N_VETO_SHRUNK, "a role that could veto at quorum lost the veto during the timelock");
            }
        }
        if (RoleSet.unwrap(mask) != RoleSet.unwrap(signed)) _flag(V_BALLOT_VIEW, "rolesSignedMask differs from the model");
        uint8 kind = admin ? 3 : uint8(governance.getProposal(id).actionType);
        if (execAt != (reachedAt == 0 ? 0 : _mExecAt(bk, t, kind, reachedAt))) {
            _flag(V_BALLOT_VIEW, "executableAt is not quorumReachedAt + timelock");
        }

        if (policy.meets(signed)) {
            if (quorumSince[bk] == 0) {
                quorumSince[bk] = stepPolicyChange && quorumEverMet[bk] ? quorumPrevSince[bk] : now_;
                quorumEverMet[bk] = true;
            }
        } else if (quorumSince[bk] != 0) {
            quorumPrevSince[bk] = quorumSince[bk];
            quorumSince[bk] = 0;
        }
    }

    /// Roles of TI `t` that a signer removal approved no later than `reachedAt` left
    /// without a key, and that are still without one. The spec accepts that such a role
    /// loses its veto on a decision whose quorum came while the removal waited (spec
    /// "Veto", contracts README "The veto, and why it is a single signer").
    function _emptiedByEarlierRemoval(uint8 t, uint64 reachedAt) internal view returns (RoleSet roles) {
        RoleSet configured = modelRolesConfigured(t);
        for (uint8 r = 1; r <= 8; r++) {
            uint64 at = emptiedByRemovalApprovedAt[t][r];
            if (at != 0 && at <= reachedAt && !configured.contains(Role.wrap(r))) roles = roles.with(Role.wrap(r));
        }
    }

    function _ballotView(uint256 id, bool admin)
        internal
        view
        returns (
            IGovernanceTypes.Policy memory policy,
            address[] memory signatures,
            uint64 reachedAt,
            uint64 execAt,
            RoleSet mask
        )
    {
        if (admin) {
            IGovernanceTypes.AdminProposalView memory p = governance.getAdminProposal(id);
            return (
                governance.getTi(p.tiId).policies[uint8(IGovernanceTypes.PolicyKind.ADMIN)],
                p.signatures,
                p.quorumReachedAt,
                p.executableAt,
                p.rolesSignedMask
            );
        }
        IGovernanceTypes.ProposalView memory s = governance.getProposal(id);
        return (
            governance.getTi(s.tiId).policies[uint8(IGovernanceTypes.PolicyKind(uint8(s.actionType)))],
            s.signatures,
            s.quorumReachedAt,
            s.executableAt,
            s.rolesSignedMask
        );
    }

    /// Applies the rule changes the contract executed (by executeAdminProposal,
    /// or within the signature that completed a quorum) to the model.
    function _syncAdminExecutions() internal {
        for (uint256 id = 1; id <= gAdminCount; id++) {
            if (adminApplied[id] || governance.getAdminProposal(id).state != IGovernanceTypes.ProposalState.EXECUTED) continue;
            adminApplied[id] = true;
            rawClosed[id | ADMIN_BIT] = true;
            uint8 t = ballotTi[id | ADMIN_BIT];
            mVersion[t]++;
            if (!modelAccredited(t)) _flag(V_UNAUTHORISED, "a rule change applied for an inactive TI");
            IGovernanceTypes.AdminProposalView memory ap = governance.getAdminProposal(id);
            RoleSet signedWith = _rolesSignedWith(id | ADMIN_BIT, ap.signatures);
            if (signedWith.count() < 2) _flag(N_SINGLE_ADMIN, "a rule change applied on the signature of one role");
            if (!mPolicy[t][uint8(IGovernanceTypes.PolicyKind.ADMIN)].meets(signedWith)) {
                _flag(N_AUDIT_TRAIL, "a rule change's signatures, as given, do not meet the admin policy");
            }
            IGovernanceTypes.AdminChange memory c = ap.change;
            _expectChangeEvent(t, c);
            _expectEvent(
                _eventHash(_topics2(IRuleChanges.AdminProposalExecuted.selector, bytes32(id)), abi.encode(uint8(c.action))),
                "AdminProposalExecuted"
            );
            if (c.action == IGovernanceTypes.AdminAction.ADD_SIGNER) {
                if (mRetired[t][c.subject]) _flag(V_RETIRED, "a retired key was added again");
                if (!didr.controls(tiDid(t), c.subject)) _flag(V_UNAUTHORISED, "a key outside the TI's DID was added");
                // Fix d1d180c: apartness from the cosigners is checked at proposal only.
                mRole[t][c.subject] = c.role;
            } else if (c.action == IGovernanceTypes.AdminAction.REMOVE_SIGNER) {
                Role removed = mRole[t][c.subject];
                mRole[t][c.subject] = NO_ROLE;
                mRetired[t][c.subject] = true;
                if (Role.unwrap(removed) != 0 && !modelRolesConfigured(t).contains(removed)) {
                    emptiedByRemovalApprovedAt[t][Role.unwrap(removed)] = ap.quorumReachedAt;
                }
            } else if (c.action == IGovernanceTypes.AdminAction.REPLACE_SIGNER) {
                if (mRetired[t][c.replacement]) _flag(V_RETIRED, "a retired key came back as a replacement");
                // Fix d1d180c: apartness from the cosigners is checked at proposal only.
                if (!didr.controls(tiDid(t), c.replacement)) {
                    _flag(V_UNAUTHORISED, "a replacement outside the TI's DID was accepted");
                }
                mRole[t][c.replacement] = mRole[t][c.subject];
                mRole[t][c.subject] = NO_ROLE;
                mRetired[t][c.subject] = true;
            } else if (c.action == IGovernanceTypes.AdminAction.SET_POLICY) {
                if (!_asStrictAs(c.policy, mPolicy[t][uint8(c.kind)])) mLoosened[t][uint8(c.kind)] = _now();
                mSetAt[t][uint8(c.kind)] = _now();
                mPolicy[t][uint8(c.kind)] = c.policy;
                stepPolicyChange = true;
            } else {
                mSetAt[t][4] = _now();
                mTtl[t] = c.ttl;
            }
        }
    }

    /// Spec 10.3/10.4: a ballot's subject, reason and proposer never change;
    /// signatures are appended, never removed, reordered or repeated, and
    /// hasSigned agrees with them.
    function _checkBallotIntegrity(uint256 id, uint256 bk, bool admin) internal {
        bytes32 fields;
        address[] memory sigs;
        if (admin) {
            IGovernanceTypes.AdminProposalView memory p = governance.getAdminProposal(id);
            fields = keccak256(abi.encode(p.tiId, p.change, p.proposer, p.proposedAt));
            sigs = p.signatures;
        } else {
            IGovernanceTypes.ProposalView memory p = governance.getProposal(id);
            fields = keccak256(abi.encode(p.tiId, p.statusKey, p.actionType, p.reasonHash, p.proposer, p.proposedAt));
            sigs = p.signatures;
        }
        if (fieldsHash[bk] == bytes32(0)) fieldsHash[bk] = fields;
        else if (fieldsHash[bk] != fields) _flag(V_BALLOT_INTEGRITY, "a ballot's subject, reason or proposer changed");

        uint256 before = sigLen[bk];
        if (sigs.length < before) {
            _flag(V_BALLOT_INTEGRITY, "a signature disappeared");
            return;
        }
        // Fix 0ab5351: an entry may be taken over by a new key of the same role, never otherwise changed.
        address[] storage prev = prevSigs[bk];
        for (uint256 i = 0; i < before; i++) {
            if (sigs[i] == prev[i]) continue;
            bool sameRole = Role.unwrap(roleAtSigning[bk][sigs[i]]) == Role.unwrap(roleAtSigning[bk][prev[i]]);
            if (!sameRole) _flag(V_BALLOT_INTEGRITY, "an earlier signature was replaced by another role's");
        }
        for (uint256 i = 0; i < sigs.length; i++) {
            for (uint256 j = 0; j < i; j++) {
                if (sigs[i] == sigs[j]) _flag(V_BALLOT_INTEGRITY, "a key signed twice");
            }
            if (!everSigned[bk][sigs[i]]) _flag(V_BALLOT_INTEGRITY, "a key in the list never signed");
        }
        prevSigs[bk] = sigs;
        sigLen[bk] = sigs.length;
        sigPrefix[bk] = _prefixHash(sigs, sigs.length);
    }

    function _prefixHash(address[] memory sigs, uint256 n) internal pure returns (bytes32 h) {
        for (uint256 i = 0; i < n; i++) {
            h = keccak256(abi.encode(h, sigs[i]));
        }
    }

    /// The roles a ballot's signers signed with (what ProposalSigned recorded).
    function _rolesSignedWith(uint256 bk, address[] memory signatures) internal view returns (RoleSet roles) {
        for (uint256 i = 0; i < signatures.length; i++) {
            roles = roles.with(roleAtSigning[bk][signatures[i]]);
        }
    }

    /// The event a rule change must emit when it applies (diagram 7).
    function _expectChangeEvent(uint8 t, IGovernanceTypes.AdminChange memory c) internal {
        bytes32 ti = tiId[t];
        if (c.action == IGovernanceTypes.AdminAction.ADD_SIGNER) {
            _expectEvent(
                _eventHash(_topics3(ITiConfiguration.SignerAdded.selector, ti, _word(c.subject)), abi.encode(c.role)),
                "SignerAdded"
            );
        } else if (c.action == IGovernanceTypes.AdminAction.REMOVE_SIGNER) {
            _expectEvent(
                _eventHash(
                    _topics3(ITiConfiguration.SignerRemoved.selector, ti, _word(c.subject)), abi.encode(mRole[t][c.subject])
                ),
                "SignerRemoved"
            );
        } else if (c.action == IGovernanceTypes.AdminAction.REPLACE_SIGNER) {
            bytes32[] memory topics = new bytes32[](4);
            (topics[0], topics[1], topics[2], topics[3]) =
                (ITiConfiguration.SignerReplaced.selector, ti, _word(c.subject), _word(c.replacement));
            _expectEvent(_eventHash(topics, abi.encode(mRole[t][c.subject])), "SignerReplaced");
        } else if (c.action == IGovernanceTypes.AdminAction.SET_POLICY) {
            _expectEvent(
                _eventHash(
                    _topics3(ITiConfiguration.PolicyChanged.selector, ti, bytes32(uint256(uint8(c.kind)))),
                    abi.encode(c.policy.threshold, c.policy.requiredRoleMask, c.policy.vetoRoleMask, c.policy.timelock)
                ),
                "PolicyChanged"
            );
        } else {
            _expectEvent(
                _eventHash(_topics2(ITiConfiguration.ProposalTtlChanged.selector, ti), abi.encode(c.ttl)),
                "ProposalTtlChanged"
            );
        }
    }

    function _expectEvent(bytes32 h, string memory what) internal {
        expectedEvents.push(h);
        expectedWhat.push(string.concat(what, " missing or wrong"));
    }

    function _eventHash(bytes32[] memory topics, bytes memory data) internal pure returns (bytes32) {
        return keccak256(abi.encode(topics, data));
    }

    function _topics2(bytes32 a, bytes32 b) internal pure returns (bytes32[] memory t) {
        t = new bytes32[](2);
        (t[0], t[1]) = (a, b);
    }

    function _topics3(bytes32 a, bytes32 b, bytes32 c) internal pure returns (bytes32[] memory t) {
        t = new bytes32[](3);
        (t[0], t[1], t[2]) = (a, b, c);
    }

    function _word(address a) internal pure returns (bytes32) {
        return bytes32(uint256(uint160(a)));
    }

    /// Reads registry and governance events into the event-only history.
    function _applyHistory(Vm.Log[] memory logs) internal {
        for (uint256 i = 0; i < logs.length; i++) {
            Vm.Log memory l = logs[i];
            if (l.emitter == address(governance) || l.emitter == address(registry)) {
                seenEvent[stepEpoch][_eventHash(l.topics, l.data)] = true;
            }
            if (l.topics.length < 2) continue;
            bytes32 t0 = l.topics[0];
            if (l.emitter == address(registry)) {
                if (t0 == ICertificateRegistry.CertificateRegistered.selector) {
                    (,,, uint8 st) = abi.decode(l.data, (bytes32, uint64, uint64, uint8));
                    evStanding[l.topics[1]] = st;
                } else if (t0 == ICertificateRegistry.CertificateStandingChanged.selector) {
                    (uint8 st,) = abi.decode(l.data, (uint8, bytes32));
                    evStanding[l.topics[1]] = st;
                }
            } else if (l.emitter == address(governance)) {
                uint256 id = uint256(l.topics[1]);
                if (t0 == IStatusProposals.ProposalCreated.selector) {
                    evKey[id] = l.topics[2];
                } else if (
                    t0 == IStatusProposals.ProposalExecuted.selector || t0 == IStatusProposals.ProposalCancelled.selector
                        || t0 == IStatusProposals.ProposalExpired.selector
                ) {
                    evClosed[id] = true;
                } else if (
                    t0 == IRuleChanges.AdminProposalExecuted.selector || t0 == IRuleChanges.AdminProposalCancelled.selector
                        || t0 == IRuleChanges.AdminProposalExpired.selector
                ) {
                    evClosed[id | ADMIN_BIT] = true;
                }
            }
        }
    }

    function _takeLogs() internal returns (Vm.Log[] memory logs) {
        logs = vm.getRecordedLogs();
        _applyHistory(logs);
    }

    /// What held when ballot `bk` reached (or regained) its quorum.
    function _onQuorum(uint256 bk, uint8 t, IGovernanceTypes.Policy memory policy) internal {
        timelockAtQuorum[bk] = policy.timelock;
        if (policy.timelock > heldT[bk]) heldT[bk] = policy.timelock;
        heldV[bk] = RoleSet.wrap(RoleSet.unwrap(heldV[bk]) | RoleSet.unwrap(policy.vetoRoleMask));
        {
            uint64 base = storedEnd[bk] == 0 ? expiresAt[bk] : storedEnd[bk];
            uint64 need = _now() + heldT[bk] + 1 days;
            uint64 cap = openedAt[bk] + 365 days;
            if (need > cap) need = cap;
            storedEnd[bk] = need > base ? need : base;
        }
        vetoAtQuorum[bk] = RoleSet.wrap(RoleSet.unwrap(policy.vetoRoleMask) & RoleSet.unwrap(modelRolesConfigured(t)));
    }

    // =======================================================================
    // Events
    // =======================================================================

    /// The index of the first log from `emitter` with `topic0` (and `topic1`
    /// when non-zero), or type(uint256).max.
    function _findLog(Vm.Log[] memory logs, address emitter, bytes32 topic0, bytes32 topic1)
        internal
        pure
        returns (uint256)
    {
        for (uint256 i = 0; i < logs.length; i++) {
            if (logs[i].emitter != emitter || logs[i].topics.length == 0 || logs[i].topics[0] != topic0) continue;
            if (topic1 != bytes32(0) && (logs[i].topics.length < 2 || logs[i].topics[1] != topic1)) continue;
            return i;
        }
        return type(uint256).max;
    }

    function _requireLog(Vm.Log[] memory logs, address emitter, bytes32 topic0, bytes32 topic1, string memory what)
        internal
        returns (uint256 index)
    {
        index = _findLog(logs, emitter, topic0, topic1);
        if (index == type(uint256).max) _flag(V_EVENTS, what);
    }

    // =======================================================================
    // Small helpers
    // =======================================================================

    function _isOpen(IGovernanceTypes.ProposalState s) internal pure returns (bool) {
        return s == IGovernanceTypes.ProposalState.PROPOSED || s == IGovernanceTypes.ProposalState.APPROVED;
    }

    function _standingFor(IGovernanceTypes.ActionType a) internal pure returns (IGovernanceTypes.Standing) {
        if (a == IGovernanceTypes.ActionType.REVOKE) return IGovernanceTypes.Standing.REVOKED;
        if (a == IGovernanceTypes.ActionType.SUSPEND) return IGovernanceTypes.Standing.SUSPENDED;
        return IGovernanceTypes.Standing.VALID;
    }

    function _expect(bytes32 key, IGovernanceTypes.Standing standing) internal {
        expectSet = true;
        expectKey = key;
        expectStanding = standing;
    }

    function _attributeId(uint8 a) internal pure returns (bytes32) {
        return a == 0 ? TI_ATTRIBUTE_0 : TI_ATTRIBUTE_1;
    }

    function _writeAttribute(uint8 t, uint8 a, uint8 state) internal {
        mAttr[t][a] = state;
        if (state == 2) {
            issuers.accredit(
                tiDid(t), _attributeId(a), IEbsiIssuersRegistry.IssuerType.TI, OTHER_TAO_DID, OTHER_TAO_ATTRIBUTE
            );
        } else {
            issuers.accredit(
                tiDid(t),
                _attributeId(a),
                state == 1 ? IEbsiIssuersRegistry.IssuerType.TI : IEbsiIssuersRegistry.IssuerType.Revoked,
                TAO_DID,
                TAO_ATTRIBUTE
            );
        }
    }

    function _reasonCode(uint8 i) internal pure returns (string memory) {
        if (i % 3 == 0) return "conditions_not_met";
        if (i % 3 == 1) return "supervisory_decision";
        return "holder_request";
    }

    /// Notes chosen to catch encoding mistakes: empty, trailing space,
    /// diacritics, longer than one ABI word.
    function _reasonNote(uint8 i) internal pure returns (string memory) {
        if (i % 4 == 0) return "";
        if (i % 4 == 1) return "Suspended pending review ";
        if (i % 4 == 2) return unicode"Pozastavené z rozhodnutia NBÚ";
        return "A note that is longer than a single thirty-two byte ABI word, to span two";
    }

    function _now() internal view returns (uint64) {
        return uint64(vm.getBlockTimestamp());
    }

    function _flag(bytes32 category, string memory why) internal {
        if (violationCount[category]++ == 0) violation[category] = why;
    }
}

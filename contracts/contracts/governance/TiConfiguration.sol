pragma solidity 0.8.26;

import {POLICY_KINDS} from "../interfaces/IGovernanceTypes.sol";
import {ITiConfiguration} from "../interfaces/ITiConfiguration.sol";
import {PolicyRules} from "../libraries/PolicyRules.sol";
import {Role, RoleSet} from "../libraries/Roles.sol";
import {TiAccreditation} from "./TiAccreditation.sol";

/**
 * @title TiConfiguration
 * @notice The rules each TI's proposals are decided by: who signs as which
 *         role (component 10.2), a policy per kind of decision, and how long a
 *         proposal may stay open. The TAO sets them up; after that only the
 *         TI's own quorum changes them (RuleChanges), and the TAO its cosigners.
 */
abstract contract TiConfiguration is ITiConfiguration, TiAccreditation {
    using PolicyRules for Policy;

    // -----------------------------------------------------------------------
    // Limits
    // -----------------------------------------------------------------------

    /// @notice Roles are 1..8, so a set of them fits one byte.
    uint8 internal constant MAX_ROLE = 8;

    /// @notice Every policy needs at least two roles: no single key decides.
    uint8 internal constant MIN_THRESHOLD = 2;

    /// @notice No timelock longer than this: a longer one is a typo that would
    ///         freeze the TI, not a governance choice.
    uint64 internal constant MAX_TIMELOCK = 90 days;

    /// @notice No proposal lives longer than this.
    uint64 internal constant MAX_PROPOSAL_TTL = 365 days;

    /// @notice A proposal lives at least this much longer than the TI's
    ///         longest timelock: time to collect the signatures, and then
    ///         to execute. A shorter lifetime would let nothing pass, not
    ///         even the rule change that lengthens it.
    uint64 internal constant MIN_SIGNING_WINDOW = 1 days;

    // -----------------------------------------------------------------------
    // State
    // -----------------------------------------------------------------------

    struct TiConfig {
        string did;
        bytes32 attributeId;
        address[] signers;
        Cosigner[] cosigners;
        Policy[POLICY_KINDS] policies; // indexed by PolicyKind
        uint64 proposalTtl;
        uint64 version;
        /// Raised by a cosigner change, which ends the TI's open proposals
        /// (`Ballots._lapsed`). Last, to keep the layout.
        uint64 epoch;
        /// Set by the TAO. Fills free bytes: nothing moves.
        uint64 accreditedUntil;
        /// When a rule change last loosened each policy (`_changePolicy`).
        /// Last, to keep the layout.
        uint64[POLICY_KINDS] loosenedAt;
        /// Raised by a restored accreditation, which ends the TI's open
        /// reinstatements and rule changes. Last, to keep the layout.
        uint32 restorations;
        /// When a rule change last set each policy, then the lifetime
        /// (`POLICY_KINDS`). Last, to keep the layout.
        uint64[POLICY_KINDS + 1] setAt;
    }

    /// @custom:storage-location erc7201:plr.storage.TiConfiguration
    struct TiConfigurationStorage {
        mapping(bytes32 => TiConfig) tis;
        /// @dev The role of a TI's own key. Component 10.4: organisational keys
        ///      held in an HSM, never personal identifiers.
        mapping(bytes32 => mapping(address => Role)) signerRole;
        /// @dev A retired key cannot be added again - re-adding it would revive
        ///      its old signatures without anyone re-signing, and the quorum
        ///      would keep its original timelock instead of restarting
        ///      (Ballots._sign).
        mapping(bytes32 => mapping(address => bool)) retired;
    }

    /// @dev `cast index-erc7201 plr.storage.TiConfiguration`
    bytes32 private constant TI_CONFIGURATION_STORAGE =
        0xe304479f84b2390f8423473cb17495badde693c4682e6ae57d40f7b6ec675e00;

    function _configurationStorage() private pure returns (TiConfigurationStorage storage $) {
        assembly ("memory-safe") {
            $.slot := TI_CONFIGURATION_STORAGE
        }
    }

    // -----------------------------------------------------------------------
    // Setting up a TI
    // -----------------------------------------------------------------------

    /// @dev `isActiveTi` proves the accreditation, and each key's check proves
    ///      the DID exists: the registry accredits a DID without looking it up.
    function addTi(TiSetup calldata setup) external onlyTao returns (bytes32 tiId) {
        tiId = _tiId(setup.did);
        TiConfig storage ti = _configurationStorage().tis[tiId];
        if (bytes(ti.did).length != 0) revert TiAlreadyConfigured();
        _requireAccreditation(setup.did, setup.attributeId, setup.accreditedUntil);
        if (setup.signers.length == 0 || setup.signers.length != setup.roles.length) revert InvalidSigner();

        ti.did = setup.did;
        ti.attributeId = setup.attributeId;
        ti.accreditedUntil = setup.accreditedUntil;
        for (uint256 i = 0; i < setup.signers.length; i++) {
            _requireNewSigner(tiId, setup.signers[i], setup.roles[i]);
            _addSigner(tiId, setup.signers[i], setup.roles[i]);
        }
        _storeCosigners(ti, setup.cosigners);
        emit CosignersChanged(tiId, setup.cosigners);

        RoleSet present = _rolesPresent(tiId);
        for (uint8 kind = 0; kind < POLICY_KINDS; kind++) {
            _requirePolicy(setup.policies[kind], present);
            _setPolicy(tiId, PolicyKind(kind), setup.policies[kind]);
        }
        _requireAdminCovers(setup.policies);
        _requireCosignersApart(tiId);
        _setProposalTtl(tiId, setup.proposalTtl);
        emit TiConfigured(tiId, setup.did, setup.attributeId, setup.accreditedUntil);
    }

    /// @dev Also a renewal. A restored TI (TIR or date) decides again what
    ///      would raise trust or change its rules.
    function setTiAttribute(bytes32 tiId, bytes32 attributeId, uint64 accreditedUntil) external onlyTao {
        TiConfig storage ti = _ti(tiId);
        _requireAccreditation(ti.did, attributeId, accreditedUntil);
        bool restored = !_accredited(ti);
        ti.attributeId = attributeId;
        ti.accreditedUntil = accreditedUntil;
        ti.version++;
        if (restored) ti.restorations++;
        emit TiAttributeChanged(tiId, attributeId, accreditedUntil);
    }

    /// @dev The date is the TAO's word; one that has come, 0 included, is refused.
    function _requireAccreditation(string memory did, bytes32 attributeId, uint64 accreditedUntil) private view {
        if (accreditedUntil <= block.timestamp) revert InvalidAccreditedUntil();
        if (!isActiveTi(did, attributeId)) revert TiNotActive();
    }

    /// @dev `isActiveTi` and before `accreditedUntil`; 0 (set up before it existed): no end.
    function _accredited(TiConfig storage ti) private view returns (bool) {
        uint64 until = ti.accreditedUntil;
        return (until == 0 || block.timestamp < until) && isActiveTi(ti.did, ti.attributeId);
    }

    function setCosigners(bytes32 tiId, Cosigner[] calldata cosigners) external onlyTao {
        TiConfig storage ti = _ti(tiId);
        // It ends the open proposals: never those of a TI, or under a TAO, winding down.
        _requireActive(tiId);
        bool changed = !_sameCosigners(ti.cosigners, cosigners);
        delete ti.cosigners;
        _storeCosigners(ti, cosigners);
        _requireCosignersApart(tiId);
        _requireReachable(tiId, _rolesPresent(tiId));
        ti.version++;
        if (changed) ti.epoch++;
        emit CosignersChanged(tiId, cosigners);
    }

    /// @dev The same DIDs in the same roles and order: `roleOf` takes the
    ///      first DID that lists a key, so the order counts too.
    function _sameCosigners(Cosigner[] storage current, Cosigner[] calldata next) private view returns (bool) {
        if (current.length != next.length) return false;
        for (uint256 i = 0; i < next.length; i++) {
            if (Role.unwrap(current[i].role) != Role.unwrap(next[i].role)) return false;
            if (keccak256(bytes(current[i].did)) != keccak256(bytes(next[i].did))) return false;
        }
        return true;
    }

    /// @dev One role per DID, and no DID holding a TI key: `roleOf` gives a
    ///      key one role, so a role nobody can sign with would count as present.
    function _storeCosigners(TiConfig storage ti, Cosigner[] calldata cosigners) private {
        for (uint256 i = 0; i < cosigners.length; i++) {
            bytes32 did = keccak256(bytes(cosigners[i].did));
            if (bytes(cosigners[i].did).length == 0 || did == keccak256(bytes(ti.did))) revert InvalidCosigner();
            for (uint256 j = 0; j < i; j++) {
                if (keccak256(bytes(cosigners[j].did)) == did) revert InvalidCosigner();
            }
            if (Role.unwrap(cosigners[i].role) == 0 || Role.unwrap(cosigners[i].role) > MAX_ROLE) revert InvalidRole();
            for (uint256 j = 0; j < ti.signers.length; j++) {
                if (_controls(cosigners[i].did, ti.signers[j])) revert CosignerSharesSignerKey();
            }
            ti.cosigners.push(cosigners[i]);
        }
    }

    // -----------------------------------------------------------------------
    // Views
    // -----------------------------------------------------------------------

    function computeTiId(string calldata did) external pure returns (bytes32) {
        return _tiId(did);
    }

    /// @dev Live: a key the DID Registry no longer shows holds no role, so a
    ///      signature counts only while its key is valid.
    function roleOf(bytes32 tiId, address account) public view returns (Role role) {
        TiConfigurationStorage storage $ = _configurationStorage();
        TiConfig storage ti = $.tis[tiId];
        role = $.signerRole[tiId][account];
        if (Role.unwrap(role) != 0) return _controls(ti.did, account) ? role : Role.wrap(0);
        for (uint256 i = 0; i < ti.cosigners.length; i++) {
            if (_controls(ti.cosigners[i].did, account)) return ti.cosigners[i].role;
        }
    }

    /// @inheritdoc ITiConfiguration
    function retired(bytes32 tiId, address account) external view returns (bool) {
        return _configurationStorage().retired[tiId][account];
    }

    function isSigner(bytes32 tiId, address account) external view returns (bool) {
        return Role.unwrap(roleOf(tiId, account)) != 0;
    }

    function getTi(bytes32 tiId) external view returns (TiView memory result) {
        TiConfig storage ti = _ti(tiId);
        result.did = ti.did;
        result.attributeId = ti.attributeId;
        result.signers = ti.signers;
        result.roles = new Role[](ti.signers.length);
        for (uint256 i = 0; i < ti.signers.length; i++) {
            result.roles[i] = _signerRole(tiId, ti.signers[i]);
        }
        result.cosigners = ti.cosigners;
        result.policies = ti.policies;
        result.proposalTtl = ti.proposalTtl;
        result.version = ti.version;
        result.rolesPresentMask = _rolesPresent(tiId);
        result.accreditedUntil = ti.accreditedUntil;
    }

    // -----------------------------------------------------------------------
    // Access
    // -----------------------------------------------------------------------

    function _tiId(string memory did) internal pure returns (bytes32) {
        return keccak256(bytes(did));
    }

    function _ti(bytes32 tiId) private view returns (TiConfig storage ti) {
        ti = _configurationStorage().tis[tiId];
        if (bytes(ti.did).length == 0) revert UnknownTi();
    }

    function _policy(bytes32 tiId, PolicyKind kind) internal view returns (Policy memory) {
        return _configurationStorage().tis[tiId].policies[uint8(kind)];
    }

    function _loosenedAt(bytes32 tiId, PolicyKind kind) internal view returns (uint64) {
        return _configurationStorage().tis[tiId].loosenedAt[uint8(kind)];
    }

    function _setAt(bytes32 tiId, uint8 rule) internal view returns (uint64) {
        return _configurationStorage().tis[tiId].setAt[rule];
    }

    function _restorations(bytes32 tiId) internal view returns (uint32) {
        return _configurationStorage().tis[tiId].restorations;
    }

    /// @inheritdoc ITiConfiguration
    function isAccredited(bytes32 tiId) external view returns (bool) {
        return _accredited(_ti(tiId));
    }

    function _epoch(bytes32 tiId) internal view returns (uint64) {
        return _configurationStorage().tis[tiId].epoch;
    }

    function _proposalTtl(bytes32 tiId) internal view returns (uint64) {
        return _configurationStorage().tis[tiId].proposalTtl;
    }

    function _bumpVersion(bytes32 tiId) internal {
        _configurationStorage().tis[tiId].version++;
    }

    function _requireSigner(bytes32 tiId) internal view {
        if (Role.unwrap(roleOf(tiId, msg.sender)) == 0) revert NotASigner();
    }

    /// @dev Asked when something starts and when it takes effect, not of every
    ///      signature: each check walks the registry's whole trust chain.
    function _requireActive(bytes32 tiId) internal view {
        if (!_accredited(_ti(tiId))) revert TiNotActive();
    }

    /// @dev Whether `account` holds one of `roles` now: a TI key its stored role;
    ///      any other key the role of every cosigner DID listing it, not only
    ///      the first, so a cosigner that lists another's key takes no role from it.
    function _holdsAny(bytes32 tiId, address account, RoleSet roles) internal view returns (bool) {
        TiConfigurationStorage storage $ = _configurationStorage();
        TiConfig storage ti = $.tis[tiId];
        Role own = $.signerRole[tiId][account];
        if (Role.unwrap(own) != 0) return roles.contains(own) && _controls(ti.did, account);
        for (uint256 i = 0; i < ti.cosigners.length; i++) {
            if (roles.contains(ti.cosigners[i].role) && _controls(ti.cosigners[i].did, account)) return true;
        }
        return false;
    }

    /// @dev One of the TI's signer keys, still listed for its DID, as in `roleOf`.
    function requireOwnSigner(bytes32 tiId, address account) public view {
        TiConfigurationStorage storage $ = _configurationStorage();
        if (Role.unwrap($.signerRole[tiId][account]) == 0 || !_controls($.tis[tiId].did, account)) {
            revert NotAnOwnSigner();
        }
    }

    function requireActiveOwnSigner(bytes32 tiId, address account) public view {
        requireOwnSigner(tiId, account);
        _requireActive(tiId);
    }

    // -----------------------------------------------------------------------
    // Signers
    // -----------------------------------------------------------------------

    function _requireNewSigner(bytes32 tiId, address signer, Role role) internal view {
        TiConfigurationStorage storage $ = _configurationStorage();
        if (signer == address(0)) revert InvalidSigner();
        if (Role.unwrap($.signerRole[tiId][signer]) != 0) revert DuplicateSigner();
        if ($.retired[tiId][signer]) revert SignerRetired();
        if (Role.unwrap(role) == 0 || Role.unwrap(role) > MAX_ROLE) revert InvalidRole();
        if (!_controls($.tis[tiId].did, signer)) revert NotDidController();
    }

    /// @dev Nor a key of a cosigner's DID. Asked when a key is proposed, not
    ///      when the change executes: a cosigner that lists the key later would
    ///      block what the TI's quorum approved. `addTi` asks `_storeCosigners`.
    function _requireApart(bytes32 tiId, address signer) internal view {
        Cosigner[] storage cosigners = _configurationStorage().tis[tiId].cosigners;
        for (uint256 i = 0; i < cosigners.length; i++) {
            if (_controls(cosigners[i].did, signer)) revert CosignerSharesSignerKey();
        }
    }

    /// @dev The stored role, whatever the DID Registry says of the key now.
    function _signerRole(bytes32 tiId, address signer) internal view returns (Role) {
        return _configurationStorage().signerRole[tiId][signer];
    }

    function _addSigner(bytes32 tiId, address signer, Role role) internal {
        TiConfigurationStorage storage $ = _configurationStorage();
        $.signerRole[tiId][signer] = role;
        $.tis[tiId].signers.push(signer);
        emit SignerAdded(tiId, signer, role);
    }

    function _dropSigner(bytes32 tiId, address signer) internal {
        TiConfigurationStorage storage $ = _configurationStorage();
        address[] storage signers = $.tis[tiId].signers;
        $.signerRole[tiId][signer] = Role.wrap(0);
        $.retired[tiId][signer] = true;
        for (uint256 i = 0; i < signers.length; i++) {
            if (signers[i] == signer) {
                signers[i] = signers[signers.length - 1];
                signers.pop();
                return;
            }
        }
    }

    /// @dev `replacement` takes `signer`'s role, and `signer` retires.
    function _replaceSigner(bytes32 tiId, address signer, address replacement) internal returns (Role role) {
        TiConfigurationStorage storage $ = _configurationStorage();
        role = $.signerRole[tiId][signer];
        _dropSigner(tiId, signer);
        $.signerRole[tiId][replacement] = role;
        $.tis[tiId].signers.push(replacement);
    }

    /// @dev The roles that hold at least one key or cosigner.
    function _rolesPresent(bytes32 tiId) internal view returns (RoleSet) {
        return _rolesPresentExcluding(tiId, address(0));
    }

    /// @dev The roles that would remain if `excluded` were removed: a TI key's
    ///      only while the DID Registry lists it, as in `roleOf`; a cosigner's
    ///      from the list, its keys being beyond reach.
    function _rolesPresentExcluding(bytes32 tiId, address excluded) internal view returns (RoleSet roles) {
        TiConfigurationStorage storage $ = _configurationStorage();
        TiConfig storage ti = $.tis[tiId];
        for (uint256 i = 0; i < ti.signers.length; i++) {
            address signer = ti.signers[i];
            if (signer != excluded && _controls(ti.did, signer)) roles = roles.with($.signerRole[tiId][signer]);
        }
        for (uint256 i = 0; i < ti.cosigners.length; i++) {
            roles = roles.with(ti.cosigners[i].role);
        }
    }

    // -----------------------------------------------------------------------
    // Policies
    // -----------------------------------------------------------------------

    function _requirePolicy(Policy memory policy, RoleSet present) internal pure {
        if (policy.threshold < MIN_THRESHOLD || policy.timelock > MAX_TIMELOCK || !policy.wellFormed(present)) {
            revert InvalidPolicy();
        }
    }

    /// @dev Every policy of the TI stays reachable with the roles `present`.
    function _requireReachable(bytes32 tiId, RoleSet present) internal view {
        for (uint8 kind = 0; kind < POLICY_KINDS; kind++) {
            if (!_policy(tiId, PolicyKind(kind)).reachable(present)) revert Unsatisfiable();
        }
    }

    // -----------------------------------------------------------------------
    // Cosigners: beside the TI, never in its place
    // -----------------------------------------------------------------------

    /// @dev No cosigner holds a TI key's role, and cosigners alone meet no threshold.
    function _requireCosignersApart(bytes32 tiId) internal view {
        RoleSet cosigned = _cosignerRoles(tiId);
        if (_signerRoles(tiId).intersects(cosigned)) revert CosignerHoldsSignerRole();
        for (uint8 kind = 0; kind < POLICY_KINDS; kind++) {
            _requireAboveCosigners(cosigned, _policy(tiId, PolicyKind(kind)));
        }
    }

    /// @dev A key added for `role` would share it with a cosigner.
    function _requireRoleNotCosigned(bytes32 tiId, Role role) internal view {
        if (_cosignerRoles(tiId).contains(role)) revert CosignerHoldsSignerRole();
    }

    /// @dev The cosigners' roles alone cannot meet `policy`'s threshold.
    function _requireAboveCosigners(RoleSet cosigned, Policy memory policy) internal pure {
        if (cosigned.count() >= policy.threshold) revert CosignersMeetAQuorum();
    }

    /// @dev The roles the cosigners hold, whatever the DID Registry says now.
    function _cosignerRoles(bytes32 tiId) internal view returns (RoleSet roles) {
        Cosigner[] storage cosigners = _configurationStorage().tis[tiId].cosigners;
        for (uint256 i = 0; i < cosigners.length; i++) {
            roles = roles.with(cosigners[i].role);
        }
    }

    /// @dev The roles the TI's own keys hold, whatever the DID Registry says now.
    function _signerRoles(bytes32 tiId) private view returns (RoleSet roles) {
        TiConfigurationStorage storage $ = _configurationStorage();
        address[] storage signers = $.tis[tiId].signers;
        for (uint256 i = 0; i < signers.length; i++) {
            roles = roles.with($.signerRole[tiId][signers[i]]);
        }
    }

    /// @dev The TI's policies with `kind` replaced by `policy`.
    function _policiesWith(bytes32 tiId, PolicyKind kind, Policy memory policy)
        internal
        view
        returns (Policy[POLICY_KINDS] memory policies)
    {
        policies = _configurationStorage().tis[tiId].policies;
        policies[uint8(kind)] = policy;
    }

    /// @dev ADMIN covers every status policy (`PolicyRules.covers`).
    function _requireAdminCovers(Policy[POLICY_KINDS] memory policies) internal pure {
        Policy memory admin = policies[uint8(PolicyKind.ADMIN)];
        for (uint8 kind = 0; kind < uint8(PolicyKind.ADMIN); kind++) {
            if (!admin.covers(policies[kind])) revert AdminPolicyTooWeak();
        }
    }

    /// @dev How a rule change sets a policy; `addTi` sets them directly. A
    ///      looser policy may meet again a quorum it had lost, with no
    ///      signature, or shorten a delay already running: every decision of
    ///      its kind approved before waits a full timelock from now.
    function _changePolicy(bytes32 tiId, PolicyKind kind, Policy memory policy) internal {
        TiConfig storage ti = _configurationStorage().tis[tiId];
        if (!policy.asStrictAs(ti.policies[uint8(kind)])) ti.loosenedAt[uint8(kind)] = uint64(block.timestamp);
        ti.setAt[uint8(kind)] = uint64(block.timestamp);
        _setPolicy(tiId, kind, policy);
    }

    /// @dev How a rule change sets the proposal lifetime; `addTi` sets it directly.
    function _changeProposalTtl(bytes32 tiId, uint64 ttl) internal {
        _configurationStorage().tis[tiId].setAt[POLICY_KINDS] = uint64(block.timestamp);
        _setProposalTtl(tiId, ttl);
    }

    function _setPolicy(bytes32 tiId, PolicyKind kind, Policy memory policy) internal {
        _configurationStorage().tis[tiId].policies[uint8(kind)] = policy;
        emit PolicyChanged(tiId, kind, policy.threshold, policy.requiredRoleMask, policy.vetoRoleMask, policy.timelock);
    }

    /// @dev Against the TI's policies as they stand: `addTi` sets them first.
    function _requireTtl(bytes32 tiId, uint64 ttl) internal view {
        if (ttl > MAX_PROPOSAL_TTL || ttl < _longestTimelock(tiId) + MIN_SIGNING_WINDOW) revert InvalidTtl();
    }

    /// @dev A policy's timelock leaves its proposals time to be signed and
    ///      executed within the TI's lifetime.
    function _requireTimelockWithinTtl(bytes32 tiId, uint64 timelock) internal view {
        if (timelock + MIN_SIGNING_WINDOW > _proposalTtl(tiId)) revert InvalidPolicy();
    }

    function _longestTimelock(bytes32 tiId) private view returns (uint64 longest) {
        for (uint8 kind = 0; kind < POLICY_KINDS; kind++) {
            uint64 timelock = _policy(tiId, PolicyKind(kind)).timelock;
            if (timelock > longest) longest = timelock;
        }
    }

    function _setProposalTtl(bytes32 tiId, uint64 ttl) internal {
        _requireTtl(tiId, ttl);
        _configurationStorage().tis[tiId].proposalTtl = ttl;
        emit ProposalTtlChanged(tiId, ttl);
    }
}

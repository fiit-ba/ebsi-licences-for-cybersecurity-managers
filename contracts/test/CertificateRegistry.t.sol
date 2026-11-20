pragma solidity 0.8.26;

import {Vm} from "forge-std/Test.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {Initializable} from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import {BeaconProxy} from "@openzeppelin/contracts/proxy/beacon/BeaconProxy.sol";
import {CertificateGovernance} from "../contracts/CertificateGovernance.sol";
import {CertificateRegistry} from "../contracts/CertificateRegistry.sol";
import {ICertificateRegistry} from "../contracts/interfaces/ICertificateRegistry.sol";
import {IGovernanceTypes} from "../contracts/interfaces/IGovernanceTypes.sol";
import {Hashes} from "../contracts/libraries/Hashes.sol";
import {IStatusProposals} from "../contracts/interfaces/IStatusProposals.sol";
import {GovernanceTest} from "./GovernanceTest.sol";

/// The boundary between the two contracts: the registry takes its signers
/// and executed proposals from governance, and from no one else.
contract CertificateRegistryTest is GovernanceTest {
    // Computed ahead: sha256 is a call, and would take a pending prank.
    bytes32 internal ID_HASH;

    function setUp() public override {
        super.setUp();
        ID_HASH = Hashes.certificateIdHash("urn:uuid:1");
    }

    function _register() internal returns (bytes32) {
        vm.prank(A);
        return registry.registerCertificate(
            ID_HASH, TI_DID, 1, 0, CREDENTIAL_HASH, IGovernanceTypes.Standing.VALID
        );
    }

    function _contains(bytes memory haystack, bytes memory needle) internal pure returns (bool) {
        for (uint256 i = 0; i + needle.length <= haystack.length; i++) {
            bool found = true;
            for (uint256 j = 0; j < needle.length && found; j++) {
                found = haystack[i + j] == needle[j];
            }
            if (found) return true;
        }
        return false;
    }

    function test_TheChainDoesNotHoldTheIdInClear() public {
        vm.recordLogs();
        bytes32 key = _register();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        assertFalse(_contains(abi.encode(registry.certificateStatus(key)), bytes("urn:uuid:1")));
        for (uint256 i = 0; i < logs.length; i++) {
            assertFalse(_contains(logs[i].data, bytes("urn:uuid:1")));
        }
    }

    function test_AVerifierFindsTheRecordFromTheCertificateAlone() public {
        bytes32 key = _register();
        assertEq(registry.computeStatusKey(TI_DID, "urn:uuid:1"), key);
        assertEq(registry.certificateStatus(key).issuerDid, TI_DID);
    }

    function test_AVerifierComparesTheCredentialItWasShownWithTheRecord() public {
        assertEq(registry.certificateStatus(_register()).credentialHash, CREDENTIAL_HASH);
    }

    /// A registry not yet linked, owned by the TAO's key.
    function _unlinked() internal returns (CertificateRegistry) {
        return CertificateRegistry(
            address(new BeaconProxy(address(registryBeacon), abi.encodeCall(CertificateRegistry.initialize, (tao))))
        );
    }

    /// A governance contract initialized with `certificates`.
    function _governanceOf(CertificateRegistry certificates) internal returns (address) {
        bytes memory init = abi.encodeCall(CertificateGovernance.initialize, (taoDid, address(certificates)));
        return address(new BeaconProxy(address(beacon), init));
    }

    function test_RevertWhen_AGovernanceAppliesAProposalToAnUnknownCertificate() public {
        vm.expectRevert(IGovernanceTypes.UnknownCertificate.selector);
        vm.prank(address(governance));
        registry.applyExecuted(TI_ID, keccak256("no record"), IGovernanceTypes.ActionType.REVOKE, 1, REASON, tao);
    }

    function test_RevertWhen_AGovernanceAppliesAProposalToAnotherTisCertificate() public {
        bytes32 key = _register();
        vm.expectRevert(IGovernanceTypes.NotCertificateIssuer.selector);
        vm.prank(address(governance));
        registry.applyExecuted(keccak256("other"), key, IGovernanceTypes.ActionType.REVOKE, 1, REASON, tao);
    }

    /// Even governance cannot apply an action that would not change the standing.
    function test_RevertWhen_AGovernanceAppliesAnActionThatChangesNothing() public {
        bytes32 key = _register();
        vm.startPrank(address(governance));
        vm.expectRevert(IGovernanceTypes.CertificateNotSuspended.selector);
        registry.applyExecuted(TI_ID, key, IGovernanceTypes.ActionType.REINSTATE, 1, REASON, tao);
        registry.applyExecuted(TI_ID, key, IGovernanceTypes.ActionType.SUSPEND, 1, REASON, tao);
        vm.expectRevert(IGovernanceTypes.CertificateNotValid.selector);
        registry.applyExecuted(TI_ID, key, IGovernanceTypes.ActionType.SUSPEND, 2, REASON, tao);
        vm.stopPrank();
    }

    /// Any other TI, whichever side of this one its id falls on.
    function test_RevertWhen_TheOtherTisIdIsBelowOrAboveTheIssuers() public {
        bytes32 key = _register();
        bytes32[2] memory others = [bytes32(0), bytes32(type(uint256).max)];
        vm.startPrank(address(governance));
        for (uint256 i = 0; i < others.length; i++) {
            vm.expectRevert(IGovernanceTypes.NotCertificateIssuer.selector);
            registry.applyExecuted(others[i], key, IGovernanceTypes.ActionType.REVOKE, 1, REASON, tao);
        }
        vm.stopPrank();
    }

    function test_RevertWhen_TheImplementationIsInitialized() public {
        CertificateRegistry implementation_ = CertificateRegistry(registryBeacon.implementation());
        vm.expectRevert(Initializable.InvalidInitialization.selector);
        implementation_.initialize(tao);
    }

    /// Before `setGovernance`, nobody can register: the signer check calls
    /// an address without code, which Solidity refuses instead of treating
    /// as a silent success. With no record, `suspendNow` has nothing to
    /// suspend either.
    function test_RevertWhen_GovernanceIsNotSetYet() public {
        CertificateRegistry fresh = _unlinked();
        assertEq(fresh.governance(), address(0), "governance unset");
        vm.prank(outsider);
        vm.expectRevert(bytes(""));
        fresh.registerCertificate(ID_HASH, TI_DID, 1, 0, CREDENTIAL_HASH, IGovernanceTypes.Standing.VALID);
    }

    /// The record keeps when it was registered and when its standing last
    /// changed, past 2106 too, where a uint32 of seconds runs out. The TAO
    /// renews the TI's accreditation that far first.
    function test_RecordsWhenItWasRegisteredAndLastChanged() public {
        uint64 registered = uint64(type(uint32).max) + 7;
        vm.prank(tao);
        governance.setTiAttribute(TI_ID, TI_ATTRIBUTE, registered + 365 days);
        vm.warp(registered);
        bytes32 key = _register();
        IGovernanceTypes.Certificate memory record = registry.certificateStatus(key);
        assertEq(record.registeredAt, registered, "registered");
        assertEq(record.changedAt, registered, "changed at registration");

        skip(DAY);
        vm.prank(A);
        registry.suspendNow(key, REASON);
        record = registry.certificateStatus(key);
        assertEq(record.registeredAt, registered, "still registered then");
        assertEq(record.changedAt, registered + DAY, "changed by the suspension");

        skip(DAY);
        uint256 id = propose(A, key, IGovernanceTypes.ActionType.REINSTATE, REASON_GIVEN);
        sign(id, B);
        execute(id, A);
        assertEq(registry.certificateStatus(key).changedAt, registered + 2 * DAY, "changed by the proposal");
    }

    function test_ALinkedRegistryHasNoOwner() public view {
        assertEq(registry.owner(), address(0));
        assertEq(registry.governance(), address(governance));
    }

    function test_RevertWhen_AnyoneElseAppliesAnExecutedProposal() public {
        bytes32 key = _register();
        vm.expectRevert(IGovernanceTypes.NotGovernance.selector);
        vm.prank(tao);
        registry.applyExecuted(
            TI_ID, key, IGovernanceTypes.ActionType.REVOKE, 1, REASON, tao
        );
    }

    function test_TheOwnerLinksGovernanceAndOwnershipEnds() public {
        CertificateRegistry certificates = _unlinked();
        address linked = _governanceOf(certificates);
        vm.expectEmit(address(certificates));
        emit ICertificateRegistry.GovernanceChanged(linked);
        vm.expectEmit(address(certificates));
        emit OwnableUpgradeable.OwnershipTransferred(tao, address(0));
        vm.prank(tao);
        certificates.setGovernance(linked);
        assertEq(certificates.governance(), linked);
        assertEq(certificates.owner(), address(0));
    }

    /// Audit: a TAO key repointed the registry at its own contract.
    function test_RevertWhen_TheTaoRepointsALinkedRegistry() public {
        PermissiveGovernance fake = new PermissiveGovernance(address(registry));
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, tao));
        vm.prank(tao);
        registry.setGovernance(address(fake));
        assertEq(registry.governance(), address(governance));

        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, tao));
        vm.prank(tao);
        registry.transferOwnership(outsider);
    }

    function test_RevertWhen_AnyoneButTheOwnerLinksGovernance() public {
        CertificateRegistry certificates = _unlinked();
        address linked = _governanceOf(certificates);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, A));
        vm.prank(A);
        certificates.setGovernance(linked);
    }

    function test_RevertWhen_GovernanceHasNoCode() public {
        CertificateRegistry certificates = _unlinked();
        vm.expectRevert(IGovernanceTypes.InvalidGovernance.selector);
        vm.prank(tao);
        certificates.setGovernance(makeAddr("nothing"));
    }

    function test_RevertWhen_GovernanceNamesAnotherRegistry() public {
        CertificateRegistry certificates = _unlinked();
        vm.expectRevert(IGovernanceTypes.InvalidGovernance.selector);
        vm.prank(tao);
        certificates.setGovernance(address(governance));
    }

    /// Nothing, too much, or an address with dirty high bits.
    function test_RevertWhen_GovernanceAnswersSomethingElseThanAnAddress() public {
        CertificateRegistry certificates = _unlinked();
        bytes[3] memory answers = [
            bytes(""),
            abi.encode(address(certificates), uint256(0)),
            abi.encode(uint256(uint160(address(certificates))) | (uint256(1) << 255))
        ];
        for (uint256 i = 0; i < answers.length; i++) {
            Answering answering = new Answering(answers[i]);
            vm.expectRevert(IGovernanceTypes.InvalidGovernance.selector);
            vm.prank(tao);
            certificates.setGovernance(address(answering));
        }
    }

    function test_RevertWhen_TheRegistryIsInitializedWithoutAnOwner() public {
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableInvalidOwner.selector, address(0)));
        new BeaconProxy(address(registryBeacon), abi.encodeCall(CertificateRegistry.initialize, (address(0))));
    }

    function test_ARefusedLinkLeavesTheRegistryToBeLinked() public {
        CertificateRegistry certificates = _unlinked();
        vm.prank(tao);
        vm.expectRevert(IGovernanceTypes.InvalidGovernance.selector);
        certificates.setGovernance(address(governance));
        assertEq(certificates.owner(), tao);
        assertEq(certificates.governance(), address(0));

        address linked = _governanceOf(certificates);
        vm.prank(tao);
        certificates.setGovernance(linked);
        assertEq(certificates.governance(), linked);
    }

    function test_RevertWhen_AnUnlinkedRegistryRecordsACertificate() public {
        CertificateRegistry certificates = _unlinked();
        vm.expectRevert();
        vm.prank(A);
        certificates.registerCertificate(ID_HASH, TI_DID, 1, 0, CREDENTIAL_HASH, IGovernanceTypes.Standing.VALID);
    }

    function test_RevertWhen_GovernanceNamesNoRegistry() public {
        CertificateRegistry certificates = _unlinked();
        vm.expectRevert(IGovernanceTypes.InvalidGovernance.selector);
        vm.prank(tao);
        certificates.setGovernance(address(registry));
    }

    function test_RevertWhen_TheTaoRenouncesAnUnlinkedRegistry() public {
        CertificateRegistry certificates = _unlinked();
        vm.expectRevert(IGovernanceTypes.OwnershipNotRenounceable.selector);
        vm.prank(tao);
        certificates.renounceOwnership();
        assertEq(certificates.owner(), tao);
    }

    function test_ExecutionNamesWhoExecutedNotGovernance() public {
        bytes32 key = _register();
        uint256 id = propose(A, key, IGovernanceTypes.ActionType.SUSPEND, REASON);
        vm.prank(B);
        governance.signProposal(id);
        vm.expectEmit(address(registry));
        emit ICertificateRegistry.CertificateStandingChanged(key, IGovernanceTypes.Standing.SUSPENDED, id, REASON, B);
        vm.prank(B);
        governance.execute(id);
    }

    function test_InitializationNamesTheCertificateRegistry() public {
        CertificateRegistry certificates = _unlinked();
        vm.expectEmit();
        emit IStatusProposals.CertificateRegistryChanged(address(certificates));
        assertEq(IStatusProposals(_governanceOf(certificates)).certificateRegistry(), address(certificates));
    }

    function test_GovernanceCannotBeRepointedAtAnotherRegistry() public {
        vm.prank(tao);
        (bool ok,) =
            address(governance).call(abi.encodeWithSignature("setCertificateRegistry(address)", address(_unlinked())));
        assertFalse(ok, "there is no setCertificateRegistry");
        assertEq(governance.certificateRegistry(), address(registry));
    }

    function test_RevertWhen_TheCertificateRegistryHasNoCode() public {
        vm.expectRevert(IGovernanceTypes.InvalidRegistry.selector);
        new BeaconProxy(
            address(beacon), abi.encodeCall(CertificateGovernance.initialize, (taoDid, makeAddr("nothing")))
        );
    }

    function test_AdvertisesItsInitializerToTheFactory() public view {
        assertEq(registry.getImplementationInitSelector(), CertificateRegistry.initialize.selector);
        assertTrue(registry.supportsInterface(0xf622b441));
    }
}

/// Lets anyone act and names any registry it is given.
contract PermissiveGovernance {
    address public certificateRegistry;

    constructor(address certificateRegistry_) {
        certificateRegistry = certificateRegistry_;
    }
}

/// Answers every call with the same bytes.
contract Answering {
    bytes private answer;

    constructor(bytes memory answer_) {
        answer = answer_;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        return answer;
    }
}

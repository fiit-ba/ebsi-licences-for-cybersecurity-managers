pragma solidity 0.8.26;

import {Vm} from "forge-std/Test.sol";
import {GovernanceFixture} from "./EbsiTrustChain.t.sol";
import {IGovernanceTypes} from "../contracts/interfaces/IGovernanceTypes.sol";
import {Role, RoleSet} from "../contracts/libraries/Roles.sol";

/// The satisfiability check counts a TI key's role only while the DID Registry
/// lists the key, as `roleOf` does. Against EBSI's registries. Own keys A and
/// B, NBU cosigns as C; rule changes need B (2 of 3, B required, 24 h).
contract LapsedKeysAreNotPresentTest is GovernanceFixture {
    uint64 internal constant DAY = 1 days;
    Vm.Wallet internal b2;
    /// The last second the DID Registry lists b2.
    uint256 internal backupUntil;

    function setUp() public override {
        super.setUp();
        IGovernanceTypes.TiSetup memory s = _setup();
        for (uint256 i = 0; i < 3; i++) {
            s.policies[i] = IGovernanceTypes.Policy(2, RoleSet.wrap(0), RoleSet.wrap(7), 0);
        }
        s.policies[uint8(IGovernanceTypes.PolicyKind.REVOKE)].timelock = DAY;
        s.policies[uint8(IGovernanceTypes.PolicyKind.ADMIN)] =
            IGovernanceTypes.Policy(2, RoleSet.wrap(0x02), RoleSet.wrap(0x07), DAY);
        _addTi(s);
        b2 = vm.createWallet("backup key of role B");
    }

    /// Audit: the backup lapsed in the removal's timelock, and the re-check
    /// still applied the removal of the last live B key.
    function test_RevertWhen_TheBackupLapsesBeforeTheRemovalApplies() public {
        _addBackup(2 days);
        vm.warp(block.timestamp + DAY / 2);
        uint256 removal = _approvedRemoval(secondKey.addr);
        vm.warp(governance.getAdminProposal(removal).executableAt);
        assertEq(Role.unwrap(governance.roleOf(tiId, b2.addr)), 0, "the backup lapsed");

        vm.prank(tiKey.addr);
        vm.expectRevert(IGovernanceTypes.Unsatisfiable.selector);
        governance.executeAdminProposal(removal);
        assertEq(Role.unwrap(governance.roleOf(tiId, secondKey.addr)), 2, "B keeps its live key");
    }

    /// The backup renewed to the same public key, the same removal applies.
    function test_TheRemovalAppliesOnceTheBackupIsRenewed() public {
        _addBackup(2 days);
        vm.warp(block.timestamp + DAY / 2);
        uint256 removal = _approvedRemoval(secondKey.addr);
        vm.warp(governance.getAdminProposal(removal).executableAt);
        _renewTheBackup();

        vm.prank(tiKey.addr);
        governance.executeAdminProposal(removal);
        assertEq(Role.unwrap(governance.roleOf(tiId, b2.addr)), 2, "the backup holds B");
    }

    /// A backup revoked in EBSI (its key lost) props up nothing at proposal either.
    function test_RevertWhen_ARevokedBackupWouldPropUpTheRole() public {
        _addBackup(365 days);
        _revoke("#b2");
        vm.prank(tiKey.addr);
        vm.expectRevert(IGovernanceTypes.Unsatisfiable.selector);
        governance.proposeRemoveSigner(tiId, secondKey.addr);
    }

    /// The view reports live roles: a role whose keys all lapsed is not present.
    function test_TheRolesPresentAreTheLiveOnes() public {
        assertEq(RoleSet.unwrap(governance.getTi(tiId).rolesPresentMask), 0x07);
        _revoke("#key-2");
        assertEq(RoleSet.unwrap(governance.getTi(tiId).rolesPresentMask), 0x05, "A and C");
    }

    /// A policy change is judged on live roles too.
    function test_RevertWhen_APolicyNeedsARoleWithNoLiveKey() public {
        _relaxAdmin();
        // A and C approve a suspension policy that needs B; B's only key lapses before it applies.
        vm.prank(tiKey.addr);
        uint256 id = governance.proposePolicy(
            tiId, IGovernanceTypes.PolicyKind.SUSPEND, 2, RoleSet.wrap(0x02), RoleSet.wrap(0x07), DAY
        );
        vm.prank(nbuKey.addr);
        governance.signAdminProposal(id);
        vm.warp(governance.getAdminProposal(id).executableAt);
        _revoke("#key-2");

        vm.prank(tiKey.addr);
        vm.expectRevert(IGovernanceTypes.InvalidPolicy.selector);
        governance.executeAdminProposal(id);
    }

    /// The TAO's cosigner change is judged on live roles, and still may not
    /// name a cosigner in a role a stored TI key holds, lapsed or not.
    function test_TheTaosCosignerChangeIsJudgedOnLiveRoles() public {
        _revoke("#key-2");
        IGovernanceTypes.Cosigner[] memory none = new IGovernanceTypes.Cosigner[](0);
        vm.prank(taoKey.addr);
        vm.expectRevert(IGovernanceTypes.Unsatisfiable.selector);
        governance.setCosigners(tiId, none);

        IGovernanceTypes.Cosigner[] memory inB = new IGovernanceTypes.Cosigner[](2);
        inB[0] = IGovernanceTypes.Cosigner(NBU, ROLE_C);
        inB[1] = IGovernanceTypes.Cosigner("did:ebsi:zRescue", ROLE_B);
        vm.prank(taoKey.addr);
        vm.expectRevert(IGovernanceTypes.CosignerHoldsSignerRole.selector);
        governance.setCosigners(tiId, inB);
    }

    /// A dead key can always be cleared: its removal changes no live role, so
    /// reachability is not asked, even while its role has no live key.
    function test_ADeadKeyIsRemovedEvenWhileItsRoleHasNoLiveKey() public {
        _relaxAdmin();
        _needBForSuspensions();

        _addBackup(365 days);
        _revoke("#b2");
        _revoke("#key-2");
        vm.prank(tiKey.addr);
        uint256 removal = governance.proposeRemoveSigner(tiId, b2.addr);
        vm.prank(nbuKey.addr);
        governance.signAdminProposal(removal);
        vm.warp(governance.getAdminProposal(removal).executableAt);
        vm.prank(tiKey.addr);
        governance.executeAdminProposal(removal);
        assertFalse(governance.isSigner(tiId, b2.addr));
        assertTrue(governance.retired(tiId, b2.addr), "retired for good");
    }

    /// The backup counts up to the last second of its window, inclusive.
    function test_TheBackupCountsUpToTheLastSecondOfItsWindow() public {
        _addBackup(3 days);
        uint256 removal = _approvedRemoval(secondKey.addr);
        vm.warp(backupUntil);
        vm.prank(tiKey.addr);
        governance.executeAdminProposal(removal);
        assertFalse(governance.isSigner(tiId, secondKey.addr));
    }

    /// A second later it counts for nothing.
    function test_RevertWhen_TheRemovalAppliesASecondAfterTheBackupsWindow() public {
        _addBackup(3 days);
        uint256 removal = _approvedRemoval(secondKey.addr);
        vm.warp(backupUntil + 1);
        vm.prank(tiKey.addr);
        vm.expectRevert(IGovernanceTypes.Unsatisfiable.selector);
        governance.executeAdminProposal(removal);
    }

    /// The key being removed lapses during the timelock: at execution it
    /// holds no role, so its removal is not asked, even with no live B key left.
    function test_AKeyThatLapsedDuringItsRemovalIsRemovedUnasked() public {
        _relaxAdmin();
        _needBForSuspensions();
        _addBackup(365 days);
        vm.prank(tiKey.addr);
        uint256 removal = governance.proposeRemoveSigner(tiId, secondKey.addr);
        vm.prank(nbuKey.addr);
        governance.signAdminProposal(removal);
        _revoke("#key-2");
        _revoke("#b2");

        vm.warp(governance.getAdminProposal(removal).executableAt);
        vm.prank(tiKey.addr);
        governance.executeAdminProposal(removal);
        assertTrue(governance.retired(tiId, secondKey.addr));
    }

    /// A live key's removal is still asked: the last live B key stays.
    function test_RevertWhen_TheLastLiveKeyOfARequiredRoleIsRemoved() public {
        vm.prank(tiKey.addr);
        vm.expectRevert(IGovernanceTypes.Unsatisfiable.selector);
        governance.proposeRemoveSigner(tiId, secondKey.addr);
    }

    // -----------------------------------------------------------------------

    /// Adds b2 as a second key of role B, listed for `window`.
    function _addBackup(uint256 window) private {
        string memory id = string.concat(TI, "#b2");
        backupUntil = block.timestamp + window;
        vm.startPrank(tiKey.addr);
        didr.addVerificationMethod(TI, id, abi.encodePacked(bytes1(0x04), b2.publicKeyX, b2.publicKeyY), true);
        didr.addVerificationRelationship(TI, "capabilityInvocation", id, block.timestamp, block.timestamp + window);
        vm.stopPrank();
        vm.prank(tiKey.addr);
        uint256 add = governance.proposeAddSigner(tiId, b2.addr, ROLE_B);
        vm.prank(secondKey.addr);
        governance.signAdminProposal(add);
        vm.warp(governance.getAdminProposal(add).executableAt);
        vm.prank(tiKey.addr);
        governance.executeAdminProposal(add);
        assertEq(Role.unwrap(governance.roleOf(tiId, b2.addr)), 2, "the backup holds B");
    }

    /// Rule changes without a required role, so A and C decide them too.
    function _relaxAdmin() private {
        vm.prank(tiKey.addr);
        uint256 relax = governance.proposePolicy(
            tiId, IGovernanceTypes.PolicyKind.ADMIN, 2, RoleSet.wrap(0), RoleSet.wrap(0x07), DAY
        );
        vm.prank(secondKey.addr);
        governance.signAdminProposal(relax);
        vm.warp(governance.getAdminProposal(relax).executableAt);
        vm.prank(tiKey.addr);
        governance.executeAdminProposal(relax);
    }

    /// A suspension needs B, so with no live B key that policy is unreachable.
    function _needBForSuspensions() private {
        vm.prank(tiKey.addr);
        uint256 needB = governance.proposePolicy(
            tiId, IGovernanceTypes.PolicyKind.SUSPEND, 2, RoleSet.wrap(0x02), RoleSet.wrap(0x07), DAY
        );
        vm.prank(secondKey.addr);
        governance.signAdminProposal(needB);
        vm.warp(governance.getAdminProposal(needB).executableAt);
        vm.prank(tiKey.addr);
        governance.executeAdminProposal(needB);
    }

    /// A proposes removing `key`, B signs.
    function _approvedRemoval(address key) private returns (uint256 id) {
        vm.prank(tiKey.addr);
        id = governance.proposeRemoveSigner(tiId, key);
        vm.prank(secondKey.addr);
        governance.signAdminProposal(id);
    }

    function _revoke(string memory suffix) private {
        vm.prank(tiKey.addr);
        didr.revokeVerificationMethod(TI, string.concat(TI, suffix), block.timestamp);
    }

    /// Renews b2 to the same public key under a new id.
    function _renewTheBackup() private {
        IDidRegistryRoll.RollArgs memory r = IDidRegistryRoll.RollArgs({
            did: TI,
            vMethodId: string.concat(TI, "#b2-renewed"),
            publicKey: abi.encodePacked(bytes1(0x04), b2.publicKeyX, b2.publicKeyY),
            isSecp256k1: true,
            notBefore: block.timestamp - 1 days,
            notAfter: block.timestamp + 365 days,
            oldVMethodId: string.concat(TI, "#b2"),
            duration: 1
        });
        vm.prank(tiKey.addr);
        IDidRegistryRoll(address(didr)).rollVerificationMethod(r);
        assertEq(Role.unwrap(governance.roleOf(tiId, b2.addr)), 2, "the backup holds B again");
    }
}

interface IDidRegistryRoll {
    struct RollArgs {
        string did;
        string vMethodId;
        bytes publicKey;
        bool isSecp256k1;
        uint256 notBefore;
        uint256 notAfter;
        string oldVMethodId;
        uint256 duration;
    }

    function rollVerificationMethod(RollArgs memory args) external returns (bool);
}

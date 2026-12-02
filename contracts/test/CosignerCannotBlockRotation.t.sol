pragma solidity 0.8.26;

import {Vm} from "forge-std/Test.sol";
import {IGovernanceTypes} from "../contracts/interfaces/IGovernanceTypes.sol";
import {Role, RoleSet} from "../contracts/libraries/Roles.sol";
import {GovernanceFixture} from "./EbsiTrustChain.t.sol";

/// A new key's apartness from the cosigners is asked when it is proposed, not
/// when the approved change executes. Against EBSI's registries. Own keys A
/// and B, NBU cosigns as C; only A and B veto, ADMIN waits 24 h.
contract CosignerCannotBlockRotationTest is GovernanceFixture {
    Vm.Wallet internal rotated;

    function setUp() public override {
        super.setUp();
        IGovernanceTypes.TiSetup memory setup = _setup();
        for (uint256 i = 0; i < 4; i++) {
            setup.policies[i] = IGovernanceTypes.Policy(2, RoleSet.wrap(0), RoleSet.wrap(3), i == 3 ? 24 hours : 0);
        }
        _addTi(setup);
        rotated = vm.createWallet("rotated B");
        _addKey(tiKey, TI, "#key-3", rotated);
    }

    /// Audit: NBU named the TI's DID a controller of its own after the rotation
    /// was approved, and the rotation could no longer execute.
    function test_ACosignerNamingTheTiAsItsControllerBlocksNoApprovedRotation() public {
        uint256 id = _approvedRotation();
        vm.prank(nbuKey.addr);
        didr.addController(NBU, TI);

        _executeAfterTheTimelock(id);
        assertEq(Role.unwrap(governance.roleOf(tiId, rotated.addr)), 2, "the new key is B");
        assertEq(Role.unwrap(governance.roleOf(tiId, nbuKey.addr)), 3, "NBU's key is still C");
    }

    /// The same when NBU lists the new key itself.
    function test_ACosignerListingTheNewKeyBlocksNoApprovedRotation() public {
        uint256 id = _approvedRotation();
        _addKey(nbuKey, NBU, "#copied", rotated);

        _executeAfterTheTimelock(id);
        assertEq(Role.unwrap(governance.roleOf(tiId, rotated.addr)), 2, "the new key is B");
    }

    /// The same for a key added to a role.
    function test_ACosignerBlocksNoApprovedAddition() public {
        vm.prank(tiKey.addr);
        uint256 id = governance.proposeAddSigner(tiId, rotated.addr, Role.wrap(2));
        _signAdmin(nbuKey.addr, id);
        _addKey(nbuKey, NBU, "#copied", rotated);

        _executeAfterTheTimelock(id);
        assertTrue(governance.isSigner(tiId, rotated.addr));
    }

    /// The new key acts as B although NBU lists it, and NBU still signs as C.
    function test_TheNewKeyActsInItsTiRoleAndNbuInItsOwn() public {
        uint256 id = _approvedRotation();
        _addKey(nbuKey, NBU, "#copied", rotated);
        _executeAfterTheTimelock(id);

        uint256 revocation = _propose(tiKey.addr, tiId, IGovernanceTypes.ActionType.REVOKE);
        _sign(rotated.addr, revocation);
        assertEq(RoleSet.unwrap(governance.getProposal(revocation).rolesSignedMask), 0x03, "A and B");
        _sign(nbuKey.addr, revocation);
        assertEq(RoleSet.unwrap(governance.getProposal(revocation).rolesSignedMask), 0x07, "A, B and C");
    }

    /// The other checks still run at execution: a key the TI's DID dropped meanwhile.
    function test_RevertWhen_TheTiDroppedTheNewKeyBeforeItApplies() public {
        uint256 id = _approvedRotation();
        vm.prank(tiKey.addr);
        didr.revokeVerificationMethod(TI, string.concat(TI, "#key-3"), block.timestamp);

        vm.warp(block.timestamp + 24 hours);
        vm.prank(tiKey.addr);
        vm.expectRevert(IGovernanceTypes.NotDidController.selector);
        governance.executeAdminProposal(id);
    }

    /// At proposal it is still asked, and the TI clears an overlap it did not
    /// make itself: the overlap made its key a controller of NBU's DID.
    function test_TheTiClearsAnOverlapBeforeItProposes() public {
        vm.prank(nbuKey.addr);
        didr.addController(NBU, TI);
        vm.prank(tiKey.addr);
        vm.expectRevert(IGovernanceTypes.CosignerSharesSignerKey.selector);
        governance.proposeReplaceSigner(tiId, secondKey.addr, rotated.addr);

        vm.prank(tiKey.addr);
        didr.revokeController(NBU, TI);
        uint256 id = _approvedRotation();
        _executeAfterTheTimelock(id);
        assertEq(Role.unwrap(governance.roleOf(tiId, rotated.addr)), 2);
    }

    /// Executed with NBU listing the key, the overlap stands: the TAO cannot
    /// name NBU again until NBU removes the listing.
    function test_TheTaoRenamesNbuOnlyOnceTheListingIsGone() public {
        uint256 id = _approvedRotation();
        _addKey(nbuKey, NBU, "#copied", rotated);
        _executeAfterTheTimelock(id);

        IGovernanceTypes.Cosigner[] memory list = new IGovernanceTypes.Cosigner[](1);
        list[0] = IGovernanceTypes.Cosigner(NBU, ROLE_C);
        vm.prank(taoKey.addr);
        vm.expectRevert(IGovernanceTypes.CosignerSharesSignerKey.selector);
        governance.setCosigners(tiId, list);

        vm.prank(nbuKey.addr);
        didr.revokeVerificationMethod(NBU, string.concat(NBU, "#copied"), block.timestamp);
        vm.prank(taoKey.addr);
        governance.setCosigners(tiId, list);
    }

    /// A proposes replacing B's key, NBU signs: quorum, 24 h timelock.
    function _approvedRotation() private returns (uint256 id) {
        vm.prank(tiKey.addr);
        id = governance.proposeReplaceSigner(tiId, secondKey.addr, rotated.addr);
        _signAdmin(nbuKey.addr, id);
    }

    function _executeAfterTheTimelock(uint256 id) private {
        vm.warp(block.timestamp + 24 hours);
        vm.prank(tiKey.addr);
        governance.executeAdminProposal(id);
        assertEq(uint8(governance.getAdminProposal(id).state), uint8(IGovernanceTypes.ProposalState.EXECUTED));
    }

    function _signAdmin(address by, uint256 id) private {
        vm.prank(by);
        governance.signAdminProposal(id);
    }
}

/// The same when ADMIN has no timelock: the change applies within the
/// signature that completes its quorum, and is not asked apartness there either.
contract CosignerCannotBlockAnAtOnceRotationTest is GovernanceFixture {
    Vm.Wallet internal rotated;

    function setUp() public override {
        super.setUp();
        IGovernanceTypes.TiSetup memory setup = _setup();
        for (uint256 i = 0; i < 4; i++) {
            setup.policies[i] = IGovernanceTypes.Policy(2, RoleSet.wrap(0), RoleSet.wrap(3), 0);
        }
        _addTi(setup);
        rotated = vm.createWallet("rotated B");
        _addKey(tiKey, TI, "#key-3", rotated);
    }

    function test_ACosignerListingTheKeyBlocksNoRotationAppliedAtOnce() public {
        vm.prank(tiKey.addr);
        uint256 id = governance.proposeReplaceSigner(tiId, secondKey.addr, rotated.addr);
        _addKey(nbuKey, NBU, "#copied", rotated);

        vm.prank(nbuKey.addr);
        governance.signAdminProposal(id);
        assertEq(uint8(governance.getAdminProposal(id).state), uint8(IGovernanceTypes.ProposalState.EXECUTED));
        assertEq(Role.unwrap(governance.roleOf(tiId, rotated.addr)), 2, "the new key is B");
    }
}

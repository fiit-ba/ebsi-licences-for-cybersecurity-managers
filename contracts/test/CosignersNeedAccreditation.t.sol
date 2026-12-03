pragma solidity 0.8.26;

import {GovernanceTest} from "./GovernanceTest.sol";
import {IGovernanceTypes} from "../contracts/interfaces/IGovernanceTypes.sol";
import {IEbsiIssuersRegistry} from "../contracts/interfaces/IEbsiRegistries.sol";
import {Role} from "../contracts/libraries/Roles.sol";

/// The TAO changes a TI's cosigners only while the TI is accredited, so a TAO
/// that lost its own accreditation, or a TI winding down, ends no revocation.
contract CosignersNeedAccreditationTest is GovernanceTest {
    bytes32 internal constant NEW_ATTRIBUTE = keccak256("new ti attribute");

    /// Audit: a TAO revoked in the TIR still ended its TIs' revocations.
    function test_RevertWhen_ARevokedTaoChangesCosigners() public {
        uint256 id = _approvedRevocation();
        issuers.accredit(taoDid, TAO_ATTRIBUTE, IEbsiIssuersRegistry.IssuerType.Revoked, ROOT_DID, ROOT_ATTRIBUTE);

        vm.prank(tao);
        vm.expectRevert(IGovernanceTypes.TiNotActive.selector);
        governance.setCosigners(TI_ID, _cosigners());
        skip(DAY);
        execute(id, A);
        assertState(id, IGovernanceTypes.ProposalState.EXECUTED);
    }

    /// The same once the TI's accreditation date has come: accredited until,
    /// not at, that second.
    function test_TheDateIsTheLastSecondTheCosignersChange() public {
        vm.warp(ACCREDITED_UNTIL - 1);
        vm.prank(tao);
        governance.setCosigners(TI_ID, _cosigners());

        vm.warp(ACCREDITED_UNTIL);
        vm.prank(tao);
        vm.expectRevert(IGovernanceTypes.TiNotActive.selector);
        governance.setCosigners(TI_ID, new IGovernanceTypes.Cosigner[](0));
    }

    /// Accredited again, the TI's cosigners can change again, and the change
    /// ends its open proposals as before.
    function test_AReaccreditedTisCosignersChangeAgain() public {
        issuers.accredit(TI_DID, TI_ATTRIBUTE, IEbsiIssuersRegistry.IssuerType.Revoked, taoDid, TAO_ATTRIBUTE);
        uint256 id = _approvedRevocation();
        issuers.accredit(TI_DID, NEW_ATTRIBUTE, IEbsiIssuersRegistry.IssuerType.TI, taoDid, TAO_ATTRIBUTE);
        vm.prank(tao);
        governance.setTiAttribute(TI_ID, NEW_ATTRIBUTE, ACCREDITED_UNTIL);

        vm.prank(tao);
        governance.setCosigners(TI_ID, _cosigners());
        assertState(id, IGovernanceTypes.ProposalState.EXPIRED);
    }

    /// The same list again is refused too: the check comes first.
    function test_RevertWhen_TheSameListIsSetForAWithdrawnTi() public {
        issuers.accredit(TI_DID, TI_ATTRIBUTE, IEbsiIssuersRegistry.IssuerType.Revoked, taoDid, TAO_ATTRIBUTE);
        vm.prank(tao);
        vm.expectRevert(IGovernanceTypes.TiNotActive.selector);
        governance.setCosigners(TI_ID, new IGovernanceTypes.Cosigner[](0));
    }

    /// An unknown TI is still unknown, not inactive.
    function test_RevertWhen_TheTiIsUnknown() public {
        vm.prank(tao);
        vm.expectRevert(IGovernanceTypes.UnknownTi.selector);
        governance.setCosigners(keccak256("no such ti"), _cosigners());
    }

    function _approvedRevocation() private returns (uint256 id) {
        id = propose(A, CERTIFICATE, IGovernanceTypes.ActionType.REVOKE, REASON_GIVEN);
        sign(id, B);
    }

    function _cosigners() private pure returns (IGovernanceTypes.Cosigner[] memory list) {
        list = new IGovernanceTypes.Cosigner[](1);
        list[0] = IGovernanceTypes.Cosigner("did:ebsi:zCosignerD", Role.wrap(4));
    }
}

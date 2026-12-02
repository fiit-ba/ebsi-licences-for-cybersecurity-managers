pragma solidity 0.8.26;

import {GovernanceTest} from "./GovernanceTest.sol";
import {IGovernanceTypes} from "../contracts/interfaces/IGovernanceTypes.sol";
import {Role} from "../contracts/libraries/Roles.sol";
import {StubDidRegistry} from "./RegistryStubs.sol";

/// A proposal never approved, whose proposer holds no role, is an orphan any
/// signer may close, even once a looser policy is met by its live signatures:
/// only a signature approves, and nobody may be left to give it.
/// Only C vetoes; D, an own key, opens a reinstatement A and B sign while C is
/// required; then D is removed and the requirement dropped.
contract StrandedOrphansTest is GovernanceTest {
    Role internal constant ROLE_D = Role.wrap(4);
    address internal D;

    function setUp() public override {
        super.setUp();
        IGovernanceTypes.Policy[4] memory policies = pilotPolicies();
        for (uint256 i = 0; i < policies.length; i++) {
            policies[i].vetoRoleMask = only(ROLE_C);
        }
        governance = deploy(policies);
        D = makeAddr("D");
        applyAdmin(addSigner(A, B, D, ROLE_D));
        applyAdmin(setPolicy(A, B, IGovernanceTypes.PolicyKind.ADMIN, policy(2, only(ROLE_C), only(ROLE_C), DAY)));
        applyAdmin(setPolicy(A, C, IGovernanceTypes.PolicyKind.REINSTATE, policy(2, only(ROLE_C), only(ROLE_C), 0)));
        vm.prank(A);
        registry.suspendNow(CERTIFICATE, REASON);
    }

    /// Audit: with C's key gone too, nobody could approve, execute or close it,
    /// and it held the licence's only slot until its lifetime ended.
    function test_AnyoneClosesAnOrphanALooserPolicyWouldMeet() public {
        uint256 id = _strandedReinstatement();
        _cIsUnlisted();

        cancel(id, A, REASON);
        assertState(id, IGovernanceTypes.ProposalState.CANCELLED);
        propose(B, CERTIFICATE, IGovernanceTypes.ActionType.REVOKE, REASON_GIVEN);
    }

    /// A signature still approves it first, and an approval a live quorum backs
    /// stands: then only C's veto stops it.
    function test_AnApprovalALiveQuorumBacksStillStands() public {
        uint256 id = _strandedReinstatement();
        sign(id, C);
        assertState(id, IGovernanceTypes.ProposalState.APPROVED);

        vm.prank(A);
        vm.expectRevert(IGovernanceTypes.VetoNotAllowed.selector);
        governance.cancelProposal(id, REASON);
        cancel(id, C, REASON);
        assertState(id, IGovernanceTypes.ProposalState.CANCELLED);
    }

    /// While the proposer holds its role it is no orphan: it withdraws its own,
    /// and another signer without the veto may not.
    function test_ANonOrphanStaysTheProposersToWithdraw() public {
        uint256 id = propose(D, CERTIFICATE, IGovernanceTypes.ActionType.REINSTATE, NO_REASON);
        sign(id, A);
        applyAdmin(setPolicy(A, C, IGovernanceTypes.PolicyKind.REINSTATE, policy(2, NONE, only(ROLE_C), 0)));
        assertState(id, IGovernanceTypes.ProposalState.PROPOSED);

        vm.prank(A);
        vm.expectRevert(IGovernanceTypes.VetoNotAllowed.selector);
        governance.cancelProposal(id, REASON);
        cancel(id, D, REASON);
        assertState(id, IGovernanceTypes.ProposalState.CANCELLED);
    }

    /// An approved orphan whose live keys no longer meet its policy is closed
    /// by anyone, as before.
    function test_AnApprovedOrphanWithoutALiveQuorumIsClosedByAnyone() public {
        uint256 id = propose(D, CERTIFICATE, IGovernanceTypes.ActionType.REINSTATE, NO_REASON);
        sign(id, C);
        assertState(id, IGovernanceTypes.ProposalState.APPROVED);
        applyAdmin(removeSigner(A, C, D));

        cancel(id, B, REASON);
        assertState(id, IGovernanceTypes.ProposalState.CANCELLED);
    }

    /// D opens it, A and B sign while C is required; D is removed and the
    /// requirement dropped: A and B now meet the policy, unapproved.
    function _strandedReinstatement() private returns (uint256 id) {
        id = propose(D, CERTIFICATE, IGovernanceTypes.ActionType.REINSTATE, NO_REASON);
        sign(id, A);
        sign(id, B);
        assertState(id, IGovernanceTypes.ProposalState.PROPOSED);
        applyAdmin(removeSigner(A, C, D));
        applyAdmin(setPolicy(A, C, IGovernanceTypes.PolicyKind.REINSTATE, policy(2, NONE, only(ROLE_C), 0)));
        assertState(id, IGovernanceTypes.ProposalState.PROPOSED);
        assertEq(governance.getProposal(id).rolesSignedMask, both(ROLE_A, ROLE_B), "A and B meet it");
    }

    /// C's key leaves the TI's DID: nobody may sign or veto as C.
    function _cIsUnlisted() private {
        StubDidRegistry(didRegistry).setController(TI_DID, A, true);
        StubDidRegistry(didRegistry).setController(TI_DID, B, true);
        StubDidRegistry(didRegistry).setController(TI_DID, C, false);
    }
}

pragma solidity 0.8.26;

import {GovernanceTest} from "./GovernanceTest.sol";
import {IGovernanceTypes} from "../contracts/interfaces/IGovernanceTypes.sol";
import {IRuleChanges} from "../contracts/interfaces/IRuleChanges.sol";

/// A rule change applies within the signature that completes its quorum only
/// when nothing delays it: neither ADMIN's timelock nor one held from an
/// earlier quorum. Revocations wait 0, so ADMIN may drop to 0; every role vetoes.
contract RegainedRuleChangeWaitsTest is GovernanceTest {
    IGovernanceTypes.PolicyKind internal constant ADMIN = IGovernanceTypes.PolicyKind.ADMIN;
    IGovernanceTypes.PolicyKind internal constant SUSPEND = IGovernanceTypes.PolicyKind.SUSPEND;

    uint256 internal t0;
    uint256 internal p1;

    function setUp() public override {
        super.setUp();
        governance = deploy(pilotWith(IGovernanceTypes.PolicyKind.REVOKE, policy(2, NONE, ALL, 0)));
        t0 = vm.getBlockTimestamp();
    }

    /// Audit: P1, approved under ADMIN's 24 h, lost B's signature to a
    /// rotation once ADMIN waited 0; the new B key regained its quorum and P1
    /// applied at once, before C could veto it.
    function test_ARegainedQuorumWaitsOutTheHeldTimelock() public {
        _p1LosesBUnderAnAtOnceAdmin();
        signAdmin(p1, spare);

        assertAdminState(p1, IGovernanceTypes.ProposalState.APPROVED);
        assertEq(governance.getAdminProposal(p1).executableAt, vm.getBlockTimestamp() + DAY, "24 h held");
        cancelAdmin(p1, C);
        assertAdminState(p1, IGovernanceTypes.ProposalState.CANCELLED);
    }

    /// It then applies once the held timelock ends, to the second.
    function test_ItAppliesWhenTheHeldTimelockEnds() public {
        _p1LosesBUnderAnAtOnceAdmin();
        signAdmin(p1, spare);
        uint64 executableAt = uint64(vm.getBlockTimestamp() + DAY);

        vm.warp(executableAt - 1);
        vm.prank(A);
        vm.expectRevert(abi.encodeWithSelector(IGovernanceTypes.TimelockNotElapsed.selector, executableAt));
        governance.executeAdminProposal(p1);
        vm.warp(executableAt);
        executeAdmin(p1, A);
        assertAdminState(p1, IGovernanceTypes.ProposalState.EXECUTED);
    }

    /// The quorum event names when it can apply.
    function test_TheQuorumEventNamesTheHeldTime() public {
        _p1LosesBUnderAnAtOnceAdmin();
        vm.expectEmit(address(governance));
        emit IRuleChanges.AdminQuorumReached(p1, uint64(vm.getBlockTimestamp() + DAY));
        signAdmin(p1, spare);
    }

    /// Regained after the first quorum's delay ran out, it is a new decision:
    /// the full held timelock runs again from the new signature.
    function test_ARegainedQuorumWaitsAgainAfterTheFirstDelayRanOut() public {
        _p1Approved();
        vm.warp(t0 + 50 hours);
        _bIsRotatedAtOnce();
        signAdmin(p1, spare);

        assertAdminState(p1, IGovernanceTypes.ProposalState.APPROVED);
        assertEq(governance.getAdminProposal(p1).executableAt, t0 + 74 hours);
    }

    /// Regained an hour before its lifetime ends, it stays open past it, a
    /// day beyond the held timelock, and applies when that ends.
    function test_ARegainedQuorumNearItsEndStaysOpenToApply() public {
        _p1Approved();
        uint256 end = governance.getAdminProposal(p1).expiresAt;
        vm.warp(end - 1 hours);
        _bIsRotatedAtOnce();
        signAdmin(p1, spare);
        uint64 executableAt = uint64(vm.getBlockTimestamp() + DAY);

        assertEq(governance.getAdminProposal(p1).expiresAt, executableAt + DAY, "a day to apply it");
        vm.warp(executableAt);
        executeAdmin(p1, A);
        assertAdminState(p1, IGovernanceTypes.ProposalState.EXECUTED);
    }

    /// A first quorum under ADMIN's 0 still applies at once.
    function test_AFirstQuorumUnderAnAtOnceAdminAppliesAtOnce() public {
        applyAdmin(setPolicy(A, B, ADMIN, policy(2, NONE, ALL, 0)));
        uint256 id = setPolicy(A, B, SUSPEND, policy(2, NONE, both(ROLE_A, ROLE_B), 0));
        assertAdminState(id, IGovernanceTypes.ProposalState.EXECUTED);
    }

    /// ADMIN drops to 0 (approved at t0, applied at 24 h); P1, narrowing the
    /// suspension veto to A and B, is approved at 23 h and holds 24 h, to 47 h;
    /// at 24 h A and B replace B's key at once, and P1 loses B's signature.
    function _p1LosesBUnderAnAtOnceAdmin() private {
        _p1Approved();
        _bIsRotatedAtOnce();
    }

    /// ADMIN's drop to 0 approved at t0 and applied at 24 h; P1 approved at 23 h.
    function _p1Approved() private {
        uint256 zero = setPolicy(A, B, ADMIN, policy(2, NONE, ALL, 0));
        skip(23 hours);
        p1 = setPolicy(A, B, SUSPEND, policy(2, NONE, both(ROLE_A, ROLE_B), 0));
        assertEq(governance.getAdminProposal(p1).executableAt, t0 + 47 hours);
        vm.warp(t0 + DAY);
        executeAdmin(zero, A);
    }

    /// A and B replace B's key at once: P1 loses B's signature.
    function _bIsRotatedAtOnce() private {
        uint256 rotation = replaceSigner(A, B, B, spare);
        assertAdminState(rotation, IGovernanceTypes.ProposalState.EXECUTED);
        assertEq(governance.getAdminProposal(p1).rolesSignedMask, only(ROLE_A), "B's signature lapsed");
    }
}

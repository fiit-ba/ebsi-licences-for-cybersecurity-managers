// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {InvariantBase} from "./InvariantBase.sol";
import "./World.sol";

/**
 * The handler can still carry a decision and a rule change through to the
 * end. The handler catches every revert, so inputs that the contract has
 * come to reject make a campaign pass while testing nothing: these tests
 * fail instead. TI one of the main world (config/pilot.json: 2 of 3 roles,
 * 24h on revocations and rule changes).
 *
 *   forge test --match-contract HandlerReachTest
 */
contract HandlerReachTest is InvariantBase {
    function _specs() internal view override returns (TiSpec[2] memory specs) {
        (specs[0].signers, specs[0].roles) = _signers2(k.a1, 1, k.b1, 2);
        specs[0].cosigners = _cosigner(D_SUP, 3);
        (specs[0].policies, specs[0].ttl) = _fromFile("config/pilot.json");
        (specs[1].signers, specs[1].roles) = _signers2(k.a2, 1, k.b2, 2);
        specs[1].cosigners = _cosigner(D_SUP, 3);
        (specs[1].policies, specs[1].ttl) = _fromFile("config/production.json");
    }

    /// Propose, sign, wait out the timelock and execute a revocation.
    function test_ReachesAnExecutedRevocation() public {
        handler.proposeAction(0, 0, 0, 1, bytes32(uint256(1))); // REVOKE certificate 0 of TI one
        handler.signProposal(0, 0);
        handler.warp(24); // 1 to 2 days
        handler.execute(0, 0);
        _reached("proposeAction");
        _reached("signProposal");
        _reached("execute");
        _checkAll();
    }

    /// Propose, sign, wait out the timelock and execute a policy change, then
    /// open a lifetime change.
    function test_ReachesAnExecutedRuleChange() public {
        handler.proposePolicy(0, 0, 0, 0, 0, 0, 1); // SUSPEND, a valid policy with a 1h timelock
        handler.signAdminProposal(0, 0);
        handler.executeAdminProposal(0, 0); // waits out the 24h on its own
        handler.proposeProposalTtl(0, 0, 1); // 7 days
        _reached("proposePolicy");
        _reached("signAdminProposal");
        _reached("executeAdminProposal");
        _reached("proposeProposalTtl");
        _checkAll();
    }

    function _reached(string memory action) internal view {
        assertEq(handler.successes(bytes32(bytes(action))), 1, string.concat(action, " no longer succeeds"));
    }
}

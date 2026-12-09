// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {InvariantBase} from "./InvariantBase.sol";
import {IGovernanceTypes} from "../../contracts/interfaces/IGovernanceTypes.sol";
import {Role} from "../../contracts/libraries/Roles.sol";
import "./World.sol";

/**
 * The residual the spec accepts under "Veto": a signer removal approved before
 * a decision's quorum may take a role's last key while the decision waits its
 * timelock, and that role can then no longer veto it. Found by the
 * MultiKeyInvariantsTest campaign (fuzz seed 0xd93c…21d7, 11 calls); here in
 * the pilot world, where A1 is role A's only key.
 * `invariant_NEW_vetoHeldThroughTimelock` must accept this sequence and keep
 * flagging any other way a veto is lost.
 *
 *   forge test --match-contract VetoResidualTest
 */
contract VetoResidualTest is InvariantBase {
    function _specs() internal view override returns (TiSpec[2] memory specs) {
        (specs[0].signers, specs[0].roles) = _signers2(k.a1, 1, k.b1, 2);
        specs[0].cosigners = _cosigner(D_SUP, 3);
        (specs[0].policies, specs[0].ttl) = _fromFile("config/pilot.json");
        (specs[1].signers, specs[1].roles) = _signers2(k.a2, 1, k.b2, 2);
        specs[1].cosigners = _cosigner(D_SUP, 3);
        (specs[1].policies, specs[1].ttl) = _fromFile("config/production.json");
    }

    function test_RoleEmptiedByAnEarlierRemovalLosesTheVeto() public {
        handler.proposeAction(0, 0, 0, 1, bytes32(uint256(1))); // A1 proposes to REVOKE certificate 0 of TI one
        handler.proposeRemoveSigner(0, 0, 0); // A1's removal
        handler.signAdminProposal(0, 0); // B1: the removal is approved, 24h timelock
        handler.warp(1); // minutes later
        handler.signProposal(0, 0); // B1: the revocation is approved, 24h timelock
        handler.executeAdminProposal(0, 0); // waits out the removal's timelock and applies it

        assertEq(handler.successes("executeAdminProposal"), 1, "the removal did not apply");
        assertEq(Role.unwrap(handler.mRole(0, k.a1)), 0, "A1 still holds a role");
        assertFalse(handler.modelRolesConfigured(0).contains(Role.wrap(1)), "role A still has a key");
        IGovernanceTypes.ProposalView memory p = governance.getProposal(1);
        assertEq(uint8(p.state), uint8(IGovernanceTypes.ProposalState.APPROVED), "the revocation is not approved");
        assertLt(block.timestamp, p.executableAt, "the revocation is past its timelock");
        _checkVetoHeldThroughTimelock();
        _checkTaoDoesNotDisarmVeto();
        _checkAll();
    }
}

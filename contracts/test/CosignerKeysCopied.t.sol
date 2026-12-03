pragma solidity 0.8.26;

import {Vm} from "forge-std/Test.sol";
import {IGovernanceTypes} from "../contracts/interfaces/IGovernanceTypes.sol";
import {IStatusProposals} from "../contracts/interfaces/IStatusProposals.sol";
import {Role, RoleSet} from "../contracts/libraries/Roles.sol";
import {GovernanceFixture} from "./EbsiTrustChain.t.sol";
import {GovernanceTest} from "./GovernanceTest.sol";

/// A cosigner that lists another cosigner's key in its own DID document takes
/// neither that cosigner's veto nor its signatures. Against EBSI's registries.
/// Two cosigners: NBU (role C, listed first) and an authority (role D, the
/// only veto); any 3 roles decide, with a day's timelock.
contract CosignerKeysCopiedTest is GovernanceFixture {
    string internal constant AUTHORITY = "did:ebsi:zAuthority";
    Role internal constant ROLE_D = Role.wrap(4);
    RoleSet internal constant ONLY_D = RoleSet.wrap(8);
    Vm.Wallet internal authorityKey;

    function setUp() public override {
        super.setUp();
        authorityKey = vm.createWallet("authority");
        _insertDid(AUTHORITY, authorityKey);
        IGovernanceTypes.TiSetup memory setup = _setup();
        setup.cosigners = new IGovernanceTypes.Cosigner[](2);
        setup.cosigners[0] = IGovernanceTypes.Cosigner(NBU, ROLE_C);
        setup.cosigners[1] = IGovernanceTypes.Cosigner(AUTHORITY, ROLE_D);
        for (uint256 i = 0; i < 4; i++) {
            setup.policies[i] = IGovernanceTypes.Policy(3, RoleSet.wrap(0), ONLY_D, 1 days);
        }
        _addTi(setup);
    }

    /// Audit: NBU listed D's key late in a revocation's timelock; D's veto
    /// reverted and the revocation executed.
    function test_AnEarlierCosignerListingAnothersKeyTakesNotItsVeto() public {
        uint256 id = _approvedRevocation();
        vm.warp(block.timestamp + 1 days - 10 minutes);
        _nbuCopiesTheAuthoritysKey();
        assertEq(Role.unwrap(governance.roleOf(tiId, authorityKey.addr)), Role.unwrap(ROLE_C), "the first DID's role");

        vm.prank(authorityKey.addr);
        governance.cancelProposal(id, REASON);
        assertEq(uint8(governance.getProposal(id).state), uint8(IGovernanceTypes.ProposalState.CANCELLED));
    }

    /// The same for a rule change.
    function test_AnEarlierCosignerTakesNotTheVetoOnARuleChange() public {
        uint64 ttl = governance.getTi(tiId).proposalTtl + 1 days;
        vm.prank(tiKey.addr);
        uint256 id = governance.proposeProposalTtl(tiId, ttl);
        _signAdmin(secondKey.addr, id);
        _signAdmin(nbuKey.addr, id);
        _nbuCopiesTheAuthoritysKey();

        vm.prank(authorityKey.addr);
        governance.cancelAdminProposal(id);
        assertEq(uint8(governance.getAdminProposal(id).state), uint8(IGovernanceTypes.ProposalState.CANCELLED));
    }

    /// A signature D gave before keeps counting as D.
    function test_ASignatureGivenBeforeTheCopyKeepsCounting() public {
        uint256 id = _propose(tiKey.addr, tiId, IGovernanceTypes.ActionType.REVOKE);
        _sign(authorityKey.addr, id);
        _nbuCopiesTheAuthoritysKey();
        _sign(secondKey.addr, id);

        assertEq(RoleSet.unwrap(governance.getProposal(id).rolesSignedMask), 0x0b, "A, B and D");
        assertEq(uint8(governance.getProposal(id).state), uint8(IGovernanceTypes.ProposalState.APPROVED));
    }

    /// Dropped from D's own DID, D's signature stops counting, and is not
    /// reread as NBU's although NBU lists the key.
    function test_ASignatureIsNeverRereadAsTheCopyingCosigners() public {
        uint256 id = _propose(tiKey.addr, tiId, IGovernanceTypes.ActionType.REVOKE);
        _sign(authorityKey.addr, id);
        _nbuCopiesTheAuthoritysKey();
        vm.prank(authorityKey.addr);
        didr.revokeVerificationMethod(AUTHORITY, string.concat(AUTHORITY, "#key-1"), block.timestamp);

        assertEq(RoleSet.unwrap(governance.getProposal(id).rolesSignedMask), 0x01, "A alone");
    }

    /// What is left: a copied key that signs afterwards signs in the first
    /// DID's role, and the event says so. A key only D lists signs as D.
    function test_ACopiedKeySigningAfterwardsSignsInTheFirstRole() public {
        uint256 id = _propose(tiKey.addr, tiId, IGovernanceTypes.ActionType.REVOKE);
        _nbuCopiesTheAuthoritysKey();
        vm.expectEmit(address(governance));
        emit IStatusProposals.ProposalSigned(id, authorityKey.addr, ROLE_C, RoleSet.wrap(0x05));
        _sign(authorityKey.addr, id);

        Vm.Wallet memory fresh = vm.createWallet("authority's fresh key");
        _addKey(authorityKey, AUTHORITY, "#fresh", fresh);
        _sign(fresh.addr, id);
        assertEq(RoleSet.unwrap(governance.getProposal(id).rolesSignedMask), 0x0d, "A, C and D");
    }

    /// The later cosigner cannot do it to the earlier one: NBU's key stays C,
    /// signs and counts as C.
    function test_ALaterCosignerListingAnEarliersKeyChangesNothingForIt() public {
        _addKey(authorityKey, AUTHORITY, "#copied", nbuKey);
        uint256 id = _propose(tiKey.addr, tiId, IGovernanceTypes.ActionType.REVOKE);
        _sign(nbuKey.addr, id);
        assertEq(RoleSet.unwrap(governance.getProposal(id).rolesSignedMask), 0x05, "A and C");
    }

    /// A cosigner that lists another's key lends it its own role: NBU's key,
    /// listed by D, may veto as D. D chose that.
    function test_ACosignerListingAnothersKeyLendsItItsVeto() public {
        uint256 id = _approvedRevocation();
        _addKey(authorityKey, AUTHORITY, "#lent", nbuKey);
        vm.prank(nbuKey.addr);
        governance.cancelProposal(id, REASON);
        assertEq(uint8(governance.getProposal(id).state), uint8(IGovernanceTypes.ProposalState.CANCELLED));
    }

    /// A TI key acts in its own role only: listed by D's DID too, B's key
    /// takes no veto from D.
    function test_ATiKeyACosignerListsTakesNotTheCosignersVeto() public {
        uint256 id = _approvedRevocation();
        _addKey(authorityKey, AUTHORITY, "#ti", secondKey);
        vm.prank(secondKey.addr);
        vm.expectRevert(IGovernanceTypes.VetoNotAllowed.selector);
        governance.cancelProposal(id, REASON);
    }

    /// A, B and NBU approve a revocation; only D may veto it.
    function _approvedRevocation() private returns (uint256 id) {
        id = _propose(tiKey.addr, tiId, IGovernanceTypes.ActionType.REVOKE);
        _sign(secondKey.addr, id);
        _sign(nbuKey.addr, id);
        assertEq(uint8(governance.getProposal(id).state), uint8(IGovernanceTypes.ProposalState.APPROVED));
    }

    function _nbuCopiesTheAuthoritysKey() private {
        _addKey(nbuKey, NBU, "#copied", authorityKey);
    }

    function _signAdmin(address by, uint256 id) private {
        vm.prank(by);
        governance.signAdminProposal(id);
    }
}

/// Two cosigner DIDs may share a role: a key of either holds it, the second's too.
contract CosignersSharingARoleTest is GovernanceTest {
    Role internal constant ROLE_D = Role.wrap(4);
    string internal constant FIRST = "did:ebsi:zCosignerD";
    string internal constant SECOND = "did:ebsi:zCosignerE";

    function setUp() public override {
        super.setUp();
        IGovernanceTypes.Cosigner[] memory list = new IGovernanceTypes.Cosigner[](2);
        list[0] = IGovernanceTypes.Cosigner(FIRST, ROLE_D);
        list[1] = IGovernanceTypes.Cosigner(SECOND, ROLE_D);
        vm.prank(tao);
        governance.setCosigners(TI_ID, list);
        // D may veto rule changes too.
        applyAdmin(setPolicy(A, B, IGovernanceTypes.PolicyKind.ADMIN, policy(2, NONE, RoleSet.wrap(0x0f), DAY)));
    }

    /// The second DID's key signs as D, and its signature counts.
    function test_TheSecondDidsKeyCountsInTheSharedRole() public {
        uint256 id = propose(A, CERTIFICATE, IGovernanceTypes.ActionType.REVOKE, REASON_GIVEN);
        sign(id, cosignerKey(SECOND));
        assertEq(governance.getProposal(id).rolesSignedMask, both(ROLE_A, ROLE_D), "A and D");
        assertState(id, IGovernanceTypes.ProposalState.APPROVED);
    }

    /// And it vetoes for D.
    function test_TheSecondDidsKeyVetoesForTheSharedRole() public {
        vm.prank(A);
        uint256 id = governance.proposeProposalTtl(TI_ID, pilotTtl + DAY);
        signAdmin(id, B);
        cancelAdmin(id, cosignerKey(SECOND));
        assertAdminState(id, IGovernanceTypes.ProposalState.CANCELLED);
    }

    /// One role signs once: the first DID's key may not sign after the second's.
    function test_RevertWhen_BothDidsSignForTheSharedRole() public {
        uint256 id = propose(A, CERTIFICATE, IGovernanceTypes.ActionType.REVOKE, REASON_GIVEN);
        sign(id, cosignerKey(SECOND));
        vm.prank(cosignerKey(FIRST));
        vm.expectRevert(IGovernanceTypes.RoleAlreadySigned.selector);
        governance.signProposal(id);
    }
}

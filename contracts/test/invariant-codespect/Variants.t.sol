pragma solidity 0.8.26;

import {console} from "forge-std/console.sol";
import {IGovernanceTypes} from "../../contracts/interfaces/IGovernanceTypes.sol";
import {Role, RoleSet} from "../../contracts/libraries/Roles.sol";
import {InvariantBase} from "./InvariantBase.sol";
import "./World.sol";

/// The same checks in other worlds. Each variant runs every check in one
/// campaign (`invariant_allDocumentedProperties`), plus the known findings
/// with FUZZ_KNOWN_ISSUES=true.
abstract contract AllChecks is InvariantBase {
    function invariant_allDocumentedProperties() public view {
        _checkAll();
    }

    function invariant_NEW_timelockFixedAtQuorum() public view {
        _checkTimelockFixedAtQuorum();
    }

    function invariant_NEW_signaturesKeepTheirRole() public view {
        _checkSignaturesKeepTheirRole();
    }

    function invariant_NEW_vetoHeldThroughTimelock() public view {
        _checkVetoHeldThroughTimelock();
    }

    function invariant_NEW_taoHoldsNoRoleInATi() public view {
        _checkTaoHoldsNoRole();
    }

    function invariant_NEW_specLifecycle() public view {
        _checkSuspendNowOnlyByTheTi();
        _checkQuorumStaysExecutable();
        _checkDeaccreditedRevocable();
    }

    function invariant_NEW_authorityAndAudit() public view {
        _checkRegisterOnlyByTheTi();
        _checkAuditTrail();
        _checkNoSingleRoleRuleChange();
        _checkNotBlocked();
        _checkTaoDoesNotDisarmVeto();
    }

    function invariant_KNOWN_findings() public view {
        _checkKnown(handler.K_TIMELOCK());
        _checkKnown(handler.K_STALE_REINSTATE());
        _checkKnown(handler.K_SETGOV_NO_DID());
        _checkKnown(handler.K_TRANSFER_NO_DID());
    }
}

/**
 * "A quorum counts roles, not keys": a primary and a backup key per role
 * (component 10.9), two supervisory authorities as cosigners with roles C and
 * D, and 3-of-4 policies (with two cosigned roles, the cosigners alone meet
 * no quorum). TI two names TI one's DID as a cosigner, so TI one's keys sign
 * for TI two with that role.
 */
contract MultiKeyInvariantsTest is AllChecks {
    function _specs() internal view override returns (TiSpec[2] memory specs) {
        specs[0].signers = new address[](4);
        specs[0].roles = new Role[](4);
        (specs[0].signers[0], specs[0].signers[1], specs[0].signers[2], specs[0].signers[3]) = (k.a1, k.a1b, k.b1, k.x1);
        (specs[0].roles[0], specs[0].roles[1], specs[0].roles[2], specs[0].roles[3]) =
            (Role.wrap(1), Role.wrap(1), Role.wrap(2), Role.wrap(2));
        specs[0].cosigners = new CosignerSpec[](2);
        specs[0].cosigners[0] = CosignerSpec(D_SUP, Role.wrap(3));
        specs[0].cosigners[1] = CosignerSpec(D_SUP2, Role.wrap(4));
        specs[0].policies[0] = _policy(3, 0, 0x0f, 0); // suspend
        specs[0].policies[1] = _policy(3, 0, 0x0f, 1 days); // revoke
        specs[0].policies[2] = _policy(3, 0, 0x0f, 0); // reinstate
        specs[0].policies[3] = _policy(3, 0, 0x0f, 1 days); // admin
        specs[0].ttl = 30 days;

        specs[1].signers = new address[](3);
        specs[1].roles = new Role[](3);
        (specs[1].signers[0], specs[1].signers[1], specs[1].signers[2]) = (k.a2, k.b2, k.b2b);
        (specs[1].roles[0], specs[1].roles[1], specs[1].roles[2]) = (Role.wrap(1), Role.wrap(2), Role.wrap(2));
        specs[1].cosigners = new CosignerSpec[](2);
        specs[1].cosigners[0] = CosignerSpec(D_SUP2, Role.wrap(3));
        specs[1].cosigners[1] = CosignerSpec(D_TI0, Role.wrap(4));
        specs[1].policies[0] = _policy(3, 0, 0x0f, 0);
        specs[1].policies[1] = _policy(3, 0x04, 0x04, 1 days); // revoke needs C, only C vetoes
        specs[1].policies[2] = _policy(3, 0, 0x0f, 0);
        specs[1].policies[3] = _policy(3, 0, 0x0f, 1 days); // admin covers the revocation
        specs[1].ttl = 14 days;
    }
}

/**
 * Component 10.2's alternative (spec "Policies are data", config/production.json):
 * the supervisory authority required on every permanent revocation, and here
 * also on reinstatements and rule changes. Every role may veto, as the
 * production configuration has it.
 */
contract StrictSupervisorInvariantsTest is AllChecks {
    function _specs() internal view override returns (TiSpec[2] memory specs) {
        for (uint8 t = 0; t < 2; t++) {
            (specs[t].signers, specs[t].roles) = t == 0 ? _signers2(k.a1, 1, k.b1, 2) : _signers2(k.a2, 1, k.b2, 2);
            specs[t].cosigners = _cosigner(D_SUP, 3);
            specs[t].policies[0] = _policy(2, 0, 0x07, 0); // suspend
            specs[t].policies[1] = _policy(2, 0x04, 0x07, 1 days); // revoke: C required
            specs[t].policies[2] = _policy(2, 0x04, 0x07, 0); // reinstate: C required
            specs[t].policies[3] = _policy(3, 0x04, 0x07, 1 days); // admin: everyone, C required
            specs[t].ttl = 30 days;
        }
    }
}

/**
 * The lowest bar the contract accepts: two roles everywhere (MIN_THRESHOLD),
 * no timelock, so rule changes apply with their second signature, and TI two
 * has a single key of its own, so the supervisory authority completes every
 * one of its quorums.
 */
contract MinimalQuorumInvariantsTest is AllChecks {
    function _specs() internal view override returns (TiSpec[2] memory specs) {
        (specs[0].signers, specs[0].roles) = _signers2(k.a1, 1, k.b1, 2);
        specs[0].cosigners = _cosigner(D_SUP, 3);
        specs[1].signers = new address[](1);
        specs[1].roles = new Role[](1);
        specs[1].signers[0] = k.a2;
        specs[1].roles[0] = Role.wrap(1);
        specs[1].cosigners = _cosigner(D_SUP, 3);
        for (uint8 t = 0; t < 2; t++) {
            uint8 veto = t == 0 ? 0x07 : 0x05; // TI two has no role 2
            specs[t].policies[0] = _policy(2, 0, veto, 0);
            specs[t].policies[1] = _policy(2, 0, veto, 0);
            specs[t].policies[2] = _policy(2, 0, veto, 0);
            specs[t].policies[3] = _policy(2, 0, veto, 0);
            specs[t].ttl = 7 days;
        }
    }
}

/**
 * A random valid world each time the suite runs (FOUNDRY_FUZZ_SEED fixes it):
 * a random subset of each TI's keys with random roles 1..4, the two
 * supervisory authorities as cosigners or not, on roles no TI key holds, and
 * random policies the contract accepts (`addTi`): at least two roles, more
 * than the cosigners hold, reachable, and an `admin` policy that covers the
 * others. `-vv` prints it.
 */
contract RandomConfigInvariantsTest is AllChecks {
    function _specs() internal view override returns (TiSpec[2] memory specs) {
        address[4][2] memory own = [[k.a1, k.a1b, k.b1, k.x1], [k.a2, k.b2, k.b2b, k.y1]];
        for (uint8 t = 0; t < 2; t++) {
            RoleSet present;
            RoleSet cosigned;
            uint256 mask;
            // Redrawn until two roles are present: no policy needs fewer.
            while (present.count() < 2) {
                (specs[t].signers, specs[t].roles, specs[t].cosigners, present, cosigned, mask) = _randomMembers(own[t]);
            }

            uint64[4] memory timelocks = [uint64(0), 1 hours, 1 days, 3 days];
            IGovernanceTypes.Policy memory admin = _randomPolicy(present, cosigned, 0);
            for (uint8 kind = 0; kind < 3; kind++) {
                IGovernanceTypes.Policy memory p = _randomPolicy(present, cosigned, timelocks[vm.randomUint(0, 3)]);
                specs[t].policies[kind] = p;
                // `admin` covers it: as long a timelock, and its veto and required roles may veto.
                if (p.timelock > admin.timelock) admin.timelock = p.timelock;
                admin.vetoRoleMask = RoleSet.wrap(
                    RoleSet.unwrap(admin.vetoRoleMask) | RoleSet.unwrap(p.vetoRoleMask) | RoleSet.unwrap(p.requiredRoleMask)
                );
                if (RoleSet.unwrap(p.requiredRoleMask) != 0 && admin.timelock == 0) admin.timelock = 1 hours;
            }
            specs[t].policies[3] = admin;
            specs[t].ttl = admin.timelock + 1 days + uint64(vm.randomUint(0, 29 days));
            _log(t, mask, present, specs[t]);
        }
    }

    /// A random non-empty subset of `own` with random roles, and the
    /// supervisory authorities as cosigners on roles none of them holds.
    function _randomMembers(address[4] memory own)
        internal
        view
        returns (
            address[] memory signers,
            Role[] memory roles,
            CosignerSpec[] memory cosigners,
            RoleSet present,
            RoleSet cosigned,
            uint256 mask
        )
    {
        mask = vm.randomUint(1, 15);
        uint256 n;
        for (uint256 i = 0; i < 4; i++) {
            if (mask & (1 << i) != 0) n++;
        }
        signers = new address[](n);
        roles = new Role[](n);
        uint256 j;
        for (uint256 i = 0; i < 4; i++) {
            if (mask & (1 << i) == 0) continue;
            signers[j] = own[i];
            roles[j] = Role.wrap(uint8(vm.randomUint(1, 4)));
            present = present.with(roles[j]);
            j++;
        }
        RoleSet signerRoles = present;
        uint8[2] memory dids = [D_SUP, D_SUP2];
        CosignerSpec[2] memory picked;
        uint256 c;
        for (uint256 i = 0; i < 2; i++) {
            if (vm.randomUint(0, 1) == 0) continue;
            Role role = Role.wrap(uint8(vm.randomUint(1, 4)));
            if (signerRoles.contains(role) || cosigned.contains(role)) continue; // a cosigner holds no TI key's role
            picked[c++] = CosignerSpec(dids[i], role);
            cosigned = cosigned.with(role);
            present = present.with(role);
        }
        cosigners = new CosignerSpec[](c);
        for (uint256 i = 0; i < c; i++) {
            cosigners[i] = picked[i];
        }
    }

    /// Well formed and reachable with `present`: a threshold from 2 and above
    /// the cosigners' roles up to the roles present, required roles a subset
    /// of the present ones no larger than the threshold, at least one present
    /// role that can veto.
    function _randomPolicy(RoleSet present, RoleSet cosigned, uint64 timelock)
        internal
        view
        returns (IGovernanceTypes.Policy memory p)
    {
        uint8 floor = cosigned.count() + 1 > 2 ? cosigned.count() + 1 : 2;
        p.threshold = uint8(vm.randomUint(floor, present.count()));
        uint8 required = uint8(vm.randomUint(0, 255)) & RoleSet.unwrap(present);
        while (RoleSet.wrap(required).count() > p.threshold) {
            required &= required - 1; // drop the lowest role
        }
        p.requiredRoleMask = RoleSet.wrap(required);
        uint8 veto = uint8(vm.randomUint(0, 255)) & RoleSet.unwrap(present);
        p.vetoRoleMask = RoleSet.wrap(veto == 0 ? RoleSet.unwrap(present) : veto);
        p.timelock = timelock;
    }

    function _log(uint8 t, uint256 mask, RoleSet present, TiSpec memory spec) internal pure {
        console.log("TI", t, "signer mask", mask);
        console.log("  roles present", RoleSet.unwrap(present), "ttl", spec.ttl);
        for (uint8 kind = 0; kind < 4; kind++) {
            IGovernanceTypes.Policy memory p = spec.policies[kind];
            console.log(
                string.concat(
                    "  policy ",
                    vm.toString(kind),
                    ": threshold ",
                    vm.toString(p.threshold),
                    " required ",
                    vm.toString(RoleSet.unwrap(p.requiredRoleMask)),
                    " veto ",
                    vm.toString(RoleSet.unwrap(p.vetoRoleMask)),
                    " timelock ",
                    vm.toString(p.timelock)
                )
            );
        }
    }
}

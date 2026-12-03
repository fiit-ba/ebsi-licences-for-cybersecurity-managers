pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {console} from "forge-std/console.sol";
import {UpgradeableBeacon} from "@openzeppelin/contracts/proxy/beacon/UpgradeableBeacon.sol";
import {BeaconProxy} from "@openzeppelin/contracts/proxy/beacon/BeaconProxy.sol";
import {CertificateGovernance} from "../../contracts/CertificateGovernance.sol";
import {CertificateRegistry} from "../../contracts/CertificateRegistry.sol";
import {IGovernanceTypes} from "../../contracts/interfaces/IGovernanceTypes.sol";
import {IEbsiIssuersRegistry} from "../../contracts/interfaces/IEbsiRegistries.sol";
import {PolicyRules} from "../../contracts/libraries/PolicyRules.sol";
import {Role, RoleSet} from "../../contracts/libraries/Roles.sol";
import {GovernanceConfigFile} from "../../scripts/GovernanceConfigFile.sol";
import {StubIssuersRegistry} from "../RegistryStubs.sol";
import {ControllableDidRegistry} from "./InvariantRegistries.sol";
import {GovernanceHandler, Env} from "./GovernanceHandler.sol";
import "./World.sol";

/**
 * What every invariant variant shares: the environment (EBSI registries,
 * both contracts behind beacon proxies), the handler, and every check. A
 * variant only chooses its world: the TIs' keys, cosigners, policies and
 * lifetime (`_specs`).
 *
 * The checks are internal; a variant exposes them as `invariant_*`. The main
 * variant (GovernanceInvariants.t.sol) exposes each separately; the others
 * expose them together, so every extra world costs one campaign.
 *
 * test/invariant-codespect/CLAIMS.md maps each documented claim to its check.
 */
abstract contract InvariantBase is Test, GovernanceConfigFile {
    using PolicyRules for IGovernanceTypes.Policy;

    GovernanceHandler internal handler;
    CertificateGovernance internal governance;
    CertificateRegistry internal registry;
    ControllableDidRegistry internal didr;
    StubIssuersRegistry internal issuers;
    address internal tao;
    Keys internal k;

    /// The variant's two TIs.
    function _specs() internal virtual returns (TiSpec[2] memory);

    function setUp() public virtual {
        didr = new ControllableDidRegistry();
        issuers = new StubIssuersRegistry();
        tao = makeAddr("tao");
        k = Keys(
            makeAddr("A1"),
            makeAddr("A1 backup"),
            makeAddr("B1"),
            makeAddr("X1 spare"),
            makeAddr("A2"),
            makeAddr("B2"),
            makeAddr("B2 backup"),
            makeAddr("Y1 spare"),
            makeAddr("supervisor"),
            makeAddr("supervisor key 2"),
            makeAddr("second supervisor"),
            makeAddr("outsider")
        );
        _accreditWorld();
        _keysInDidRegistry();

        UpgradeableBeacon registryBeacon = new UpgradeableBeacon(address(new CertificateRegistry()), address(this));
        UpgradeableBeacon governanceBeacon = new UpgradeableBeacon(
            address(new CertificateGovernance(address(didr), address(issuers))), address(this)
        );
        registry = CertificateRegistry(
            address(new BeaconProxy(address(registryBeacon), abi.encodeCall(CertificateRegistry.initialize, (tao))))
        );
        governance = CertificateGovernance(
            address(
                new BeaconProxy(
                    address(governanceBeacon),
                    abi.encodeCall(CertificateGovernance.initialize, (TAO_DID, address(registry)))
                )
            )
        );
        vm.prank(tao);
        registry.setGovernance(address(governance));

        TiSpec[2] memory specs = _specs();
        for (uint8 t = 0; t < 2; t++) {
            IGovernanceTypes.Cosigner[] memory cosigners = new IGovernanceTypes.Cosigner[](specs[t].cosigners.length);
            for (uint256 i = 0; i < cosigners.length; i++) {
                cosigners[i] = IGovernanceTypes.Cosigner(didName(specs[t].cosigners[i].did), specs[t].cosigners[i].role);
            }
            vm.prank(tao);
            governance.addTi(
                IGovernanceTypes.TiSetup(
                    didName(t),
                    TI_ATTRIBUTE_0,
                    specs[t].signers,
                    specs[t].roles,
                    cosigners,
                    specs[t].policies,
                    specs[t].ttl,
                    uint64(block.timestamp) + 3650 days // fix c7c4224
                )
            );
        }

        Env memory env;
        env.governance = governance;
        env.registry = registry;
        env.didr = didr;
        env.issuers = issuers;
        env.governanceBeacon = governanceBeacon;
        env.registryBeacon = registryBeacon;
        env.tao = tao;
        env.keys = _keyList();
        env.governanceImplementations = new address[](2);
        env.registryImplementations = new address[](2);
        for (uint256 i = 0; i < 2; i++) {
            env.governanceImplementations[i] = address(new CertificateGovernance(address(didr), address(issuers)));
            env.registryImplementations[i] = address(new CertificateRegistry());
        }
        handler = new GovernanceHandler(env, specs);
        governanceBeacon.transferOwnership(address(handler));
        registryBeacon.transferOwnership(address(handler));

        targetContract(address(handler));
        targetSelector(FuzzSelector({addr: address(handler), selectors: _selectors()}));
    }

    function _accreditWorld() private {
        issuers.accredit(ROOT_DID, ROOT_ATTRIBUTE, IEbsiIssuersRegistry.IssuerType.RootTAO, ROOT_DID, bytes32(0));
        issuers.accredit(TAO_DID, TAO_ATTRIBUTE, IEbsiIssuersRegistry.IssuerType.TAO, ROOT_DID, ROOT_ATTRIBUTE);
        issuers.accredit(
            OTHER_TAO_DID, OTHER_TAO_ATTRIBUTE, IEbsiIssuersRegistry.IssuerType.TAO, ROOT_DID, ROOT_ATTRIBUTE
        );
        for (uint8 t = 0; t < 2; t++) {
            issuers.accredit(didName(t), TI_ATTRIBUTE_0, IEbsiIssuersRegistry.IssuerType.TI, TAO_DID, TAO_ATTRIBUTE);
        }
    }

    function _keysInDidRegistry() private {
        didr.set(TAO_DID, tao, true);
        didr.set(didName(D_TI0), k.a1, true);
        didr.set(didName(D_TI0), k.a1b, true);
        didr.set(didName(D_TI0), k.b1, true);
        didr.set(didName(D_TI0), k.x1, true);
        didr.set(didName(D_TI1), k.a2, true);
        didr.set(didName(D_TI1), k.b2, true);
        didr.set(didName(D_TI1), k.b2b, true);
        didr.set(didName(D_TI1), k.y1, true);
        didr.set(didName(D_SUP), k.s1, true);
        didr.set(didName(D_SUP), k.s1b, true);
        didr.set(didName(D_SUP2), k.s2, true);
    }

    function _keyList() internal view returns (address[] memory list) {
        list = new address[](12);
        (list[0], list[1], list[2], list[3]) = (k.a1, k.a1b, k.b1, k.x1);
        (list[4], list[5], list[6], list[7]) = (k.a2, k.b2, k.b2b, k.y1);
        (list[8], list[9], list[10], list[11]) = (k.s1, k.s1b, k.s2, k.outsider);
    }

    /// Every action, with extra weight on the path to an executed decision.
    function _selectors() internal pure returns (bytes4[] memory s) {
        s = new bytes4[](44);
        (s[0], s[1]) = (GovernanceHandler.registerCertificate.selector, GovernanceHandler.registerCertificate.selector);
        (s[2], s[3]) = (GovernanceHandler.suspendNow.selector, GovernanceHandler.proposeAction.selector);
        (s[4], s[5]) = (GovernanceHandler.proposeAction.selector, GovernanceHandler.proposeAction.selector);
        (s[6], s[7]) = (GovernanceHandler.signProposal.selector, GovernanceHandler.signProposal.selector);
        (s[8], s[9]) = (GovernanceHandler.signProposal.selector, GovernanceHandler.execute.selector);
        (s[10], s[11]) = (GovernanceHandler.execute.selector, GovernanceHandler.execute.selector);
        (s[12], s[13]) = (GovernanceHandler.cancelProposal.selector, GovernanceHandler.expireProposal.selector);
        (s[14], s[15]) = (GovernanceHandler.auditReason.selector, GovernanceHandler.proposeAddSigner.selector);
        (s[16], s[17]) = (GovernanceHandler.proposeRemoveSigner.selector, GovernanceHandler.proposeReplaceSigner.selector);
        (s[18], s[19]) = (GovernanceHandler.proposePolicy.selector, GovernanceHandler.proposeProposalTtl.selector);
        (s[20], s[21]) = (GovernanceHandler.signAdminProposal.selector, GovernanceHandler.signAdminProposal.selector);
        (s[22], s[23]) = (GovernanceHandler.executeAdminProposal.selector, GovernanceHandler.executeAdminProposal.selector);
        (s[24], s[25]) = (GovernanceHandler.cancelAdminProposal.selector, GovernanceHandler.expireAdminProposal.selector);
        (s[26], s[27]) = (GovernanceHandler.taoSetCosigners.selector, GovernanceHandler.taoSetTiAttribute.selector);
        (s[28], s[29]) = (GovernanceHandler.taoRepoint.selector, GovernanceHandler.taoForbidden.selector);
        (s[30], s[31]) = (GovernanceHandler.attackTaoFunctions.selector, GovernanceHandler.attackApplyExecuted.selector);
        (s[32], s[33]) = (GovernanceHandler.toggleAccreditation.selector, GovernanceHandler.toggleDidKey.selector);
        (s[34], s[35]) = (GovernanceHandler.warp.selector, GovernanceHandler.warp.selector);
        (s[36], s[37]) = (GovernanceHandler.warp.selector, GovernanceHandler.upgradeBeacons.selector);
        (s[38], s[39]) = (GovernanceHandler.suspendNow.selector, GovernanceHandler.registerCertificate.selector);
        (s[40], s[41]) = (GovernanceHandler.expireDidKey.selector, GovernanceHandler.expireDidKey.selector);
        (s[42], s[43]) = (GovernanceHandler.taoAddTi.selector, GovernanceHandler.taoAddTi.selector);
    }

    // =======================================================================
    // Spec helpers for variants
    // =======================================================================

    function _policy(uint8 threshold, uint8 required, uint8 veto, uint64 timelock)
        internal
        pure
        returns (IGovernanceTypes.Policy memory)
    {
        return IGovernanceTypes.Policy(threshold, RoleSet.wrap(required), RoleSet.wrap(veto), timelock);
    }

    function _signers2(address a, uint8 ra, address b, uint8 rb)
        internal
        pure
        returns (address[] memory s, Role[] memory r)
    {
        s = new address[](2);
        r = new Role[](2);
        (s[0], s[1]) = (a, b);
        (r[0], r[1]) = (Role.wrap(ra), Role.wrap(rb));
    }

    function _cosigner(uint8 did, uint8 role) internal pure returns (CosignerSpec[] memory list) {
        list = new CosignerSpec[](1);
        list[0] = CosignerSpec(did, Role.wrap(role));
    }

    function _fromFile(string memory file) internal view returns (IGovernanceTypes.Policy[4] memory p, uint64 ttl) {
        (p, ttl) = _readConfig(file);
    }

    // =======================================================================
    // Checks
    // =======================================================================

    function _clean(bytes32 category) internal view {
        assertEq(handler.violationCount(category), 0, handler.violation(category));
    }

    /// Standings change only through registration, suspendNow and executed
    /// proposals, to the value each implies; REVOKED is terminal; a record's
    /// issuer, validity, hash and registeredAt never change, changedAt marks
    /// each change.
    function _checkRecords() internal view {
        _clean(handler.V_UNEXPECTED_STANDING());
        _clean(handler.V_REVOKED_CHANGED());
        _clean(handler.V_RECORD_MUTATED());
    }

    /// Only governance writes standings; only the TAO acts as the TAO and
    /// only the owner repoints the registry; nobody renounces ownership,
    /// initializes again or sets a TI up twice; the EBSI registries and the
    /// TAO's DID never move, upgrades included.
    function _checkAccess() internal view {
        _clean(handler.V_OUTSIDER());
        _clean(handler.V_UPGRADE());
        assertEq(registry.governance(), address(governance), "registry repointed");
        assertEq(governance.certificateRegistry(), address(registry), "governance repointed");
        assertEq(registry.owner(), address(0), "the registry regained an owner after the link (fix 0ace95e)");
        assertEq(governance.didRegistry(), address(didr), "DID Registry moved");
        assertEq(governance.issuersRegistry(), address(issuers), "Trusted Issuers Registry moved");
        assertEq(governance.taoDid(), TAO_DID, "taoDid moved");
    }

    /// Nothing succeeds that the documents forbid, and everything they allow
    /// succeeds (registration, suspension, proposals, signatures, execution,
    /// vetoes, expiry, rule changes at quorum, TAO powers).
    function _checkModelAgreement() internal view {
        _clean(handler.V_UNAUTHORISED());
        _clean(handler.V_LIVENESS());
    }

    /// `roleOf` follows the DID Registry live, own keys never fall back to a
    /// cosigner role, cosigners sign with any key of their DID, retired keys
    /// never return.
    function _checkRoles() internal view {
        _clean(handler.V_RETIRED());
        address[] memory list = handler.keys();
        for (uint8 t = 0; t < handler.nTi(); t++) {
            bytes32 ti = handler.tiId(t);
            IGovernanceTypes.TiView memory config = governance.getTi(ti);
            for (uint256 i = 0; i < list.length; i++) {
                assertEq(
                    Role.unwrap(governance.roleOf(ti, list[i])),
                    Role.unwrap(handler.modelRole(t, list[i])),
                    "roleOf differs from the model"
                );
                if (!handler.mRetired(t, list[i])) continue;
                assertTrue(governance.retired(ti, list[i]), "retired flag");
                for (uint256 j = 0; j < config.signers.length; j++) {
                    assertTrue(config.signers[j] != list[i], "a retired key is in the signer list");
                }
            }
            assertEq(
                Role.unwrap(governance.roleOf(ti, tao)), Role.unwrap(handler.modelRole(t, tao)), "the TAO's key's role"
            );
        }
    }

    /// Each TI's configuration is what its own quorum and the TAO made it
    /// (signers, roles, cosigners, policies, lifetime, attribute, version),
    /// and stays satisfiable: unique signers with roles 1..8, every policy
    /// well formed and reachable with a role that can veto, timelocks and
    /// lifetime within bounds.
    function _checkConfiguration() internal view {
        _clean(handler.V_CONFIG());
        for (uint8 t = 0; t < handler.nTi(); t++) {
            IGovernanceTypes.TiView memory config = governance.getTi(handler.tiId(t));
            assertEq(config.did, handler.tiDid(t), "did");
            assertEq(config.attributeId, handler.mTiAttr(t) == 0 ? TI_ATTRIBUTE_0 : TI_ATTRIBUTE_1, "attributeId");
            assertEq(config.version, handler.mVersion(t), "version counts rule changes and TAO changes");
            assertEq(config.proposalTtl, handler.mTtl(t), "proposal lifetime");

            RoleSet present;
            for (uint256 i = 0; i < config.signers.length; i++) {
                for (uint256 j = 0; j < i; j++) {
                    assertTrue(config.signers[i] != config.signers[j], "duplicate signer");
                }
                uint8 r = Role.unwrap(config.roles[i]);
                assertTrue(r >= 1 && r <= 8, "role out of range");
                assertEq(r, Role.unwrap(handler.mRole(t, config.signers[i])), "stored role differs from the model");
                // Fix 80571be: present only while the TI's DID lists the key.
                if (handler.didr().controls(handler.tiDid(t), config.signers[i])) present = present.with(config.roles[i]);
            }
            CosignerSpec[] memory cos = handler.modelCosigners(t);
            assertEq(config.cosigners.length, cos.length, "cosigners");
            for (uint256 i = 0; i < cos.length; i++) {
                assertEq(config.cosigners[i].did, didName(cos[i].did), "cosigner DID");
                assertEq(Role.unwrap(config.cosigners[i].role), Role.unwrap(cos[i].role), "cosigner role");
                assertTrue(keccak256(bytes(config.cosigners[i].did)) != keccak256(bytes(config.did)), "TI cosigns itself");
                present = present.with(cos[i].role);
            }
            assertEq(RoleSet.unwrap(config.rolesPresentMask), RoleSet.unwrap(present), "rolesPresentMask");
            assertEq(RoleSet.unwrap(handler.modelRolesPresent(t)), RoleSet.unwrap(present), "roles present (model)");

            uint64 longest;
            for (uint8 kind = 0; kind < 4; kind++) {
                IGovernanceTypes.Policy memory p = config.policies[kind];
                IGovernanceTypes.Policy memory m = handler.modelPolicy(t, kind);
                assertTrue(
                    p.threshold == m.threshold && RoleSet.unwrap(p.requiredRoleMask) == RoleSet.unwrap(m.requiredRoleMask)
                        && RoleSet.unwrap(p.vetoRoleMask) == RoleSet.unwrap(m.vetoRoleMask) && p.timelock == m.timelock,
                    "a policy changed other than by the TI's quorum"
                );
                // Judged on the configured roles: a key lapsing in the DID Registry is no applied change.
                assertTrue(p.wellFormed(handler.modelRolesConfigured(t)), "a policy is unsatisfiable or has no role that can veto");
                assertLe(p.timelock, uint64(90 days), "timelock bound");
                if (p.timelock > longest) longest = p.timelock;
            }
            assertLe(config.proposalTtl, uint64(365 days), "lifetime upper bound");
            assertGe(config.proposalTtl, longest + uint64(1 days), "lifetime leaves no signing window");
        }
    }

    /// Ballots: one open proposal per certificate and openProposalFor names
    /// it; terminal states final; expiry exactly at the lifetime fixed at
    /// opening; the proposer's call is its signature; quorumReachedAt moves
    /// only when a signature (re)gains the quorum; executableAt and
    /// rolesSignedMask agree; ids sequential.
    function _checkBallots() internal view {
        _clean(handler.V_TERMINAL());
        _clean(handler.V_BALLOT_INTEGRITY());
        _clean(handler.V_EXPIRY());
        _clean(handler.V_QUORUM_CLOCK());
        _clean(handler.V_BALLOT_VIEW());
        _clean(handler.V_COUNTER());
        assertEq(governance.proposalCount(), handler.gProposalCount(), "proposalCount");
        assertEq(governance.adminProposalCount(), handler.gAdminCount(), "adminProposalCount");
        uint256 n = governance.proposalCount();
        for (uint256 id = 1; id <= n; id++) {
            IGovernanceTypes.ProposalState s = governance.getProposal(id).state;
            if (s != IGovernanceTypes.ProposalState.PROPOSED && s != IGovernanceTypes.ProposalState.APPROVED) continue;
            assertEq(governance.openProposalFor(governance.getProposal(id).statusKey), id, "openProposalFor");
        }
    }

    /// Events as the sequence diagrams draw them; audit verification
    /// (component 10.7) as the README describes it.
    function _checkEventsAndAudit() internal view {
        _clean(handler.V_EVENTS());
        _clean(handler.V_AUDIT());
        _clean(handler.V_HISTORY());
        uint256 n = governance.proposalCount();
        for (uint256 id = 1; id <= n; id++) {
            IGovernanceTypes.ProposalView memory p = governance.getProposal(id);
            assertEq(
                keccak256(bytes(registry.certificateStatus(p.statusKey).issuerDid)),
                p.tiId,
                "a proposal names a record of another TI"
            );
        }
    }

    /// Properties the design implies but the documents never state; any
    /// failure here is a candidate new finding.
    function _checkTaoHoldsNoRole() internal view {
        _clean(handler.N_TAO_SIGNER());
    }

    function _checkTimelockFixedAtQuorum() internal view {
        _clean(handler.N_TIMELOCK_SHORTENED());
    }

    function _checkSignaturesKeepTheirRole() internal view {
        _clean(handler.N_SIGNATURE_REINTERPRETED());
    }

    function _checkVetoHeldThroughTimelock() internal view {
        _clean(handler.N_VETO_SHRUNK());
    }

    function _checkSuspendNowOnlyByTheTi() internal view {
        _clean(handler.N_SUSPEND_NOT_BY_TI());
    }

    function _checkQuorumStaysExecutable() internal view {
        _clean(handler.N_QUORUM_UNEXECUTABLE());
    }

    function _checkDeaccreditedRevocable() internal view {
        _clean(handler.N_DEACCREDITED_UNREVOCABLE());
    }

    function _checkRegisterOnlyByTheTi() internal view {
        _clean(handler.N_REGISTER_NOT_BY_TI());
    }

    function _checkAuditTrail() internal view {
        _clean(handler.N_AUDIT_TRAIL());
    }

    function _checkNoSingleRoleRuleChange() internal view {
        _clean(handler.N_SINGLE_ADMIN());
    }

    function _checkNotBlocked() internal view {
        _clean(handler.N_BLOCKED());
    }

    function _checkTaoDoesNotDisarmVeto() internal view {
        _clean(handler.N_TAO_DISARMS_VETO());
    }

    /// Fix fb2ac25, read from the contract: no cosigner holds a role a TI key
    /// holds, and the keys that are not the TI's (cosigners', the TAO's, any
    /// other) together never meet any of the TI's thresholds.
    function _checkCosignersApart() internal view {
        address[] memory keys = handler.keys();
        for (uint8 t = 0; t < handler.nTi(); t++) {
            bytes32 ti = handler.tiId(t);
            IGovernanceTypes.TiView memory c = governance.getTi(ti);
            RoleSet signerRoles;
            for (uint256 i = 0; i < c.roles.length; i++) {
                signerRoles = signerRoles.with(c.roles[i]);
            }
            RoleSet cosigned;
            for (uint256 i = 0; i < c.cosigners.length; i++) {
                cosigned = cosigned.with(c.cosigners[i].role);
            }
            assertFalse(signerRoles.intersects(cosigned), "a cosigner holds a TI key's role");
            RoleSet outside;
            for (uint256 i = 0; i < keys.length; i++) {
                if (didr.controls(c.did, keys[i])) continue;
                outside = outside.with(governance.roleOf(ti, keys[i]));
            }
            if (didr.controls(c.did, tao) == false) outside = outside.with(governance.roleOf(ti, tao));
            for (uint8 kind = 0; kind < 4; kind++) {
                assertLt(outside.count(), c.policies[kind].threshold, "keys outside the TI meet a threshold alone");
            }
        }
    }

    // ---- Documented claims (README/SPECIFICATION at c7c4224) ----

    /// README "No single key decides": every policy needs MIN_THRESHOLD roles.
    function _checkNoSingleKeyDecides() internal view {
        for (uint8 t = 0; t < handler.nTi(); t++) {
            IGovernanceTypes.TiView memory c = governance.getTi(handler.tiId(t));
            for (uint8 kind = 0; kind < 4; kind++) {
                assertGe(c.policies[kind].threshold, 2, "a policy below MIN_THRESHOLD");
            }
        }
    }

    /// README/spec 10.4 "Rule changes are at least as strict as the decisions
    /// they govern": ADMIN waits as long and vetoes with every role they do.
    function _checkRuleChangesAtLeastAsStrict() internal view {
        for (uint8 t = 0; t < handler.nTi(); t++) {
            IGovernanceTypes.TiView memory c = governance.getTi(handler.tiId(t));
            IGovernanceTypes.Policy memory admin = c.policies[3];
            for (uint8 kind = 0; kind < 3; kind++) {
                assertGe(admin.timelock, c.policies[kind].timelock, "ADMIN waits less than a decision it governs");
                assertTrue(admin.vetoRoleMask.includesAll(c.policies[kind].vetoRoleMask), "ADMIN lacks a decision's veto role");
                // Fix 653d9d1: a required role vetoes rule changes, and has a timelock to use it.
                assertTrue(admin.vetoRoleMask.includesAll(c.policies[kind].requiredRoleMask), "ADMIN lacks a required role's veto");
                if (RoleSet.unwrap(c.policies[kind].requiredRoleMask) != 0) assertGt(admin.timelock, 0, "a required role has no time to veto");
            }
        }
    }

    /// Spec "The issuer must be accredited now": effectiveStatus is the record,
    /// ACCREDITED by isActiveTi and before accreditedUntil, and valid only for
    /// VALID + ACCREDITED + within the record's dates.
    function _checkEffectiveStatus() internal view {
        for (uint8 t = 0; t < handler.nTi(); t++) {
            bool accredited = governance.isAccredited(handler.tiId(t));
            assertEq(accredited, handler.modelAccredited(t), "isAccredited differs from TIR + accreditedUntil");
            for (uint256 i = 0; i < handler.N_IDS(); i++) {
                bytes32 key = handler.certKey(t, i);
                IGovernanceTypes.EffectiveStatus memory e = registry.effectiveStatus(key);
                IGovernanceTypes.Certificate memory rec = registry.certificateStatus(key);
                assertEq(uint8(e.record.standing), uint8(rec.standing), "effectiveStatus is not the raw record");
                if (rec.standing == IGovernanceTypes.Standing.NONE) {
                    assertEq(uint8(e.issuer), uint8(IGovernanceTypes.Accreditation.UNKNOWN), "no record, issuer not UNKNOWN");
                    assertFalse(e.valid, "no record, yet valid");
                    continue;
                }
                IGovernanceTypes.Accreditation want =
                    accredited ? IGovernanceTypes.Accreditation.ACCREDITED : IGovernanceTypes.Accreditation.NOT_ACCREDITED;
                assertEq(uint8(e.issuer), uint8(want), "issuer accreditation");
                bool inDates = block.timestamp >= rec.validFrom && (rec.validUntil == 0 || block.timestamp < rec.validUntil);
                assertEq(
                    e.valid, rec.standing == IGovernanceTypes.Standing.VALID && accredited && inDates, "valid breaks its rule"
                );
            }
        }
    }

    /// README "An approval can always be carried out": an open approved proposal
    /// stays open a day past executableAt, up to MAX_PROPOSAL_TTL from opening.
    function _checkApprovalCanBeCarriedOut() internal view {
        uint64 window = uint64(1 days);
        uint64 cap = uint64(365 days);
        for (uint256 id = 1; id <= handler.gProposalCount(); id++) {
            IGovernanceTypes.ProposalView memory p = governance.getProposal(id);
            if (p.state != IGovernanceTypes.ProposalState.APPROVED) continue;
            uint64 need = p.executableAt + window < p.proposedAt + cap ? p.executableAt + window : p.proposedAt + cap;
            assertGe(p.expiresAt, need, "an approval closes before it can be carried out");
        }
        for (uint256 id = 1; id <= handler.gAdminCount(); id++) {
            IGovernanceTypes.AdminProposalView memory p = governance.getAdminProposal(id);
            if (p.state != IGovernanceTypes.ProposalState.APPROVED) continue;
            uint64 need = p.executableAt + window < p.proposedAt + cap ? p.executableAt + window : p.proposedAt + cap;
            assertGe(p.expiresAt, need, "a rule change's approval closes before it can be carried out");
        }
    }

    /// Spec 10.4 "Proposal lifetime": it neither revives an expired proposal.
    function _checkExpiredStaysExpired() internal view {
        _clean(handler.D_EXPIRED_REVIVED());
    }

    /// README "Bounds": once approved a proposal stays open past executableAt,
    /// "and never more than MAX_PROPOSAL_TTL after it opened".
    function _checkLifetimeCap() internal view {
        uint64 cap = uint64(365 days);
        for (uint256 id = 1; id <= handler.gProposalCount(); id++) {
            IGovernanceTypes.ProposalView memory v = governance.getProposal(id);
            if (v.expiresAt != 0) assertLe(v.expiresAt, v.proposedAt + cap, "a proposal open past MAX_PROPOSAL_TTL");
        }
        for (uint256 id = 1; id <= handler.gAdminCount(); id++) {
            IGovernanceTypes.AdminProposalView memory v = governance.getAdminProposal(id);
            if (v.expiresAt != 0) assertLe(v.expiresAt, v.proposedAt + cap, "a rule change open past MAX_PROPOSAL_TTL");
        }
    }

    /// README "Reasons": suspension and revocation require a non-zero reasonHash.
    function _checkReasons() internal view {
        for (uint256 id = 1; id <= handler.gProposalCount(); id++) {
            IGovernanceTypes.ProposalView memory v = governance.getProposal(id);
            if (v.actionType != IGovernanceTypes.ActionType.REINSTATE) {
                assertTrue(v.reasonHash != bytes32(0), "a suspension or revocation without a reason");
            }
        }
    }

    /// README "Registration": the statusKey is computed on chain from issuerDid
    /// and certificateIdHash, here by the documented formula, not by Hashes.
    function _checkStatusKeys() internal view {
        for (uint8 t = 0; t < handler.nTi(); t++) {
            string memory did = handler.tiDid(t);
            for (uint256 i = 0; i < handler.N_IDS(); i++) {
                bytes32 key = handler.certKey(t, i);
                IGovernanceTypes.Certificate memory rec = registry.certificateStatus(key);
                if (rec.standing == IGovernanceTypes.Standing.NONE) continue;
                assertEq(keccak256(bytes(rec.issuerDid)), keccak256(bytes(did)), "a record under another TI's DID");
                assertEq(
                    key, sha256(abi.encode("PLR-CERTIFICATE-V4", did, handler.idHashOf(i))), "statusKey is not the formula"
                );
            }
        }
    }

    /// README "Storage": each module keeps its state in its own ERC-7201
    /// namespace plr.storage.<Module>; read back at the slot computed here.
    function _checkStorageNamespaces() internal view {
        assertEq(
            vm.load(address(registry), _erc7201("plr.storage.CertificateRegistry")),
            bytes32(uint256(uint160(address(governance)))),
            "CertificateRegistry namespace"
        );
        bytes32 sp = _erc7201("plr.storage.StatusProposals");
        assertEq(vm.load(address(governance), sp), bytes32(uint256(uint160(address(registry)))), "StatusProposals namespace");
        assertEq(uint256(vm.load(address(governance), bytes32(uint256(sp) + 1))), governance.proposalCount(), "proposal count slot");
        assertEq(
            uint256(vm.load(address(governance), _erc7201("plr.storage.RuleChanges"))),
            governance.adminProposalCount(),
            "RuleChanges namespace"
        );
        assertEq(
            vm.load(address(governance), _erc7201("plr.storage.TiAccreditation")), _shortString(TAO_DID), "TiAccreditation namespace"
        );
        bytes32 tc = _erc7201("plr.storage.TiConfiguration");
        for (uint8 t = 0; t < handler.nTi(); t++) {
            bytes32 tiSlot = keccak256(abi.encode(handler.tiId(t), tc));
            assertEq(vm.load(address(governance), tiSlot), _shortString(handler.tiDid(t)), "TiConfiguration namespace");
        }
    }

    function _erc7201(string memory id) internal pure returns (bytes32) {
        return keccak256(abi.encode(uint256(keccak256(bytes(id))) - 1)) & ~bytes32(uint256(0xff));
    }

    /// A string under 32 bytes is stored in place, with its length * 2 in the last byte.
    function _shortString(string memory s) internal pure returns (bytes32) {
        bytes memory b = bytes(s);
        require(b.length < 32, "not a short string");
        return bytes32(b) | bytes32(b.length * 2);
    }

    function _checkAll() internal view {
        _checkRecords();
        _checkAccess();
        _checkModelAgreement();
        _checkRoles();
        _checkConfiguration();
        _checkBallots();
        _checkEventsAndAudit();
    }

    /// The audit findings `K_*` of the model; asserted only with FUZZ_KNOWN_ISSUES=true.
    function _checkKnown(bytes32 category) internal view {
        if (!vm.envOr("FUZZ_KNOWN_ISSUES", false)) return;
        // FUZZ_KNOWN_ONLY=<category> fuzzes one finding on its own, e.g.
        // known:transferOwnership-no-did.
        string memory only = vm.envOr("FUZZ_KNOWN_ONLY", string(""));
        if (bytes(only).length != 0 && bytes32(bytes(only)) != category) return;
        _clean(category);
    }

    /// How often each action ran and succeeded (`-vv`).
    function afterInvariant() public view {
        string[30] memory names = [
            "registerCertificate", "suspendNow", "proposeAction", "signProposal", "execute", "cancelProposal",
            "expireProposal", "auditReason", "proposeAddSigner", "proposeRemoveSigner", "proposeReplaceSigner",
            "proposePolicy", "proposeProposalTtl", "signAdminProposal", "executeAdminProposal", "cancelAdminProposal",
            "expireAdminProposal", "taoSetCosigners", "taoSetTiAttribute", "taoRepoint", "taoForbidden",
            "attackTaoFunctions", "attackApplyExecuted", "toggleAccreditation", "toggleDidKey", "warp",
            "upgradeBeacons", "taoAddTi", "expireDidKey", ""
        ];
        for (uint256 i = 0; i < 29; i++) {
            bytes32 key = bytes32(bytes(names[i]));
            console.log(
                string.concat(names[i], ": ", vm.toString(handler.successes(key)), " / ", vm.toString(handler.calls(key)))
            );
        }
    }
}

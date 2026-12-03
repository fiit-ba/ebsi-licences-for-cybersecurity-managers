pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {UpgradeableBeacon} from "@openzeppelin/contracts/proxy/beacon/UpgradeableBeacon.sol";
import {BeaconProxy} from "@openzeppelin/contracts/proxy/beacon/BeaconProxy.sol";
import {IERC165} from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import {CertificateGovernance} from "../../contracts/CertificateGovernance.sol";
import {CertificateRegistry} from "../../contracts/CertificateRegistry.sol";
import {IGovernanceTypes} from "../../contracts/interfaces/IGovernanceTypes.sol";
import {IEbsiIssuersRegistry} from "../../contracts/interfaces/IEbsiRegistries.sol";
import {Hashes} from "../../contracts/libraries/Hashes.sol";
import {PolicyRules} from "../../contracts/libraries/PolicyRules.sol";
import {Role, RoleSet} from "../../contracts/libraries/Roles.sol";
import {StubIssuersRegistry} from "../RegistryStubs.sol";
import {ControllableDidRegistry} from "./InvariantRegistries.sol";

/// Exposes the internal library functions to the fuzzer.
contract LibraryHarness {
    using PolicyRules for IGovernanceTypes.Policy;

    function meets(IGovernanceTypes.Policy memory p, uint8 signed) external pure returns (bool) {
        return p.meets(RoleSet.wrap(signed));
    }

    function reachable(IGovernanceTypes.Policy memory p, uint8 present) external pure returns (bool) {
        return p.reachable(RoleSet.wrap(present));
    }

    function wellFormed(IGovernanceTypes.Policy memory p, uint8 present) external pure returns (bool) {
        return p.wellFormed(RoleSet.wrap(present));
    }
}

/**
 * Stateless property fuzzing of what the documents state about the pure
 * parts: role sets, policies, hashes and their domain separation, the audit
 * helpers, the trust-chain walk, and the factory interface.
 */
contract PropertyFuzzTest is Test {
    LibraryHarness internal lib;
    CertificateGovernance internal governance;
    CertificateRegistry internal registry;
    StubIssuersRegistry internal issuers;

    string internal constant TAO = "did:ebsi:zTao";

    function setUp() public {
        lib = new LibraryHarness();
        issuers = new StubIssuersRegistry();
        ControllableDidRegistry didr = new ControllableDidRegistry();
        registry = CertificateRegistry(
            address(
                new BeaconProxy(
                    address(new UpgradeableBeacon(address(new CertificateRegistry()), address(this))),
                    abi.encodeCall(CertificateRegistry.initialize, (address(this)))
                )
            )
        );
        governance = CertificateGovernance(
            address(
                new BeaconProxy(
                    address(
                        new UpgradeableBeacon(
                            address(new CertificateGovernance(address(didr), address(issuers))), address(this)
                        )
                    ),
                    abi.encodeCall(CertificateGovernance.initialize, (TAO, address(registry)))
                )
            )
        );
    }

    // -----------------------------------------------------------------------
    // Roles: "one bit per role, bit 0 for role 1"; 0 is no role
    // -----------------------------------------------------------------------

    function testFuzz_RoleSetBits(uint8 set, uint8 r) public pure {
        Role role = Role.wrap(r);
        RoleSet s = RoleSet.wrap(set);
        if (r == 0 || r > 8) {
            assertFalse(s.contains(role), "role 0 or > 8 is in no set");
            if (r == 0) assertEq(RoleSet.unwrap(role.toSet()), 0, "role 0 is the empty set");
            return;
        }
        assertEq(RoleSet.unwrap(role.toSet()), uint8(1) << (r - 1), "bit r-1");
        assertEq(s.contains(role), set & (uint8(1) << (r - 1)) != 0, "contains");
        assertTrue(s.with(role).contains(role), "with adds");
        assertEq(RoleSet.unwrap(s.with(role)), set | (uint8(1) << (r - 1)), "with is a bit-or");
    }

    function testFuzz_RoleSetAlgebra(uint8 a, uint8 b) public pure {
        RoleSet x = RoleSet.wrap(a);
        RoleSet y = RoleSet.wrap(b);
        uint8 pop;
        for (uint8 v = a; v != 0; v >>= 1) {
            pop += v & 1;
        }
        assertEq(x.count(), pop, "count is the popcount");
        assertEq(x.includesAll(y), a & b == b, "includesAll");
        assertEq(x.intersects(y), a & b != 0, "intersects");
    }

    // -----------------------------------------------------------------------
    // Policies: "threshold (roles that must sign), requiredRoleMask (roles that
    // must be among them), vetoRoleMask (... at least one must hold a key or a
    // cosigner)"; "a quorum counts roles, not keys"
    // -----------------------------------------------------------------------

    function testFuzz_PolicySemantics(uint8 threshold, uint8 required, uint8 veto, uint8 signed, uint8 present)
        public
        view
    {
        IGovernanceTypes.Policy memory p =
            IGovernanceTypes.Policy(threshold, RoleSet.wrap(required), RoleSet.wrap(veto), 0);
        bool meets = RoleSet.wrap(signed).count() >= threshold && signed & required == required;
        assertEq(lib.meets(p, signed), meets, "meets");
        bool reachable =
            RoleSet.wrap(present).count() >= threshold && present & required == required && present & veto != 0;
        assertEq(lib.reachable(p, present), reachable, "reachable needs a present veto role");
        // The threshold's floor (MIN_THRESHOLD) is checked by the caller since 9e80db7.
        bool wellFormed = RoleSet.wrap(required).count() <= threshold && reachable;
        assertEq(lib.wellFormed(p, present), wellFormed, "wellFormed");
        // Adding a signature never loses a met quorum (monotonic in roles).
        if (lib.meets(p, signed)) assertTrue(lib.meets(p, signed | present), "monotonic");
    }

    // -----------------------------------------------------------------------
    // Hashes: SHA-256 over abi.encode with a domain; computed by the
    // contracts, and by anyone, the same way
    // -----------------------------------------------------------------------

    function testFuzz_HashFormulas(string memory did, string memory id, string memory code, string memory note, bytes32 salt)
        public
        view
    {
        bytes32 idHash = sha256(abi.encode("PLR-CERTIFICATE-ID-V1", id));
        assertEq(Hashes.certificateIdHash(id), idHash, "certificateIdHash");
        bytes32 key = sha256(abi.encode("PLR-CERTIFICATE-V4", did, idHash));
        assertEq(Hashes.statusKey(did, idHash), key, "statusKey");
        assertEq(registry.computeStatusKey(did, id), key, "computeStatusKey");
        bytes32 reason = sha256(abi.encode("PLR-REASON-V1", code, note, salt));
        assertEq(Hashes.reason(code, note, salt), reason, "reason");
        assertEq(governance.computeReasonHash(code, note, salt), reason, "computeReasonHash");
        assertEq(governance.computeTiId(did), keccak256(bytes(did)), "computeTiId");
    }

    /// "a DID and an id that concatenate alike" give different keys: the
    /// length prefixes of abi.encode separate them.
    function testFuzz_KeysDoNotCollideOnConcatenation(string memory a, string memory b, uint8 cut) public view {
        bytes memory joined = bytes(string.concat(a, b));
        vm.assume(joined.length > 1);
        uint256 at = 1 + uint256(cut) % (joined.length - 1);
        if (at == bytes(a).length) at = at == 1 ? 2 : at - 1;
        vm.assume(at < joined.length && at != bytes(a).length);
        bytes memory left = new bytes(at);
        bytes memory right = new bytes(joined.length - at);
        for (uint256 i = 0; i < joined.length; i++) {
            if (i < at) left[i] = joined[i];
            else right[i - at] = joined[i];
        }
        assertTrue(
            registry.computeStatusKey(a, b) != registry.computeStatusKey(string(left), string(right)),
            "concatenation collision"
        );
    }

    /// The reason's domain and the certificate's are separate: no reason
    /// commitment equals a certificate id hash for the same text.
    function testFuzz_DomainsAreSeparate(string memory text) public pure {
        assertTrue(Hashes.certificateIdHash(text) != sha256(abi.encode("PLR-REASON-V1", text)), "domains");
    }

    // -----------------------------------------------------------------------
    // isActiveTi: "the TI's attribute is a TI accreditation by this contract's
    // TAO, and every step above it is a TAO, up to a RootTAO, within
    // MAX_TRUST_CHAIN_DEPTH (32) steps"
    // -----------------------------------------------------------------------

    /// A chain TI → this TAO → `depth` intermediate TAOs → the root, with one
    /// level optionally broken (revoked, a TI in the middle, missing), the
    /// `TiAccreditation.MAX_TRUST_CHAIN_DEPTH`, internal since 0ab5351.
    uint256 internal constant MAX_TRUST_CHAIN_DEPTH = 32;

    /// TI optionally accredited by another TAO, the chain optionally a cycle.
    function testFuzz_TrustChainWalk(uint8 depthSeed, uint8 breakSeed, bool otherTao, bool cycle) public {
        uint256 depth = depthSeed % 40; // intermediate TAOs above this one
        string memory ti = "did:ebsi:zChainTi";
        bytes32 tiAttr = keccak256("chain ti");
        // levels[0] = this TAO, levels[1..depth] intermediates, levels[depth+1] the root
        uint256 levels = depth + 2;
        uint256 broken = breakSeed % (levels + 4); // >= levels: nothing broken
        uint8 breakKind = breakSeed % 3; // 0 revoked, 1 a TI type, 2 missing

        issuers.accredit(ti, tiAttr, IEbsiIssuersRegistry.IssuerType.TI, otherTao ? "did:ebsi:zElsewhere" : TAO, _attr(0));
        for (uint256 i = 0; i < levels; i++) {
            bool isRoot = i == levels - 1;
            string memory did = i == 0 ? TAO : _did(i);
            string memory parent = isRoot ? (cycle ? TAO : did) : _did(i + 1);
            bytes32 parentAttr = isRoot ? (cycle ? _attr(0) : bytes32(0)) : _attr(i + 1);
            IEbsiIssuersRegistry.IssuerType kind = isRoot && !cycle
                ? IEbsiIssuersRegistry.IssuerType.RootTAO
                : IEbsiIssuersRegistry.IssuerType.TAO;
            if (i == broken) {
                if (breakKind == 2) continue; // never written: the registry reverts on it
                kind = breakKind == 0 ? IEbsiIssuersRegistry.IssuerType.Revoked : IEbsiIssuersRegistry.IssuerType.TI;
            }
            issuers.accredit(did, _attr(i), kind, parent, parentAttr);
        }

        // Hops walked above the TI: this TAO is hop 1, the root hop `levels`.
        bool expected = !otherTao && !cycle && broken >= levels && levels <= MAX_TRUST_CHAIN_DEPTH;
        assertEq(governance.isActiveTi(ti, tiAttr), expected, "isActiveTi");
    }

    function _did(uint256 i) internal pure returns (string memory) {
        return string.concat("did:ebsi:zLevel", vm.toString(i));
    }

    function _attr(uint256 i) internal pure returns (bytes32) {
        return keccak256(abi.encode("chain attribute", i));
    }

    // -----------------------------------------------------------------------
    // Factory interface (component 10.0)
    // -----------------------------------------------------------------------

    function test_AdvertisesItsInitializerToTheFactory() public view {
        bytes4 id = 0xf622b441; // bytes4(keccak256("getImplementationInitSelector()"))
        assertEq(id, bytes4(keccak256("getImplementationInitSelector()")));
        assertTrue(governance.supportsInterface(id) && registry.supportsInterface(id), "advertised");
        assertTrue(governance.supportsInterface(type(IERC165).interfaceId), "ERC-165");
        assertEq(governance.getImplementationInitSelector(), CertificateGovernance.initialize.selector);
        assertEq(registry.getImplementationInitSelector(), CertificateRegistry.initialize.selector);
    }

    /// The implementations are locked: only a proxy initializes.
    function testFuzz_ImplementationsCannotBeInitialized(address who) public {
        CertificateGovernance impl = new CertificateGovernance(address(lib), address(lib));
        CertificateRegistry regImpl = new CertificateRegistry();
        vm.startPrank(who);
        vm.expectRevert();
        impl.initialize(TAO, address(registry));
        vm.expectRevert();
        regImpl.initialize(who);
        vm.stopPrank();
    }

    /// README "Hashes": Hashes matches the known answers in test/vectors/hashes.json.
    function test_HashesMatchTheKnownAnswers() public view {
        string memory json = vm.readFile("test/vectors/hashes.json");
        for (uint256 i = 0; i < 5; i++) {
            string memory k = string.concat(".statusKeys[", vm.toString(i), "]");
            string memory id = vm.parseJsonString(json, string.concat(k, ".certificateId"));
            bytes32 idHash = Hashes.certificateIdHash(id);
            assertEq(idHash, vm.parseJsonBytes32(json, string.concat(k, ".certificateIdHash")), "certificateIdHash");
            assertEq(
                Hashes.statusKey(vm.parseJsonString(json, string.concat(k, ".issuerDid")), idHash),
                vm.parseJsonBytes32(json, string.concat(k, ".statusKey")),
                "statusKey"
            );
        }
        for (uint256 i = 0; i < 4; i++) {
            string memory k = string.concat(".reasons[", vm.toString(i), "]");
            assertEq(
                Hashes.reason(
                    vm.parseJsonString(json, string.concat(k, ".code")),
                    vm.parseJsonString(json, string.concat(k, ".note")),
                    vm.parseJsonBytes32(json, string.concat(k, ".salt"))
                ),
                vm.parseJsonBytes32(json, string.concat(k, ".reasonHash")),
                "reasonHash"
            );
        }
    }
}

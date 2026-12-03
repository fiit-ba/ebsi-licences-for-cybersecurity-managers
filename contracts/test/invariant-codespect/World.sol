pragma solidity 0.8.26;

import {IGovernanceTypes} from "../../contracts/interfaces/IGovernanceTypes.sol";
import {Role, RoleSet} from "../../contracts/libraries/Roles.sol";

// The world every invariant variant runs in: the DIDs, the accreditation
// attributes, and how a variant describes its TIs.

string constant ROOT_DID = "did:ebsi:zRoot";
string constant TAO_DID = "did:ebsi:zTao";
// Another TAO under the same root: a TI it accredits is not active here.
string constant OTHER_TAO_DID = "did:ebsi:zOtherTao";

bytes32 constant ROOT_ATTRIBUTE = keccak256("root attribute");
bytes32 constant TAO_ATTRIBUTE = keccak256("tao attribute");
bytes32 constant OTHER_TAO_ATTRIBUTE = keccak256("other tao attribute");
// Each TI has two accreditation attributes: the one it starts on, and one
// the TAO can move it to (`setTiAttribute`).
bytes32 constant TI_ATTRIBUTE_0 = keccak256("ti attribute");
bytes32 constant TI_ATTRIBUTE_1 = keccak256("ti attribute 2");

// DIDs by index: the two TIs, two supervisory authorities, the TAO.
uint8 constant D_TI0 = 0;
uint8 constant D_TI1 = 1;
uint8 constant D_SUP = 2;
uint8 constant D_SUP2 = 3;
uint8 constant D_TAO = 4;
// Fresh DIDs the TAO can set up as TIs during a run.
uint8 constant D_TI2 = 5;
uint8 constant D_TI3 = 6;
uint8 constant N_DIDS = 7;
uint8 constant MAX_TI = 4;

function didName(uint8 index) pure returns (string memory) {
    if (index == D_TI0) return "did:ebsi:zTiOne";
    if (index == D_TI1) return "did:ebsi:zTiTwo";
    if (index == D_SUP) return "did:ebsi:zSupervisor";
    if (index == D_SUP2) return "did:ebsi:zSecondSupervisor";
    if (index == D_TI2) return "did:ebsi:zTiThree";
    if (index == D_TI3) return "did:ebsi:zTiFour";
    return TAO_DID;
}

struct CosignerSpec {
    uint8 did; // a D_* index
    Role role;
}

/// One TI as a variant sets it up with `addTi`.
struct TiSpec {
    address[] signers;
    Role[] roles;
    CosignerSpec[] cosigners;
    IGovernanceTypes.Policy[4] policies;
    uint64 ttl;
}

/// The key universe. Each key starts as a key of one DID in the DID Registry.
struct Keys {
    address a1; // TI0
    address a1b; // TI0, a backup key
    address b1; // TI0
    address x1; // TI0, spare
    address a2; // TI1
    address b2; // TI1
    address b2b; // TI1, a backup key
    address y1; // TI1, spare
    address s1; // supervisor
    address s1b; // supervisor, a second key
    address s2; // second supervisor
    address outsider; // nobody's
}

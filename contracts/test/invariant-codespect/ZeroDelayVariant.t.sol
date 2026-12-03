pragma solidity 0.8.26;

import {AllChecks} from "./Variants.t.sol";
import "./World.sol";

/// The pilot's roles, but no status policy has a timelock while rule changes
/// wait 24 h: rule changes may then lower the `admin` timelock to 0 while
/// older rule changes still hold 24 h: a rule change regained then must wait
/// out the timelock it held (fix-review finding on 6ce47ee, fixed in 6b50e0b).
contract ZeroDelayInvariantsTest is AllChecks {
    function _specs() internal view override returns (TiSpec[2] memory specs) {
        (specs[0].signers, specs[0].roles) = _signers2(k.a1, 1, k.b1, 2);
        (specs[1].signers, specs[1].roles) = _signers2(k.a2, 1, k.b2, 2);
        for (uint8 t = 0; t < 2; t++) {
            specs[t].cosigners = _cosigner(D_SUP, 3);
            specs[t].policies[0] = _policy(2, 0, 0x07, 0);
            specs[t].policies[1] = _policy(2, 0, 0x07, 0);
            specs[t].policies[2] = _policy(2, 0, 0x07, 0);
            specs[t].policies[3] = _policy(2, 0, 0x07, 1 days);
            specs[t].ttl = 30 days;
        }
    }
}

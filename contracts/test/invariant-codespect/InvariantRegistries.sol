pragma solidity 0.8.26;

import {IEbsiDidRegistry} from "../../contracts/interfaces/IEbsiRegistries.sol";

/// A DID Registry the fuzzer can change: each (DID, key) pair is controlled or
/// not, and the handler flips it. That covers what EBSI's registry can do to a
/// key (add a verification method, revoke one, revokeController/addController
/// on the DID it hangs off). An unknown DID controls nothing.
///
/// Like EBSI's registry, a key holds capabilityInvocation only until the end
/// of its validity window (inclusive): it lapses on its own as time passes,
/// and renewing it (EBSI's same-key roll) makes it valid again.
contract ControllableDidRegistry is IEbsiDidRegistry {
    mapping(bytes32 => bool) private controlled;
    mapping(bytes32 => uint256) private validUntil;

    /// On with no end, or off.
    function set(string memory did, address key, bool ok) external {
        bytes32 slot = _slot(bytes(did), key);
        controlled[slot] = ok;
        validUntil[slot] = type(uint256).max;
    }

    /// The key's window ends at `until` (it stays on until then).
    function setUntil(string memory did, address key, uint256 until) external {
        validUntil[_slot(bytes(did), key)] = until;
    }

    function controls(string memory did, address key) external view returns (bool) {
        return _valid(_slot(bytes(did), key));
    }

    function checkController(bytes calldata did, address key) external view returns (bool) {
        return _valid(_slot(did, key));
    }

    function _valid(bytes32 slot) private view returns (bool) {
        return controlled[slot] && block.timestamp <= validUntil[slot];
    }

    function _slot(bytes memory did, address key) private pure returns (bytes32) {
        return keccak256(abi.encode(keccak256(did), key));
    }
}

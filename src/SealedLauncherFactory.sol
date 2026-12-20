// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {LauncherFactoryBase} from "./flap/LauncherFactoryBase.sol";
import {LauncherDataSchema, FieldDescriptor} from "./flap/IVaultSchemas.sol";
import {SealedLauncher} from "./SealedLauncher.sol";

/// @notice Flap `lf-v1` launcher factory. Launchers are immutable: there is no upgrade path at all.
contract SealedLauncherFactory is LauncherFactoryBase {
    error Immutable();
    error NoValueExpected();

    struct SealedConfig {
        bytes32 seal;
        uint256 targetRaise;
        uint32 saleDuration;
        uint32 revealWindow;
    }

    function _newLauncher(address creator, bytes calldata data) internal override returns (address) {
        if (msg.value != 0) revert NoValueExpected();
        SealedConfig memory c = abi.decode(data, (SealedConfig));
        return address(new SealedLauncher(_getHub(), creator, c.seal, c.targetRaise, c.saleDuration, c.revealWindow));
    }

    function launcherDataSchema() external pure override returns (LauncherDataSchema memory s) {
        s.description = "Raise for a token whose identity stays sealed until the raise is full";
        s.fields = new FieldDescriptor[](4);
        s.fields[0] = FieldDescriptor("seal", "bytes32", "Seal of name, symbol, metadata and blind", 0);
        s.fields[1] = FieldDescriptor("targetRaise", "amount:BNB", "Raise target", 18);
        s.fields[2] = FieldDescriptor("saleDuration", "uint32", "Sale length in seconds", 0);
        s.fields[3] = FieldDescriptor("revealWindow", "uint32", "Seconds to reveal after filling (min 3600)", 0);
    }

    function upgradeVaultImplementation(address) external pure override {
        revert Immutable();
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ProtocolAccess} from "../src/access/ProtocolAccess.sol";
import {ProtocolTimelock} from "../src/access/ProtocolTimelock.sol";

interface LaunchpadSharesScheduleVm {
    function envBool(string calldata name) external view returns (bool);
    function projectRoot() external view returns (string memory);
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function parseJsonBytes(string calldata json, string calldata key) external pure returns (bytes memory);
    function serializeAddress(string calldata objectKey, string calldata valueKey, address value)
        external
        returns (string memory);
    function serializeBytes(string calldata objectKey, string calldata valueKey, bytes calldata value)
        external
        returns (string memory);
    function serializeBytes32(string calldata objectKey, string calldata valueKey, bytes32 value)
        external
        returns (string memory);
    function serializeUint(string calldata objectKey, string calldata valueKey, uint256 value)
        external
        returns (string memory);
    function writeJson(string calldata json, string calldata path) external;
}

/// @notice Produces the two ordered Safe → timelock operations. It is read-only.
contract PrepareLaunchpadSharesSchedule {
    LaunchpadSharesScheduleVm private constant vm =
        LaunchpadSharesScheduleVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint48 private constant DELAY = 5 minutes;

    function run() external returns (string memory json) {
        require(block.chainid == 4_663, "mainnet only");
        require(vm.envBool("F3_GOVERNANCE_APPROVED"), "F3 governance locked");
        require(vm.envBool("WRITE_LAUNCHPAD_SHARES_SCHEDULE"), "schedule write required");
        string memory root = vm.projectRoot();
        string memory governance = vm.readFile(string.concat(root, "/deployments/mainnet-governance.json"));
        string memory manifest = vm.readFile(string.concat(root, "/deployments/mainnet-launchpad-shares.json"));
        address safe = vm.parseJsonAddress(governance, ".governanceSafe");
        address timelockAddress = vm.parseJsonAddress(governance, ".protocolTimelock");
        address registry = vm.parseJsonAddress(manifest, ".launchpadRegistry");
        ProtocolTimelock timelock = ProtocolTimelock(payable(timelockAddress));
        require(timelock.proposer() == safe && timelock.minDelay() == DELAY, "governance mismatch");
        require(
            ProtocolAccess(registry).hasRole(ProtocolAccess(registry).UPGRADER_ROLE(), timelockAddress),
            "upgrader missing"
        );
        require(
            ProtocolAccess(registry).hasRole(ProtocolAccess(registry).DEFAULT_ADMIN_ROLE(), timelockAddress),
            "admin missing"
        );

        string memory key = "launchpadSharesSchedule";
        vm.serializeAddress(key, "governanceSafe", safe);
        vm.serializeAddress(key, "protocolTimelock", timelockAddress);
        vm.serializeUint(key, "minimumDelaySeconds", DELAY);
        json = _operation(
            key, "01RegistryUpgrade", timelock, registry, vm.parseJsonBytes(manifest, ".registryUpgradeCalldata"), 0
        );
        json = _operation(
            key, "02ActivateFactory", timelock, registry, vm.parseJsonBytes(manifest, ".activateFactoryCalldata"), 1
        );
        vm.writeJson(json, string.concat(root, "/deployments/mainnet-launchpad-shares-schedule.json"));
    }

    function _operation(
        string memory key,
        string memory prefix,
        ProtocolTimelock timelock,
        address target,
        bytes memory data,
        uint256 index
    ) private returns (string memory json) {
        bytes32 salt = keccak256(
            abi.encode("FEMEORA_LAUNCHPAD_SHARES_V1", block.chainid, index, target, keccak256(data))
        );
        bytes32 id = timelock.operationId(target, 0, data, salt);
        vm.serializeAddress(key, string.concat(prefix, "Target"), target);
        vm.serializeBytes32(key, string.concat(prefix, "Salt"), salt);
        vm.serializeBytes32(key, string.concat(prefix, "OperationId"), id);
        vm.serializeBytes(
            key,
            string.concat(prefix, "ScheduleCalldata"),
            abi.encodeCall(ProtocolTimelock.schedule, (target, 0, data, salt, DELAY))
        );
        json = vm.serializeBytes(
            key,
            string.concat(prefix, "ExecuteCalldata"),
            abi.encodeCall(ProtocolTimelock.execute, (target, 0, data, salt))
        );
    }
}

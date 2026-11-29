// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ProtocolAccess} from "../src/access/ProtocolAccess.sol";
import {ProtocolTimelock} from "../src/access/ProtocolTimelock.sol";

interface FemBuybackScheduleVm {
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

/// @notice Produces ordered Safe → ProtocolTimelock calls without executing any
/// mutation. Upgrades happen before their new setters are invoked.
contract PrepareFemBuybackSchedule {
    FemBuybackScheduleVm private constant vm =
        FemBuybackScheduleVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint48 private constant DELAY = 5 minutes;

    function run() external returns (string memory json) {
        require(block.chainid == 4_663, "mainnet only");
        require(vm.envBool("P3_GOVERNANCE_APPROVED"), "P3 governance locked");
        require(vm.envBool("WRITE_FEM_BUYBACK_SCHEDULE"), "schedule write required");
        string memory root = vm.projectRoot();
        string memory governance = vm.readFile(string.concat(root, "/deployments/mainnet-governance.json"));
        string memory manifest = vm.readFile(string.concat(root, "/deployments/mainnet-fem-buyback.json"));
        address safe = vm.parseJsonAddress(governance, ".governanceSafe");
        address timelockAddress = vm.parseJsonAddress(governance, ".protocolTimelock");
        address splitter = vm.parseJsonAddress(manifest, ".feeSplitter");
        address launchFactory = vm.parseJsonAddress(manifest, ".launchFactory");
        address burner = vm.parseJsonAddress(manifest, ".burner");
        ProtocolTimelock timelock = ProtocolTimelock(payable(timelockAddress));
        require(timelock.proposer() == safe && timelock.minDelay() == DELAY, "governance mismatch");
        require(
            ProtocolAccess(splitter).hasRole(ProtocolAccess(splitter).UPGRADER_ROLE(), timelockAddress)
                && ProtocolAccess(splitter).hasRole(ProtocolAccess(splitter).DEFAULT_ADMIN_ROLE(), timelockAddress),
            "splitter governance mismatch"
        );
        require(
            ProtocolAccess(launchFactory).hasRole(ProtocolAccess(launchFactory).UPGRADER_ROLE(), timelockAddress)
                && ProtocolAccess(launchFactory)
                    .hasRole(ProtocolAccess(launchFactory).DEFAULT_ADMIN_ROLE(), timelockAddress),
            "launch governance mismatch"
        );
        require(
            ProtocolAccess(burner).hasRole(ProtocolAccess(burner).DEFAULT_ADMIN_ROLE(), timelockAddress),
            "burner governance mismatch"
        );

        string memory key = "femBuybackSchedule";
        vm.serializeAddress(key, "governanceSafe", safe);
        vm.serializeAddress(key, "protocolTimelock", timelockAddress);
        vm.serializeUint(key, "minimumDelaySeconds", DELAY);
        json = _operation(
            key,
            "01FeeSplitterUpgrade",
            timelock,
            splitter,
            vm.parseJsonBytes(manifest, ".feeSplitterUpgradeCalldata"),
            0
        );
        json = _operation(
            key,
            "02LaunchFactoryUpgrade",
            timelock,
            launchFactory,
            vm.parseJsonBytes(manifest, ".launchFactoryUpgradeCalldata"),
            1
        );
        json = _operation(
            key, "03ActivateBurner", timelock, splitter, vm.parseJsonBytes(manifest, ".activateBurnerCalldata"), 2
        );
        json = _operation(
            key,
            "04ActivateNewLaunchFees",
            timelock,
            launchFactory,
            vm.parseJsonBytes(manifest, ".activateNewLaunchFeesCalldata"),
            3
        );
        json = _operation(
            key, "05GrantCheckpointer", timelock, burner, vm.parseJsonBytes(manifest, ".grantCheckpointerCalldata"), 4
        );
        json = _operation(
            key, "06SetUsdgLimit", timelock, burner, vm.parseJsonBytes(manifest, ".setUsdgLimitCalldata"), 5
        );
        json =
            _operation(key, "07SetFemLimit", timelock, burner, vm.parseJsonBytes(manifest, ".setFemLimitCalldata"), 6);
        json = _operation(
            key, "08SetUsdgRoute", timelock, burner, vm.parseJsonBytes(manifest, ".setUsdgRouteCalldata"), 7
        );
        vm.writeJson(json, string.concat(root, "/deployments/mainnet-fem-buyback-schedule.json"));
    }

    function _operation(
        string memory key,
        string memory prefix,
        ProtocolTimelock timelock,
        address target,
        bytes memory data,
        uint256 index
    ) private returns (string memory json) {
        bytes32 salt = keccak256(abi.encode("FEMEORA_FEM_BUYBACK_V1", block.chainid, index, target, keccak256(data)));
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

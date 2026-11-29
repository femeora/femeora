// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ProtocolAccess} from "../src/access/ProtocolAccess.sol";
import {LaunchpadRegistry} from "../src/launch/LaunchpadRegistry.sol";
import {LaunchpadRevenueVaultFactory} from "../src/launch/LaunchpadRevenueVaultFactory.sol";

interface LaunchpadSharesVerifyVm {
    function projectRoot() external view returns (string memory);
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function load(address target, bytes32 slot) external view returns (bytes32);
}

contract VerifyLaunchpadShares {
    LaunchpadSharesVerifyVm private constant vm =
        LaunchpadSharesVerifyVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 private constant IMPLEMENTATION_SLOT = bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1);

    function run() external view {
        require(block.chainid == 4_663, "mainnet only");
        string memory root = vm.projectRoot();
        string memory governance = vm.readFile(string.concat(root, "/deployments/mainnet-governance.json"));
        string memory manifest = vm.readFile(string.concat(root, "/deployments/mainnet-launchpad-shares.json"));
        address timelock = vm.parseJsonAddress(governance, ".protocolTimelock");
        address registryAddress = vm.parseJsonAddress(manifest, ".launchpadRegistry");
        address factoryAddress = vm.parseJsonAddress(manifest, ".revenueVaultFactory");
        address registryImplementation = vm.parseJsonAddress(manifest, ".launchpadRegistryImplementation");
        address factoryImplementation = vm.parseJsonAddress(manifest, ".revenueVaultFactoryImplementation");
        require(
            registryAddress.code.length != 0 && factoryAddress.code.length != 0
                && registryImplementation.code.length != 0 && factoryImplementation.code.length != 0,
            "deployment code missing"
        );
        require(
            address(uint160(uint256(vm.load(registryAddress, IMPLEMENTATION_SLOT)))) == registryImplementation,
            "registry implementation mismatch"
        );
        require(
            address(uint160(uint256(vm.load(factoryAddress, IMPLEMENTATION_SLOT)))) == factoryImplementation,
            "factory implementation mismatch"
        );
        LaunchpadRegistry registry = LaunchpadRegistry(registryAddress);
        LaunchpadRevenueVaultFactory factory = LaunchpadRevenueVaultFactory(factoryAddress);
        require(registry.revenueVaultFactory() == factoryAddress, "factory not active");
        require(address(factory.launchpadRegistry()) == registryAddress, "registry mismatch");
        require(factory.hasRole(factory.DEFAULT_ADMIN_ROLE(), timelock), "factory admin mismatch");
        require(factory.hasRole(factory.UPGRADER_ROLE(), timelock), "factory upgrader mismatch");
        require(registry.hasRole(registry.DEFAULT_ADMIN_ROLE(), timelock), "registry admin mismatch");
        require(registry.hasRole(registry.UPGRADER_ROLE(), timelock), "registry upgrader mismatch");
    }
}

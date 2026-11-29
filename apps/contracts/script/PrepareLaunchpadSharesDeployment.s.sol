// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC1967Proxy} from "../src/proxy/ERC1967Proxy.sol";
import {LaunchpadRegistry} from "../src/launch/LaunchpadRegistry.sol";
import {LaunchpadRevenueVaultFactory} from "../src/launch/LaunchpadRevenueVaultFactory.sol";

interface LaunchpadSharesDeployVm {
    function envAddress(string calldata name) external view returns (address);
    function envString(string calldata name) external view returns (string memory);
    function envUint(string calldata name) external view returns (uint256);
    function envBool(string calldata name) external view returns (bool);
    function addr(uint256 privateKey) external view returns (address);
    function startBroadcast(uint256 privateKey) external;
    function stopBroadcast() external;
    function projectRoot() external view returns (string memory);
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function serializeAddress(string calldata objectKey, string calldata valueKey, address value)
        external
        returns (string memory);
    function serializeBytes(string calldata objectKey, string calldata valueKey, bytes calldata value)
        external
        returns (string memory);
    function serializeString(string calldata objectKey, string calldata valueKey, string calldata value)
        external
        returns (string memory);
    function writeJson(string calldata json, string calldata path) external;
}

/// @notice Deploys F3 implementations and its factory proxy. It does not mutate
/// the existing LaunchpadRegistry; Safe-governed timelock calls do that later.
contract PrepareLaunchpadSharesDeployment {
    LaunchpadSharesDeployVm private constant vm =
        LaunchpadSharesDeployVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run()
        external
        returns (
            LaunchpadRegistry registryImplementation,
            LaunchpadRevenueVaultFactory factoryImplementation,
            LaunchpadRevenueVaultFactory factory
        )
    {
        string memory network = vm.envString("APP_NETWORK");
        bool isMainnet = keccak256(bytes(network)) == keccak256("mainnet");
        require(isMainnet && block.chainid == 4_663, "mainnet only");
        require(vm.envBool("F3_DEPLOYMENT_APPROVED"), "F3 deployment locked");
        require(vm.envBool("F3_EXTERNAL_REVIEW_APPROVED"), "external review required");
        require(vm.envBool("F3_LEGAL_REVIEW_ACKNOWLEDGED"), "legal review acknowledgement required");
        require(vm.envBool("WRITE_LAUNCHPAD_SHARES_MANIFEST"), "manifest write required");

        uint256 privateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(privateKey != 0 && vm.addr(privateKey) == deployer, "deployer mismatch");

        string memory root = vm.projectRoot();
        string memory launch = vm.readFile(string.concat(root, "/deployments/mainnet-launch.json"));
        string memory governance = vm.readFile(string.concat(root, "/deployments/mainnet-governance.json"));
        address registry = vm.parseJsonAddress(launch, ".launchpadRegistry");
        address timelock = vm.parseJsonAddress(governance, ".protocolTimelock");
        require(registry.code.length != 0 && timelock.code.length != 0, "invalid existing deployment");

        vm.startBroadcast(privateKey);
        registryImplementation = new LaunchpadRegistry();
        factoryImplementation = new LaunchpadRevenueVaultFactory();
        factory = LaunchpadRevenueVaultFactory(
            address(
                new ERC1967Proxy(
                    address(factoryImplementation),
                    abi.encodeCall(
                        LaunchpadRevenueVaultFactory.initialize, (timelock, timelock, LaunchpadRegistry(registry))
                    )
                )
            )
        );
        vm.stopBroadcast();

        bytes memory registryUpgrade =
            abi.encodeWithSignature("upgradeToAndCall(address,bytes)", address(registryImplementation), bytes(""));
        bytes memory activateFactory = abi.encodeCall(LaunchpadRegistry.setRevenueVaultFactory, (address(factory)));
        string memory key = "launchpadShares";
        vm.serializeString(key, "network", network);
        vm.serializeAddress(key, "launchpadRegistry", registry);
        vm.serializeAddress(key, "launchpadRegistryImplementation", address(registryImplementation));
        vm.serializeBytes(key, "registryUpgradeCalldata", registryUpgrade);
        vm.serializeAddress(key, "revenueVaultFactory", address(factory));
        vm.serializeAddress(key, "revenueVaultFactoryImplementation", address(factoryImplementation));
        string memory json = vm.serializeBytes(key, "activateFactoryCalldata", activateFactory);
        vm.writeJson(json, string.concat(root, "/deployments/mainnet-launchpad-shares.json"));
    }
}

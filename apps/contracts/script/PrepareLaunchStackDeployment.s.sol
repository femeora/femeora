// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ProtocolAccess} from "../src/access/ProtocolAccess.sol";
import {ProtocolTimelock} from "../src/access/ProtocolTimelock.sol";
import {PoolFactory} from "../src/core/PoolFactory.sol";
import {PositionManagerV2} from "../src/liquidity/PositionManagerV2.sol";
import {ERC1967Proxy} from "../src/proxy/ERC1967Proxy.sol";
import {Graduator} from "../src/launch/Graduator.sol";
import {LaunchConfigRegistry} from "../src/launch/LaunchConfigRegistry.sol";
import {LaunchFactory} from "../src/launch/LaunchFactory.sol";
import {LaunchIdentityVerifier} from "../src/launch/LaunchIdentityVerifier.sol";
import {LaunchpadFactory} from "../src/launch/LaunchpadFactory.sol";
import {LaunchpadRegistry} from "../src/launch/LaunchpadRegistry.sol";

interface LaunchStackVm {
    function envAddress(string calldata name) external view returns (address);
    function envAddress(string calldata name, string calldata delimiter) external view returns (address[] memory);
    function envBool(string calldata name) external view returns (bool);
    function envOr(string calldata name, string calldata defaultValue) external view returns (string memory);
    function envString(string calldata name) external view returns (string memory);
    function envUint(string calldata name) external view returns (uint256);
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
    function serializeUint(string calldata objectKey, string calldata valueKey, uint256 value)
        external
        returns (string memory);
    function writeJson(string calldata json, string calldata path) external;
}

/// @notice Deploys only the launchpad/launch stack on a chain whose pool stack is already current (Plasma).
/// @dev Unlike PrepareLaunchDeployment it does not upgrade PoolFactory or PositionManagerV2 and does not
///      replace the pool deployers. Every new contract's admin and upgrader roles go straight to the
///      ProtocolTimelock, so the only follow-up governance operation is granting the Graduator the
///      factory role (written to the manifest as `grantGraduatorFactoryRoleCalldata`).
contract PrepareLaunchStackDeployment {
    LaunchStackVm private constant vm = LaunchStackVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    struct Stack {
        LaunchpadRegistry launchpadRegistry;
        LaunchConfigRegistry launchConfigRegistry;
        LaunchpadFactory launchpadFactory;
        LaunchIdentityVerifier identityVerifier;
        Graduator graduator;
        LaunchFactory launchFactory;
    }

    function run() external returns (Stack memory stack) {
        string memory network = vm.envString("APP_NETWORK");
        require(keccak256(bytes(network)) == keccak256("mainnet"), "mainnet only");
        require(vm.envUint("CHAIN_ID") == 9_745 && block.chainid == 9_745, "plasma only");
        require(vm.envBool("MAINNET_DEPLOYMENT_APPROVED"), "mainnet locked");
        string memory manifest = vm.envOr("DEPLOYMENT_MANIFEST_NAME", network);

        uint256 privateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(privateKey != 0 && vm.addr(privateKey) == deployer, "deployer mismatch");
        // Only the signer's public address is needed on-chain; the private key never enters this script.
        address trustedSigner = vm.envAddress("LAUNCH_IDENTITY_TRUSTED_SIGNER");
        require(trustedSigner != address(0), "invalid identity signer");

        address[] memory quoteTokens = vm.envAddress("LAUNCH_QUOTE_TOKENS", ",");
        require(quoteTokens.length != 0, "no launch quotes");
        for (uint256 i; i < quoteTokens.length; ++i) {
            require(quoteTokens[i].code.length != 0, "quote token has no code");
            for (uint256 j = i + 1; j < quoteTokens.length; ++j) {
                require(quoteTokens[i] != quoteTokens[j], "duplicate launch quote");
            }
        }

        string memory root = vm.projectRoot();
        string memory deployment = vm.readFile(string.concat(root, "/deployments/", manifest, ".json"));
        string memory governance = vm.readFile(string.concat(root, "/deployments/", manifest, "-governance.json"));
        address factoryProxy = vm.parseJsonAddress(deployment, ".poolFactory");
        address positionManagerProxy = vm.parseJsonAddress(deployment, ".positionManagerV2");
        address treasury = vm.parseJsonAddress(deployment, ".treasury");
        address timelock = vm.parseJsonAddress(governance, ".protocolTimelock");
        address safe = vm.parseJsonAddress(governance, ".governanceSafe");
        require(
            factoryProxy.code.length != 0 && positionManagerProxy.code.length != 0 && timelock.code.length != 0
                && treasury != address(0),
            "invalid manifests"
        );
        require(ProtocolTimelock(payable(timelock)).proposer() == safe, "Safe is not proposer");
        require(
            ProtocolAccess(factoryProxy).hasRole(ProtocolAccess(factoryProxy).DEFAULT_ADMIN_ROLE(), timelock),
            "timelock does not govern the pool factory"
        );

        vm.startBroadcast(privateKey);
        stack.launchpadRegistry = LaunchpadRegistry(
            address(
                new ERC1967Proxy(
                    address(new LaunchpadRegistry()), abi.encodeCall(LaunchpadRegistry.initialize, (deployer, deployer))
                )
            )
        );
        stack.launchConfigRegistry = LaunchConfigRegistry(
            address(
                new ERC1967Proxy(
                    address(new LaunchConfigRegistry()),
                    abi.encodeCall(LaunchConfigRegistry.initialize, (deployer, deployer))
                )
            )
        );
        stack.launchpadFactory = LaunchpadFactory(
            address(
                new ERC1967Proxy(
                    address(new LaunchpadFactory()),
                    abi.encodeCall(
                        LaunchpadFactory.initialize,
                        (deployer, deployer, stack.launchpadRegistry, stack.launchConfigRegistry, quoteTokens)
                    )
                )
            )
        );
        stack.identityVerifier = LaunchIdentityVerifier(
            address(
                new ERC1967Proxy(
                    address(new LaunchIdentityVerifier()),
                    abi.encodeCall(LaunchIdentityVerifier.initialize, (deployer, deployer, trustedSigner))
                )
            )
        );
        stack.graduator = Graduator(
            address(
                new ERC1967Proxy(
                    address(new Graduator()),
                    abi.encodeCall(
                        Graduator.initialize,
                        (deployer, deployer, PoolFactory(factoryProxy), PositionManagerV2(positionManagerProxy))
                    )
                )
            )
        );
        stack.launchFactory = LaunchFactory(
            address(
                new ERC1967Proxy(
                    address(new LaunchFactory()),
                    abi.encodeCall(
                        LaunchFactory.initialize,
                        (
                            deployer,
                            deployer,
                            stack.launchpadRegistry,
                            stack.launchConfigRegistry,
                            stack.graduator,
                            stack.identityVerifier,
                            treasury
                        )
                    )
                )
            )
        );

        stack.launchpadRegistry.setRole(stack.launchpadRegistry.FACTORY_ROLE(), address(stack.launchpadFactory), true);
        stack.launchConfigRegistry
            .setRole(stack.launchConfigRegistry.FACTORY_ROLE(), address(stack.launchpadFactory), true);
        stack.identityVerifier.setRole(stack.identityVerifier.FACTORY_ROLE(), address(stack.launchFactory), true);
        stack.graduator.setLaunchFactory(address(stack.launchFactory));

        _handover(address(stack.launchpadRegistry), timelock, deployer);
        _handover(address(stack.launchConfigRegistry), timelock, deployer);
        _handover(address(stack.launchpadFactory), timelock, deployer);
        _handover(address(stack.identityVerifier), timelock, deployer);
        _handover(address(stack.graduator), timelock, deployer);
        _handover(address(stack.launchFactory), timelock, deployer);
        vm.stopBroadcast();

        _writeManifest(manifest, factoryProxy, positionManagerProxy, timelock, quoteTokens, stack);
    }

    function _writeManifest(
        string memory manifest,
        address factoryProxy,
        address positionManagerProxy,
        address timelock,
        address[] memory quoteTokens,
        Stack memory stack
    ) private {
        bytes memory grantGraduator = abi.encodeWithSignature(
            "setRole(bytes32,address,bool)", PoolFactory(factoryProxy).FACTORY_ROLE(), address(stack.graduator), true
        );
        string memory key = "launch";
        vm.serializeString(key, "network", "mainnet");
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeAddress(key, "poolFactory", factoryProxy);
        vm.serializeAddress(key, "positionManagerV2", positionManagerProxy);
        vm.serializeAddress(key, "protocolTimelock", timelock);
        vm.serializeBytes(key, "grantGraduatorFactoryRoleCalldata", grantGraduator);
        vm.serializeAddress(key, "launchpadRegistry", address(stack.launchpadRegistry));
        vm.serializeAddress(key, "launchConfigRegistry", address(stack.launchConfigRegistry));
        vm.serializeAddress(key, "launchpadFactory", address(stack.launchpadFactory));
        vm.serializeAddress(key, "launchIdentityVerifier", address(stack.identityVerifier));
        vm.serializeAddress(key, "launchIdentityTrustedSigner", stack.identityVerifier.trustedSigner());
        vm.serializeAddress(key, "graduator", address(stack.graduator));
        for (uint256 i; i < quoteTokens.length; ++i) {
            vm.serializeAddress(key, string.concat("launchQuote", _digit(i)), quoteTokens[i]);
        }
        string memory json = vm.serializeAddress(key, "launchFactory", address(stack.launchFactory));
        vm.writeJson(json, string.concat(vm.projectRoot(), "/deployments/", manifest, "-launch.json"));
    }

    function _digit(uint256 value) private pure returns (string memory) {
        require(value < 10, "too many launch quotes");
        bytes memory out = new bytes(1);
        out[0] = bytes1(uint8(48 + value));
        return string(out);
    }

    /// @dev Roles move straight to the timelock; the deployer keeps nothing.
    function _handover(address target, address timelock, address deployer) private {
        ProtocolAccess access = ProtocolAccess(target);
        access.setRole(access.DEFAULT_ADMIN_ROLE(), timelock, true);
        access.setRole(access.UPGRADER_ROLE(), timelock, true);
        access.setRole(access.UPGRADER_ROLE(), deployer, false);
        access.setRole(access.DEFAULT_ADMIN_ROLE(), deployer, false);
    }
}

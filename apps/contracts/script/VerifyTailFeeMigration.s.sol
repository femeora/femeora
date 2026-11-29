// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FeeSplitter} from "../src/fees/FeeSplitter.sol";
import {PoolFactory} from "../src/core/PoolFactory.sol";
import {PoolRegistry} from "../src/core/PoolRegistry.sol";
import {DlmmPoolV2} from "../src/core/DlmmPoolV2.sol";
import {PoolKey, PoolKeyLib, PoolModel} from "../src/core/PoolTypes.sol";

interface TailFeeVerifyVm {
    function envBool(string calldata name) external view returns (bool);
    function projectRoot() external view returns (string memory);
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function parseJsonUint(string calldata json, string calldata key) external pure returns (uint256);
    function load(address target, bytes32 slot) external view returns (bytes32);
    function toString(uint256 value) external pure returns (string memory);
    function serializeAddress(string calldata objectKey, string calldata valueKey, address value)
        external
        returns (string memory);
    function serializeBool(string calldata objectKey, string calldata valueKey, bool value)
        external
        returns (string memory);
    function serializeString(string calldata objectKey, string calldata valueKey, string calldata value)
        external
        returns (string memory);
    function serializeInt(string calldata objectKey, string calldata valueKey, int256 value)
        external
        returns (string memory);
    function serializeUint(string calldata objectKey, string calldata valueKey, uint256 value)
        external
        returns (string memory);
    function writeJson(string calldata json, string calldata path) external;
}

contract VerifyTailFeeMigration {
    TailFeeVerifyVm private constant vm = TailFeeVerifyVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 private constant IMPLEMENTATION_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;

    function run() external returns (string memory json) {
        require(block.chainid == 4_663, "mainnet only");
        require(vm.envBool("WRITE_TAIL_FEE_VERIFICATION"), "verification write not approved");
        string memory migration =
            vm.readFile(string.concat(vm.projectRoot(), "/deployments/mainnet-tail-fee-migration.json"));
        PoolFactory factory = PoolFactory(vm.parseJsonAddress(migration, ".poolFactory"));
        PoolRegistry registry = factory.registry();
        address manager = vm.parseJsonAddress(migration, ".positionManagerV2");
        FeeSplitter splitter = FeeSplitter(vm.parseJsonAddress(migration, ".feeSplitter"));

        require(
            _implementation(address(factory)) == vm.parseJsonAddress(migration, ".poolFactoryImplementation"),
            "factory implementation mismatch"
        );
        require(
            _implementation(manager) == vm.parseJsonAddress(migration, ".positionManagerV2Implementation"),
            "manager implementation mismatch"
        );
        require(
            _implementation(address(splitter)) == vm.parseJsonAddress(migration, ".feeSplitterImplementation"),
            "splitter implementation mismatch"
        );
        require(splitter.positionManager() == manager, "position manager mismatch");
        require(splitter.tailRewardBps() == 1_000, "tail reward inactive");
        require(factory.protocolFeeRecipient() == address(splitter), "future fee recipient mismatch");
        require(
            address(factory.dlmmDeployer()) == vm.parseJsonAddress(migration, ".dlmmPoolV2Deployer"),
            "dlmm deployer mismatch"
        );

        string memory key = "tailFeeVerification";
        vm.serializeString(key, "network", "mainnet");
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeUint(key, "verifiedAtBlock", block.number);
        vm.serializeAddress(key, "poolFactory", address(factory));
        vm.serializeAddress(key, "poolFactoryImplementation", _implementation(address(factory)));
        vm.serializeAddress(key, "positionManagerV2", manager);
        vm.serializeAddress(key, "positionManagerV2Implementation", _implementation(manager));
        vm.serializeAddress(key, "feeSplitter", address(splitter));
        vm.serializeAddress(key, "feeSplitterImplementation", _implementation(address(splitter)));
        vm.serializeAddress(key, "feeSplitterPositionManager", splitter.positionManager());
        vm.serializeUint(key, "tailRewardBps", splitter.tailRewardBps());
        vm.serializeAddress(key, "poolFactoryFeeRecipient", factory.protocolFeeRecipient());

        uint256 poolCount = vm.parseJsonUint(migration, ".poolCount");
        vm.serializeUint(key, "replacementPoolCount", poolCount);
        for (uint256 i; i < poolCount; ++i) {
            string memory prefix = string.concat(".pool", vm.toString(i));
            address legacy = vm.parseJsonAddress(migration, string.concat(prefix, "Expected"));
            address tokenA = vm.parseJsonAddress(migration, string.concat(prefix, "TokenA"));
            address tokenB = vm.parseJsonAddress(migration, string.concat(prefix, "TokenB"));
            uint24 feePips = uint24(vm.parseJsonUint(migration, string.concat(prefix, "FeePips")));
            uint16 binStepBps = uint16(vm.parseJsonUint(migration, string.concat(prefix, "BinStepBps")));
            PoolKey memory poolKey = PoolKeyLib.normalize(tokenA, tokenB, PoolModel.DLMM, feePips, binStepBps);
            address replacement = registry.poolById(PoolKeyLib.id(poolKey));

            require(replacement != address(0) && replacement != legacy, "canonical pool not replaced");
            require(DlmmPoolV2(legacy).paused(), "legacy pool not paused");
            require(registry.isRegisteredPool(legacy), "legacy pool orphaned");
            require(registry.isRegisteredPool(replacement), "replacement not registered");
            require(DlmmPoolV2(replacement).protocolFeeRecipient() == address(splitter), "pool fee recipient mismatch");
            require(
                DlmmPoolV2(replacement).protocolFeeSharePips() == factory.protocolFeeSharePips(), "fee share mismatch"
            );
            require(
                DlmmPoolV2(replacement).reserveCap0() == factory.tokenReserveCaps(poolKey.token0), "token0 cap mismatch"
            );
            require(
                DlmmPoolV2(replacement).reserveCap1() == factory.tokenReserveCaps(poolKey.token1), "token1 cap mismatch"
            );
            // Getter calls prove the replacement bytecode exposes the v3 fee-growth surface.
            DlmmPoolV2(replacement).protocolFeeGrowth0X128(DlmmPoolV2(replacement).activeBin());
            DlmmPoolV2(replacement).protocolFeeGrowth1X128(DlmmPoolV2(replacement).activeBin());

            string memory outputPrefix = string.concat("pool", vm.toString(i));
            vm.serializeString(key, string.concat(outputPrefix, "Pair"), _pairLabel(i));
            vm.serializeAddress(key, string.concat(outputPrefix, "TokenA"), tokenA);
            vm.serializeAddress(key, string.concat(outputPrefix, "TokenB"), tokenB);
            vm.serializeAddress(key, string.concat(outputPrefix, "Legacy"), legacy);
            vm.serializeBool(key, string.concat(outputPrefix, "LegacyPaused"), DlmmPoolV2(legacy).paused());
            vm.serializeInt(key, string.concat(outputPrefix, "LegacyActiveBin"), DlmmPoolV2(legacy).activeBin());
            vm.serializeAddress(key, string.concat(outputPrefix, "Replacement"), replacement);
            vm.serializeInt(
                key, string.concat(outputPrefix, "ReplacementActiveBin"), DlmmPoolV2(replacement).activeBin()
            );
            vm.serializeBool(
                key, string.concat(outputPrefix, "ReplacementCanonical"), registry.isRegisteredPool(replacement)
            );
        }
        json = vm.serializeBool(key, "verified", true);
        vm.writeJson(json, string.concat(vm.projectRoot(), "/deployments/mainnet-tail-fee-verification.json"));
    }

    function _implementation(address proxy) private view returns (address) {
        return address(uint160(uint256(vm.load(proxy, IMPLEMENTATION_SLOT))));
    }

    function _pairLabel(uint256 index) private pure returns (string memory) {
        if (index == 0) return "WETH/USDG";
        if (index == 1) return "FEM/USDG";
        if (index == 2) return "DELTA/WETH";
        return "UNKNOWN";
    }
}

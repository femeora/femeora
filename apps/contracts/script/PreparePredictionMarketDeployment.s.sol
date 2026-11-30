// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ManualResolver} from "../src/prediction/ManualResolver.sol";
import {MarketFactory} from "../src/prediction/MarketFactory.sol";

interface PredictionDeployVm {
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
    function serializeAddress(string calldata objectKey, string calldata valueKey, address value) external returns (string memory);
    function serializeString(string calldata objectKey, string calldata valueKey, string calldata value) external returns (string memory);
    function serializeUint(string calldata objectKey, string calldata valueKey, uint256 value) external returns (string memory);
    function writeJson(string calldata json, string calldata path) external;
}

/// @notice Deploys the isolated prediction-market stack. It never upgrades or mutates
/// the existing pool, router, position, launch, or fee-splitter contracts.
contract PreparePredictionMarketDeployment {
    PredictionDeployVm private constant vm = PredictionDeployVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external returns (ManualResolver resolver, MarketFactory factory) {
        require(keccak256(bytes(vm.envString("APP_NETWORK"))) == keccak256("mainnet") && block.chainid == 4_663, "mainnet only");
        require(vm.envBool("PREDICTION_MAINNET_DEPLOYMENT_APPROVED"), "prediction deployment locked");
        require(vm.envBool("PREDICTION_EXTERNAL_AUDIT_APPROVED"), "external audit required");
        require(vm.envBool("WRITE_PREDICTION_MANIFEST"), "manifest write required");

        uint256 privateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(privateKey != 0 && vm.addr(privateKey) == deployer, "deployer mismatch");

        string memory root = vm.projectRoot();
        string memory core = vm.readFile(string.concat(root, "/deployments/mainnet.json"));
        string memory governance = vm.readFile(string.concat(root, "/deployments/mainnet-governance.json"));
        address feeSplitter = vm.parseJsonAddress(core, ".feeSplitter");
        address governanceSafe = vm.parseJsonAddress(governance, ".governanceSafe");
        address timelock = vm.parseJsonAddress(governance, ".protocolTimelock");
        address usdg = vm.envAddress("QUOTE_TOKEN_ADDRESS");
        require(feeSplitter.code.length != 0 && governanceSafe.code.length != 0 && timelock.code.length != 0 && usdg.code.length != 0, "dependency missing");

        vm.startBroadcast(privateKey);
        resolver = new ManualResolver(deployer, uint64(vm.envUint("PREDICTION_CHALLENGE_WINDOW_SECONDS")));
        factory = new MarketFactory(
            usdg,
            address(resolver),
            deployer,
            feeSplitter,
            uint16(vm.envUint("PREDICTION_PROTOCOL_FEE_SHARE_BPS")),
            vm.envUint("PREDICTION_MAX_MARKET_COLLATERAL_CAP"),
            vm.envUint("PREDICTION_GLOBAL_COLLATERAL_CAP")
        );
        resolver.setRegistrar(address(factory), true);
        resolver.setCommittee(governanceSafe);
        factory.setAdministrator(timelock);
        vm.stopBroadcast();

        string memory key = "predictionMarkets";
        vm.serializeString(key, "network", "mainnet");
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeAddress(key, "collateral", usdg);
        vm.serializeAddress(key, "feeSplitter", feeSplitter);
        vm.serializeAddress(key, "governanceSafe", governanceSafe);
        vm.serializeAddress(key, "administrator", timelock);
        vm.serializeAddress(key, "resolver", address(resolver));
        vm.serializeUint(key, "deploymentBlock", block.number);
        string memory json = vm.serializeAddress(key, "marketFactory", address(factory));
        vm.writeJson(json, string.concat(root, "/deployments/mainnet-prediction-markets.json"));
    }
}

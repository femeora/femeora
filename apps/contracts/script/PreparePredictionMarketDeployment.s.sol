// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ManualResolver} from "../src/prediction/ManualResolver.sol";
import {MarketFactory} from "../src/prediction/MarketFactory.sol";
import {PredictionFeeCollector} from "../src/prediction/PredictionFeeCollector.sol";
import {
    PredictionPoolDeployer,
    PredictionRouterDeployer,
    PredictionVaultDeployer
} from "../src/prediction/PredictionComponentDeployers.sol";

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
    function serializeAddress(string calldata objectKey, string calldata valueKey, address value)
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

interface IFeeSplitterTreasury {
    function treasury() external view returns (address);
}

/// @notice Deploys the isolated prediction-market stack. It never upgrades or mutates
/// the existing pool, router, position, launch, or fee-splitter contracts.
contract PreparePredictionMarketDeployment {
    PredictionDeployVm private constant vm =
        PredictionDeployVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    struct Dependencies {
        address feeSplitter;
        address treasury;
        address governanceSafe;
        address timelock;
        address usdg;
    }

    struct Deployment {
        PredictionVaultDeployer vaultDeployer;
        PredictionPoolDeployer poolDeployer;
        PredictionRouterDeployer routerDeployer;
        PredictionFeeCollector feeCollector;
        ManualResolver resolver;
        MarketFactory factory;
    }

    function run() external returns (ManualResolver resolver, MarketFactory factory) {
        require(
            keccak256(bytes(vm.envString("APP_NETWORK"))) == keccak256("mainnet") && block.chainid == 4_663,
            "mainnet only"
        );
        require(vm.envBool("PREDICTION_MAINNET_DEPLOYMENT_APPROVED"), "prediction deployment locked");
        require(vm.envBool("PREDICTION_EXTERNAL_AUDIT_APPROVED"), "external audit required");
        require(vm.envBool("WRITE_PREDICTION_MANIFEST"), "manifest write required");

        uint256 privateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(privateKey != 0 && vm.addr(privateKey) == deployer, "deployer mismatch");

        string memory root = vm.projectRoot();
        Dependencies memory dependencies = _loadDependencies(root);
        require(
            dependencies.feeSplitter.code.length != 0 && dependencies.governanceSafe.code.length != 0
                && dependencies.timelock.code.length != 0 && dependencies.usdg.code.length != 0
                && dependencies.treasury != address(0),
            "dependency missing"
        );

        vm.startBroadcast(privateKey);
        Deployment memory deployment = _deploy(dependencies, deployer);
        vm.stopBroadcast();
        _writeManifest(root, dependencies, deployment);
        resolver = deployment.resolver;
        factory = deployment.factory;
    }

    function _loadDependencies(string memory root) private view returns (Dependencies memory dependencies) {
        string memory core = vm.readFile(string.concat(root, "/deployments/mainnet.json"));
        string memory governance = vm.readFile(string.concat(root, "/deployments/mainnet-governance.json"));
        dependencies.feeSplitter = vm.parseJsonAddress(core, ".feeSplitter");
        dependencies.treasury = IFeeSplitterTreasury(dependencies.feeSplitter).treasury();
        dependencies.governanceSafe = vm.parseJsonAddress(governance, ".governanceSafe");
        dependencies.timelock = vm.parseJsonAddress(governance, ".protocolTimelock");
        dependencies.usdg = vm.envAddress("QUOTE_TOKEN_ADDRESS");
    }

    function _deploy(Dependencies memory dependencies, address deployer)
        private
        returns (Deployment memory deployment)
    {
        deployment.vaultDeployer = new PredictionVaultDeployer();
        deployment.poolDeployer = new PredictionPoolDeployer();
        deployment.routerDeployer = new PredictionRouterDeployer();
        deployment.feeCollector = new PredictionFeeCollector(dependencies.treasury);
        deployment.resolver = new ManualResolver(deployer, uint64(vm.envUint("PREDICTION_CHALLENGE_WINDOW_SECONDS")));
        deployment.factory = new MarketFactory(
            dependencies.usdg,
            address(deployment.resolver),
            deployer,
            address(deployment.feeCollector),
            uint16(vm.envUint("PREDICTION_PROTOCOL_FEE_SHARE_BPS")),
            vm.envUint("PREDICTION_MAX_MARKET_COLLATERAL_CAP"),
            vm.envUint("PREDICTION_GLOBAL_COLLATERAL_CAP"),
            address(deployment.vaultDeployer),
            address(deployment.poolDeployer),
            address(deployment.routerDeployer)
        );
        deployment.resolver.setRegistrar(address(deployment.factory), true);
        deployment.resolver.setCommittee(dependencies.governanceSafe);
        deployment.factory.setAdministrator(dependencies.timelock);
    }

    function _writeManifest(string memory root, Dependencies memory dependencies, Deployment memory deployment)
        private
    {
        string memory key = "predictionMarkets";
        vm.serializeString(key, "network", "mainnet");
        vm.serializeUint(key, "chainId", block.chainid);
        vm.serializeAddress(key, "collateral", dependencies.usdg);
        vm.serializeAddress(key, "feeSplitter", dependencies.feeSplitter);
        vm.serializeAddress(key, "treasury", dependencies.treasury);
        vm.serializeAddress(key, "protocolFeeRecipient", address(deployment.feeCollector));
        vm.serializeAddress(key, "governanceSafe", dependencies.governanceSafe);
        vm.serializeAddress(key, "administrator", dependencies.timelock);
        vm.serializeAddress(key, "vaultDeployer", address(deployment.vaultDeployer));
        vm.serializeAddress(key, "poolDeployer", address(deployment.poolDeployer));
        vm.serializeAddress(key, "routerDeployer", address(deployment.routerDeployer));
        vm.serializeAddress(key, "resolver", address(deployment.resolver));
        vm.serializeUint(key, "deploymentBlock", block.number);
        string memory json = vm.serializeAddress(key, "marketFactory", address(deployment.factory));
        vm.writeJson(json, string.concat(root, "/deployments/mainnet-prediction-markets.json"));
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ManualResolver} from "../src/prediction/ManualResolver.sol";
import {MarketFactory} from "../src/prediction/MarketFactory.sol";

interface PredictionVerifyVm {
    function envString(string calldata name) external view returns (string memory);
    function projectRoot() external view returns (string memory);
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
}

/// @notice Read-only verification for the isolated mainnet prediction stack.
contract VerifyPredictionMarketDeployment {
    PredictionVerifyVm private constant vm = PredictionVerifyVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function run() external view {
        require(keccak256(bytes(vm.envString("APP_NETWORK"))) == keccak256("mainnet") && block.chainid == 4_663, "mainnet only");
        string memory root = vm.projectRoot();
        string memory manifest = vm.readFile(string.concat(root, "/deployments/mainnet-prediction-markets.json"));
        address factoryAddress = vm.parseJsonAddress(manifest, ".marketFactory");
        address resolverAddress = vm.parseJsonAddress(manifest, ".resolver");
        address collateral = vm.parseJsonAddress(manifest, ".collateral");
        address feeSplitter = vm.parseJsonAddress(manifest, ".feeSplitter");
        address governanceSafe = vm.parseJsonAddress(manifest, ".governanceSafe");
        address administrator = vm.parseJsonAddress(manifest, ".administrator");

        require(factoryAddress.code.length != 0 && resolverAddress.code.length != 0, "prediction code missing");
        MarketFactory factory = MarketFactory(factoryAddress);
        ManualResolver resolver = ManualResolver(resolverAddress);
        require(factory.collateral() == collateral, "collateral mismatch");
        require(address(factory.resolver()) == resolverAddress, "resolver mismatch");
        require(factory.protocolFeeRecipient() == feeSplitter, "fee recipient mismatch");
        require(factory.administrator() == administrator, "administrator mismatch");
        require(resolver.committee() == governanceSafe, "committee mismatch");
        require(resolver.isRegistrar(factoryAddress), "factory not registrar");
        require(factory.maximumMarketCollateralCap() != 0, "market cap missing");
        require(factory.globalCollateralCap() >= factory.maximumMarketCollateralCap(), "global cap invalid");
        require(resolver.challengeWindow() != 0, "challenge window missing");
    }
}

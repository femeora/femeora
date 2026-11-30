// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ConditionalVault} from "./ConditionalVault.sol";
import {DlmmPredictionPool} from "./DlmmPredictionPool.sol";
import {PredictionRouter} from "./PredictionRouter.sol";

/// @notice Isolates vault creation code so MarketFactory stays below EIP-170.
contract PredictionVaultDeployer {
    function deploy(
        address collateral,
        uint8 collateralDecimals,
        address resolver,
        address collateralController,
        uint64 resolutionDeadline,
        uint256 collateralCap,
        string calldata symbol
    ) external returns (ConditionalVault vault) {
        vault = new ConditionalVault(
            collateral, collateralDecimals, resolver, collateralController, resolutionDeadline, collateralCap, symbol
        );
    }
}

/// @notice Isolates prediction-pool creation code so MarketFactory stays below EIP-170.
contract PredictionPoolDeployer {
    struct PoolConfig {
        address vault;
        uint256 tickX18;
        uint16 initialActiveBin;
        uint64 tradingCloseTime;
        uint16 baseFeeBps;
        uint16 maxTimeFeeBps;
        uint64 timeFeeWindow;
        address administrator;
        address protocolFeeRecipient;
        uint16 protocolFeeShareBps;
    }

    function deploy(PoolConfig calldata config) external returns (DlmmPredictionPool pool) {
        pool = new DlmmPredictionPool(
            config.vault,
            config.tickX18,
            config.initialActiveBin,
            config.tradingCloseTime,
            config.baseFeeBps,
            config.maxTimeFeeBps,
            config.timeFeeWindow,
            config.administrator,
            config.protocolFeeRecipient,
            config.protocolFeeShareBps
        );
    }
}

/// @notice Isolates router creation code so MarketFactory stays below EIP-170.
contract PredictionRouterDeployer {
    function deploy(address vault, address pool) external returns (PredictionRouter router) {
        router = new PredictionRouter(vault, pool);
    }
}

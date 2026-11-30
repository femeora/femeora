// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TokenTransfer} from "../libraries/TokenTransfer.sol";
import {ReentrancyGuard} from "../security/ReentrancyGuard.sol";

interface IPredictionProtocolFeePool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function collectProtocolFees() external returns (uint256 amount0, uint256 amount1);
}

/// @notice Permissionless collector for prediction pools while they do not yet
/// participate in position-based tail rewards.
contract PredictionFeeCollector is ReentrancyGuard {
    using TokenTransfer for address;

    error InvalidConfiguration();

    address public immutable treasury;

    event PredictionProtocolFeesCollected(
        address indexed pool, address indexed token0, uint256 amount0, address token1, uint256 amount1
    );

    constructor(address treasury_) {
        if (treasury_ == address(0)) revert InvalidConfiguration();
        treasury = treasury_;
    }

    function collect(address pool) external nonReentrant returns (uint256 amount0, uint256 amount1) {
        if (pool == address(0)) revert InvalidConfiguration();
        address token0 = IPredictionProtocolFeePool(pool).token0();
        address token1 = IPredictionProtocolFeePool(pool).token1();
        (amount0, amount1) = IPredictionProtocolFeePool(pool).collectProtocolFees();
        if (amount0 != 0) token0.pushExact(treasury, amount0);
        if (amount1 != 0) token1.pushExact(treasury, amount1);
        emit PredictionProtocolFeesCollected(pool, token0, amount0, token1, amount1);
    }
}

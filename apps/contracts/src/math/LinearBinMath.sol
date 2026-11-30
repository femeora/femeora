// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FullMath} from "./FullMath.sol";

/// @notice Fixed-point math for bounded prediction-market prices.
/// @dev Prices are linear and expressed as collateral per outcome token in X18.
library LinearBinMath {
    uint256 internal constant SCALE = 1e18;
    uint256 internal constant BPS = 10_000;
    uint256 internal constant MAX_TOTAL_FEE_BPS = 1_000;

    error InvalidTick();
    error BinOutOfRange();
    error InvalidFeeConfig();

    function binCount(uint256 tickX18) internal pure returns (uint256 count) {
        if (tickX18 == 0 || tickX18 >= SCALE || SCALE % tickX18 != 0) revert InvalidTick();
        return SCALE / tickX18;
    }

    /// @notice Price for a tradable bin. Bin zero and the terminal bin are excluded.
    function priceFromBin(uint256 binId, uint256 tickX18) internal pure returns (uint256 priceX18) {
        uint256 count = binCount(tickX18);
        if (binId == 0 || binId >= count) revert BinOutOfRange();
        return binId * tickX18;
    }

    /// @notice Greatest tradable bin at or below a price, clamped away from 0 and 1.
    function binFromPrice(uint256 priceX18, uint256 tickX18) internal pure returns (uint256 binId) {
        uint256 count = binCount(tickX18);
        if (priceX18 < tickX18) return 1;
        if (priceX18 >= SCALE - tickX18) return count - 1;
        return priceX18 / tickX18;
    }

    /// @notice Collateral required for outcome tokens. Rounded up against the buyer.
    function collateralForOutcome(uint256 outcomeAmount, uint256 priceX18)
        internal
        pure
        returns (uint256 collateralAmount)
    {
        if (priceX18 == 0 || priceX18 >= SCALE) revert BinOutOfRange();
        return FullMath.mulDivRoundingUp(outcomeAmount, priceX18, SCALE);
    }

    /// @notice Outcome tokens received for collateral. Rounded down against the buyer.
    function outcomeForCollateral(uint256 collateralAmount, uint256 priceX18)
        internal
        pure
        returns (uint256 outcomeAmount)
    {
        if (priceX18 == 0 || priceX18 >= SCALE) revert BinOutOfRange();
        return FullMath.mulDiv(collateralAmount, SCALE, priceX18);
    }

    /// @notice Value of a bin in collateral units, rounded down.
    function liquidityValue(uint256 outcomeAmount, uint256 collateralAmount, uint256 priceX18)
        internal
        pure
        returns (uint256 value)
    {
        if (priceX18 == 0 || priceX18 >= SCALE) revert BinOutOfRange();
        return collateralAmount + FullMath.mulDiv(outcomeAmount, priceX18, SCALE);
    }

    /// @notice Quadratic fee ramp during the configured pre-close window.
    function timeFeeBps(uint256 remainingSeconds, uint256 windowSeconds, uint256 maxTimeFeeBps)
        internal
        pure
        returns (uint256 feeBps)
    {
        if (windowSeconds == 0 || maxTimeFeeBps > MAX_TOTAL_FEE_BPS) revert InvalidFeeConfig();
        if (remainingSeconds >= windowSeconds) return 0;
        uint256 elapsed = windowSeconds - remainingSeconds;
        uint256 progressX18 = FullMath.mulDiv(elapsed, SCALE, windowSeconds);
        return FullMath.mulDiv(maxTimeFeeBps, progressX18 * progressX18, SCALE * SCALE);
    }

    function totalFeeBps(uint256 baseFeeBps, uint256 timeFee, uint256 volatilityFeeBps)
        internal
        pure
        returns (uint256 feeBps)
    {
        if (baseFeeBps > MAX_TOTAL_FEE_BPS || timeFee > MAX_TOTAL_FEE_BPS || volatilityFeeBps > MAX_TOTAL_FEE_BPS) {
            revert InvalidFeeConfig();
        }
        uint256 total = baseFeeBps + timeFee + volatilityFeeBps;
        return total > MAX_TOTAL_FEE_BPS ? MAX_TOTAL_FEE_BPS : total;
    }

    /// @notice Fee rounds up so a trader can never receive more than the quoted net amount.
    function feeAmount(uint256 amount, uint256 feeBps) internal pure returns (uint256) {
        if (feeBps > MAX_TOTAL_FEE_BPS) revert InvalidFeeConfig();
        return FullMath.mulDivRoundingUp(amount, feeBps, BPS);
    }
}

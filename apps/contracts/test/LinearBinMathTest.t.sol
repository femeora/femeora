// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LinearBinMath} from "../src/math/LinearBinMath.sol";

contract LinearBinMathTest {
    uint256 private constant SCALE = 1e18;
    uint64 private constant LCG_MULTIPLIER = 6_364_136_223_846_793_005;
    uint64 private constant LCG_INCREMENT = 1_442_695_040_888_963_407;

    function test_GoldenVectorsMatchPredictionSdk() public pure {
        require(LinearBinMath.binCount(1e16) == 100, "one-cent count");
        require(LinearBinMath.priceFromBin(1, 1e16) == 1e16, "one cent");
        require(LinearBinMath.priceFromBin(55, 1e16) == 55e16, "fifty-five cents");
        require(LinearBinMath.priceFromBin(99, 1e16) == 99e16, "ninety-nine cents");
        require(LinearBinMath.binFromPrice(555e15, 1e16) == 55, "floor bin");
        require(LinearBinMath.binFromPrice(0, 1e16) == 1, "lower clamp");
        require(LinearBinMath.binFromPrice(1e18, 1e16) == 99, "upper clamp");
        require(LinearBinMath.outcomeForCollateral(1_000_000, 25e16) == 4_000_000, "buy outcome");
        require(LinearBinMath.collateralForOutcome(4_000_001, 25e16) == 1_000_001, "sell outcome");
        require(LinearBinMath.liquidityValue(4_000_000, 1_000_000, 25e16) == 2_000_000, "liquidity");
    }

    function test_TimeFeeBoundariesAndCap() public pure {
        require(LinearBinMath.timeFeeBps(72 hours, 72 hours, 300) == 0, "outside window");
        require(LinearBinMath.timeFeeBps(36 hours, 72 hours, 300) == 75, "half window");
        require(LinearBinMath.timeFeeBps(0, 72 hours, 300) == 300, "at close");
        require(LinearBinMath.totalFeeBps(50, 300, 800) == 1_000, "fee cap");
        require(LinearBinMath.feeAmount(1, 50) == 1, "round fee up");
    }

    /// @dev Uses the same LCG and assertions as packages/sdk/src/prediction-math.test.ts.
    function test_OneThousandDeterministicDifferentialStates() public pure {
        uint64 state = 0x46454d454f5241;
        uint256[3] memory ticks = [uint256(1e16), uint256(5e15), uint256(1e15)];
        for (uint256 i; i < 1_000; ++i) {
            state = _next(state);
            uint256 tick = ticks[uint256(state) % ticks.length];
            uint256 count = SCALE / tick;
            state = _next(state);
            uint256 binId = 1 + (uint256(state) % (count - 1));
            state = _next(state);
            uint256 amount = 1 + (uint256(state) % 1e24);
            uint256 price = binId * tick;

            require(LinearBinMath.priceFromBin(binId, tick) == price, "price mismatch");
            require(LinearBinMath.binFromPrice(price, tick) == binId, "bin mismatch");
            require(LinearBinMath.outcomeForCollateral(amount, price) == amount * SCALE / price, "buy mismatch");
            require(
                LinearBinMath.collateralForOutcome(amount, price) == (amount * price + SCALE - 1) / SCALE,
                "sell mismatch"
            );
        }
    }

    function _next(uint64 state) private pure returns (uint64) {
        unchecked {
            return state * LCG_MULTIPLIER + LCG_INCREMENT;
        }
    }
}

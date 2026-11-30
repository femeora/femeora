// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ConditionalVault} from "../src/prediction/ConditionalVault.sol";
import {DlmmPredictionPool} from "../src/prediction/DlmmPredictionPool.sol";
import {OutcomeToken} from "../src/prediction/OutcomeToken.sol";
import {PredictionFeeCollector} from "../src/prediction/PredictionFeeCollector.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface PredictionPoolVm {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert(bytes4) external;
}

contract DlmmPredictionPoolTest {
    PredictionPoolVm private constant vm = PredictionPoolVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant ALICE = address(0xA11CE);
    address private constant TREASURY = address(0x7EA5);

    MockERC20 private collateral;
    ConditionalVault private vault;
    OutcomeToken private yes;
    DlmmPredictionPool private pool;
    PredictionFeeCollector private feeCollector;
    uint64 private closeTime;

    function setUp() public {
        collateral = new MockERC20("Global Dollar", "USDG", 6);
        closeTime = uint64(block.timestamp + 3 days);
        vault = new ConditionalVault(
            address(collateral), 6, address(this), address(0), uint64(block.timestamp + 7 days), 5_000e6, "ETH-5K"
        );
        yes = vault.yesToken();
        feeCollector = new PredictionFeeCollector(TREASURY);
        pool = new DlmmPredictionPool(
            address(vault), 1e16, 50, closeTime, 50, 300, 72 hours, address(this), address(feeCollector), 2_000
        );

        collateral.mint(ALICE, 1_000e6);
        vm.prank(ALICE);
        collateral.approve(address(vault), type(uint256).max);
        vm.prank(ALICE);
        vault.split(300e6, ALICE);
        vm.prank(ALICE);
        collateral.approve(address(pool), type(uint256).max);
        vm.prank(ALICE);
        yes.approve(address(pool), type(uint256).max);
    }

    function test_AddLiquidityAndBuyThenSellYes() public {
        _addActiveLiquidity(100e6, 100e6);

        vm.prank(ALICE);
        (uint256 bought, uint16 buyBins) = pool.swapExactInput(true, 10e6, 19_900_000, 10, ALICE, block.timestamp + 1);
        require(bought == 19_900_000, "buy output");
        require(buyBins == 1 && pool.activeBin() == 50, "buy active bin");
        require(pool.protocolCollateralFees() == 10_000, "collateral protocol fee");

        vm.prank(ALICE);
        (uint256 sold, uint16 sellBins) = pool.swapExactInput(false, 10e6, 4_975_000, 10, ALICE, block.timestamp + 1);
        require(sold == 4_975_000, "sell output");
        require(sellBins == 1 && pool.activeBin() == 50, "sell active bin");
        require(pool.protocolOutcomeFees() == 10_000, "outcome protocol fee");
    }

    function test_ExactOutputQuoteMatchesExecution() public {
        _addActiveLiquidity(100e6, 100e6);
        (uint256 quotedInput, uint16 quotedBins) = pool.quoteExactOutput(true, 20e6, 10);
        require(quotedInput == 10_050_252, "quoted collateral");
        require(quotedBins == 1, "quoted bins");

        vm.prank(ALICE);
        (uint256 amountIn, uint16 bins) = pool.swapExactOutput(true, 20e6, quotedInput, 10, ALICE, block.timestamp + 1);
        require(amountIn == quotedInput && bins == quotedBins, "quote execution parity");
    }

    function test_ProtocolFeesCanBeCollectedPermissionlesslyWithoutTailReserve() public {
        _addActiveLiquidity(100e6, 100e6);
        vm.prank(ALICE);
        pool.swapExactInput(true, 10e6, 19_900_000, 10, ALICE, block.timestamp + 1);
        uint256 treasuryBefore = collateral.balanceOf(TREASURY);
        (, uint256 collateralFees) = feeCollector.collect(address(pool));
        require(collateralFees == 10_000, "collected collateral fee");
        require(collateral.balanceOf(TREASURY) == treasuryBefore + collateralFees, "treasury received");
        require(pool.protocolCollateralFees() == 0, "pool fees cleared");
    }

    function test_ExactInputQuoteMatchesExecution() public {
        _addActiveLiquidity(100e6, 100e6);
        (uint256 quotedOutput, uint16 quotedBins) = pool.quoteExactInput(true, 10e6, 10);
        require(quotedOutput == 19_900_000, "quoted outcome");
        require(quotedBins == 1, "quoted bins");

        vm.prank(ALICE);
        (uint256 amountOut, uint16 bins) = pool.swapExactInput(true, 10e6, quotedOutput, 10, ALICE, block.timestamp + 1);
        require(amountOut == quotedOutput && bins == quotedBins, "quote execution parity");
    }

    function test_SingleSidedLiquidityRulesFollowActivePrice() public {
        DlmmPredictionPool.AddBin[] memory additions = new DlmmPredictionPool.AddBin[](2);
        additions[0] = DlmmPredictionPool.AddBin(40, 0, 20e6, 0);
        additions[1] = DlmmPredictionPool.AddBin(60, 20e6, 0, 0);
        vm.prank(ALICE);
        pool.addLiquidityBatch(bytes32("two-sided"), additions, 50, ALICE, block.timestamp + 1);

        (uint128 belowOutcome, uint128 belowCollateral,,) = pool.binState(40);
        (uint128 aboveOutcome, uint128 aboveCollateral,,) = pool.binState(60);
        require(belowOutcome == 0 && belowCollateral == 20e6, "bid bin");
        require(aboveOutcome == 20e6 && aboveCollateral == 0, "ask bin");

        DlmmPredictionPool.AddBin[] memory invalid = new DlmmPredictionPool.AddBin[](1);
        invalid[0] = DlmmPredictionPool.AddBin(40, 1e6, 0, 0);
        vm.expectRevert(DlmmPredictionPool.InvalidAmount.selector);
        vm.prank(ALICE);
        pool.addLiquidityBatch(bytes32("invalid"), invalid, 50, ALICE, block.timestamp + 1);
    }

    function test_CloseBlocksTradingAndAddingButRemovalRemainsAvailable() public {
        _addActiveLiquidity(50e6, 50e6);
        uint256 shares = pool.sharesOf(50, ALICE);
        vm.warp(closeTime);
        require(uint8(pool.marketState()) == uint8(DlmmPredictionPool.MarketState.Closed), "closed");

        vm.expectRevert(DlmmPredictionPool.MarketNotTrading.selector);
        vm.prank(ALICE);
        pool.swapExactInput(true, 1e6, 0, 1, ALICE, block.timestamp + 1);

        DlmmPredictionPool.AddBin[] memory additions = new DlmmPredictionPool.AddBin[](1);
        additions[0] = DlmmPredictionPool.AddBin(50, 1e6, 1e6, 0);
        vm.expectRevert(DlmmPredictionPool.MarketNotTrading.selector);
        vm.prank(ALICE);
        pool.addLiquidityBatch(bytes32("late"), additions, 50, ALICE, block.timestamp + 1);

        DlmmPredictionPool.RemoveBin[] memory removals = new DlmmPredictionPool.RemoveBin[](1);
        removals[0] = DlmmPredictionPool.RemoveBin(50, shares, 0, 0);
        vm.prank(ALICE);
        (uint256 outcomeAmount, uint256 collateralAmount) =
            pool.removeLiquidityBatch(bytes32("remove"), removals, 0, 0, ALICE, uint256(closeTime) + 1);
        require(outcomeAmount != 0 && collateralAmount != 0, "removed after close");
    }

    function test_ResolvedVaultMovesPoolToResolvedState() public {
        vault.resolve(1e18, 0);
        require(uint8(pool.marketState()) == uint8(DlmmPredictionPool.MarketState.Resolved), "resolved state");
        vm.expectRevert(DlmmPredictionPool.MarketNotTrading.selector);
        vm.prank(ALICE);
        pool.swapExactInput(true, 1e6, 0, 1, ALICE, block.timestamp + 1);
    }

    function test_RemoveAndRedeemBurnsLosingOutcomeAndReturnsPoolCollateral() public {
        _addActiveLiquidity(50e6, 50e6);
        uint256 shares = pool.sharesOf(50, ALICE);
        vault.resolve(0, 1e18);
        DlmmPredictionPool.RemoveBin[] memory removals = new DlmmPredictionPool.RemoveBin[](1);
        removals[0] = DlmmPredictionPool.RemoveBin(50, shares, 0, 0);
        uint256 collateralBefore = collateral.balanceOf(ALICE);
        vm.prank(ALICE);
        (uint256 outcomeAmount, uint256 poolCollateral, uint256 redeemedCollateral) =
            pool.removeAndRedeemBatch(bytes32("remove-loser"), removals, 0, 0, ALICE, block.timestamp + 1);
        require(outcomeAmount == 50e6, "outcome removed");
        require(poolCollateral == 50e6 && redeemedCollateral == 0, "losing outcome payout");
        require(collateral.balanceOf(ALICE) == collateralBefore + 50e6, "pool collateral returned");
        require(pool.sharesOf(50, ALICE) == 0, "position removed");
    }

    function test_TimeFeeRisesQuadraticallyTowardClose() public {
        require(pool.currentFeeBps() == 50, "outside fee window boundary");
        vm.warp(uint256(closeTime) - 36 hours);
        require(pool.currentFeeBps() == 125, "half-window fee");
        vm.warp(uint256(closeTime) - 1);
        require(pool.currentFeeBps() == 349, "near-close fee");
    }

    function _addActiveLiquidity(uint256 outcomeAmount, uint256 collateralAmount) private {
        DlmmPredictionPool.AddBin[] memory additions = new DlmmPredictionPool.AddBin[](1);
        additions[0] = DlmmPredictionPool.AddBin(50, outcomeAmount, collateralAmount, 0);
        vm.prank(ALICE);
        pool.addLiquidityBatch(bytes32("active"), additions, 50, ALICE, block.timestamp + 1);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ConditionalVault} from "../src/prediction/ConditionalVault.sol";
import {DlmmPredictionPool} from "../src/prediction/DlmmPredictionPool.sol";
import {ManualResolver} from "../src/prediction/ManualResolver.sol";
import {MarketFactory} from "../src/prediction/MarketFactory.sol";
import {OutcomeToken} from "../src/prediction/OutcomeToken.sol";
import {PredictionRouter} from "../src/prediction/PredictionRouter.sol";
import {
    PredictionPoolDeployer,
    PredictionRouterDeployer,
    PredictionVaultDeployer
} from "../src/prediction/PredictionComponentDeployers.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface PredictionFlowVm {
    function prank(address) external;
    function warp(uint256) external;
}

contract PredictionMarketFlowTest {
    PredictionFlowVm private constant vm = PredictionFlowVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant ALICE = address(0xA11CE);
    address private constant BOB = address(0xB0B);
    address private constant CREATOR = address(0xC0FFEE);
    address private constant TREASURY = address(0x7EA5);

    function test_PermissionlessCreateTradeLiquidityCloseDisputeResolveAndRedeem() public {
        MockERC20 collateral = new MockERC20("Global Dollar", "USDG", 6);
        ManualResolver resolver = new ManualResolver(address(this), 24 hours);
        PredictionVaultDeployer vaultDeployer = new PredictionVaultDeployer();
        PredictionPoolDeployer poolDeployer = new PredictionPoolDeployer();
        PredictionRouterDeployer routerDeployer = new PredictionRouterDeployer();
        MarketFactory factory = new MarketFactory(
            address(collateral),
            address(resolver),
            address(this),
            TREASURY,
            2_000,
            5_000e6,
            15_000e6,
            address(vaultDeployer),
            address(poolDeployer),
            address(routerDeployer)
        );
        resolver.setRegistrar(address(factory), true);
        uint64 closeTime = uint64(block.timestamp + 1 days);
        vm.prank(CREATOR);
        uint256 marketId = factory.createMarket(
            MarketFactory.MarketConfig({
                question: "Will ETH close above $5,000 on 31 Dec 2026?",
                symbol: "ETH-5K",
                metadataHash: keccak256("ETH-5K evidence rules"),
                tickX18: 1e16,
                initialActiveBin: 50,
                tradingCloseTime: closeTime,
                resolutionDeadline: uint64(block.timestamp + 7 days),
                collateralCap: 5_000e6,
                baseFeeBps: 50,
                maxTimeFeeBps: 300,
                timeFeeWindow: 72 hours
            })
        );
        MarketFactory.Market memory market = factory.market(marketId);
        ConditionalVault vault = ConditionalVault(market.vault);
        DlmmPredictionPool pool = DlmmPredictionPool(market.pool);
        PredictionRouter router = PredictionRouter(market.router);
        OutcomeToken yes = vault.yesToken();
        OutcomeToken no = vault.noToken();

        collateral.mint(ALICE, 1_000e6);
        vm.prank(ALICE);
        collateral.approve(address(vault), type(uint256).max);
        vm.prank(ALICE);
        vault.split(500e6, ALICE);
        vm.prank(ALICE);
        yes.approve(address(pool), type(uint256).max);
        vm.prank(ALICE);
        collateral.approve(address(pool), type(uint256).max);
        DlmmPredictionPool.AddBin[] memory additions = new DlmmPredictionPool.AddBin[](1);
        additions[0] = DlmmPredictionPool.AddBin(50, 200e6, 200e6, 0);
        vm.prank(ALICE);
        pool.addLiquidityBatch(bytes32("seed"), additions, 50, ALICE, block.timestamp + 1);

        collateral.mint(BOB, 20e6);
        vm.prank(BOB);
        collateral.approve(address(router), type(uint256).max);
        vm.prank(BOB);
        uint256 yesBought = router.buyYes(10e6, 19e6, 10, BOB, block.timestamp + 1);
        require(yesBought > 19e6 && yes.balanceOf(BOB) == yesBought, "YES trade");

        vm.warp(closeTime);
        require(uint8(pool.marketState()) == uint8(DlmmPredictionPool.MarketState.Closed), "closed");
        resolver.propose(address(vault), 1e18, 0, keccak256("first result"));
        vm.prank(BOB);
        resolver.dispute(address(vault), keccak256("conflicting source"));
        resolver.revise(address(vault), 5e17, 5e17, keccak256("invalid result"));
        vm.warp(block.timestamp + 24 hours);
        resolver.finalize(address(vault));
        require(uint8(pool.marketState()) == uint8(DlmmPredictionPool.MarketState.Resolved), "resolved");

        uint256 shares = pool.sharesOf(50, ALICE);
        DlmmPredictionPool.RemoveBin[] memory removals = new DlmmPredictionPool.RemoveBin[](1);
        removals[0] = DlmmPredictionPool.RemoveBin(50, shares, 0, 0);
        vm.prank(ALICE);
        (uint256 removedYes,, uint256 redeemedFromPosition) =
            pool.removeAndRedeemBatch(bytes32("remove-and-redeem"), removals, 0, 0, ALICE, block.timestamp + 1);
        require(removedYes > 0 && redeemedFromPosition > 0, "remove and redeem");

        uint256 bobYes = yes.balanceOf(BOB);
        vm.prank(BOB);
        vault.redeem(bobYes, 0, BOB);
        uint256 aliceYes = yes.balanceOf(ALICE);
        uint256 aliceNo = no.balanceOf(ALICE);
        vm.prank(ALICE);
        vault.redeem(aliceYes, aliceNo, ALICE);
        require(vault.collateralLocked() == 0 && factory.globalCollateralLocked() == 0, "all collateral released");
    }
}

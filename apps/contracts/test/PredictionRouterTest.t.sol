// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ConditionalVault} from "../src/prediction/ConditionalVault.sol";
import {DlmmPredictionPool} from "../src/prediction/DlmmPredictionPool.sol";
import {OutcomeToken} from "../src/prediction/OutcomeToken.sol";
import {PredictionRouter} from "../src/prediction/PredictionRouter.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface PredictionRouterVm {
    function prank(address) external;
}

contract PredictionRouterTest {
    PredictionRouterVm private constant vm =
        PredictionRouterVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant ALICE = address(0xA11CE);
    address private constant BOB = address(0xB0B);

    MockERC20 private collateral;
    ConditionalVault private vault;
    OutcomeToken private yes;
    OutcomeToken private no;
    DlmmPredictionPool private pool;
    PredictionRouter private router;

    function setUp() public {
        collateral = new MockERC20("Global Dollar", "USDG", 6);
        vault = new ConditionalVault(
            address(collateral), 6, address(this), address(0), uint64(block.timestamp + 7 days), 5_000e6, "ETH-5K"
        );
        yes = vault.yesToken();
        no = vault.noToken();
        pool = new DlmmPredictionPool(
            address(vault),
            1e16,
            50,
            uint64(block.timestamp + 3 days),
            50,
            300,
            72 hours,
            address(this),
            address(this),
            0
        );
        router = new PredictionRouter(address(vault), address(pool));

        collateral.mint(ALICE, 1_000e6);
        collateral.mint(BOB, 1_000e6);
        vm.prank(ALICE);
        collateral.approve(address(vault), type(uint256).max);
        vm.prank(ALICE);
        vault.split(400e6, ALICE);
        vm.prank(ALICE);
        collateral.approve(address(pool), type(uint256).max);
        vm.prank(ALICE);
        yes.approve(address(pool), type(uint256).max);

        DlmmPredictionPool.AddBin[] memory additions = new DlmmPredictionPool.AddBin[](1);
        additions[0] = DlmmPredictionPool.AddBin(50, 200e6, 200e6, 0);
        vm.prank(ALICE);
        pool.addLiquidityBatch(bytes32("seed"), additions, 50, ALICE, block.timestamp + 1);

        vm.prank(BOB);
        collateral.approve(address(router), type(uint256).max);
        vm.prank(BOB);
        yes.approve(address(router), type(uint256).max);
        vm.prank(BOB);
        no.approve(address(router), type(uint256).max);
    }

    function test_BuyAndSellYesRoutesThroughOneBook() public {
        vm.prank(BOB);
        uint256 yesOut = router.buyYes(10e6, 19_900_000, 10, BOB, block.timestamp + 1);
        require(yesOut == 19_900_000 && yes.balanceOf(BOB) == yesOut, "buy yes");

        vm.prank(BOB);
        uint256 collateralOut = router.sellYes(10e6, 4_975_000, 10, BOB, block.timestamp + 1);
        require(collateralOut == 4_975_000, "sell yes");
    }

    function test_BuyNoSplitsAndSellsPairedYes() public {
        uint256 beforeCollateral = collateral.balanceOf(BOB);
        vm.prank(BOB);
        (uint256 noOut, uint256 refund) = router.buyNo(10e6, 4_975_000, 10, BOB, block.timestamp + 1);
        require(noOut == 10e6 && no.balanceOf(BOB) == 10e6, "buy no");
        require(refund == 4_975_000, "yes sale refund");
        require(beforeCollateral - collateral.balanceOf(BOB) == 5_025_000, "net no cost");
    }

    function test_SellNoBuysMatchingYesThenMerges() public {
        vm.prank(BOB);
        router.buyNo(10e6, 4_975_000, 10, BOB, block.timestamp + 1);
        uint256 beforeCollateral = collateral.balanceOf(BOB);

        vm.prank(BOB);
        (uint256 collateralIn, uint256 netOut) = router.sellNo(10e6, 6e6, 4_900_000, 10, BOB, block.timestamp + 1);
        require(collateralIn == 5_025_126, "matching yes cost");
        require(netOut == 4_974_874, "net no sale");
        require(collateral.balanceOf(BOB) - beforeCollateral == netOut, "net collateral received");
        require(no.balanceOf(BOB) == 0, "no burned");
    }
}

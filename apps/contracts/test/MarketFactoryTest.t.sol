// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ConditionalVault} from "../src/prediction/ConditionalVault.sol";
import {DlmmPredictionPool} from "../src/prediction/DlmmPredictionPool.sol";
import {ManualResolver} from "../src/prediction/ManualResolver.sol";
import {MarketFactory} from "../src/prediction/MarketFactory.sol";
import {PredictionRouter} from "../src/prediction/PredictionRouter.sol";
import {
    PredictionPoolDeployer,
    PredictionRouterDeployer,
    PredictionVaultDeployer
} from "../src/prediction/PredictionComponentDeployers.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface MarketFactoryVm {
    function prank(address) external;
    function expectRevert(bytes4) external;
}

contract MarketFactoryTest {
    MarketFactoryVm private constant vm = MarketFactoryVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant OUTSIDER = address(0xBAD);
    address private constant TREASURY = address(0x7EA5);

    MockERC20 private collateral;
    ManualResolver private resolver;
    MarketFactory private factory;

    function setUp() public {
        collateral = new MockERC20("Global Dollar", "USDG", 6);
        resolver = new ManualResolver(address(this), 24 hours);
        PredictionVaultDeployer vaultDeployer = new PredictionVaultDeployer();
        PredictionPoolDeployer poolDeployer = new PredictionPoolDeployer();
        PredictionRouterDeployer routerDeployer = new PredictionRouterDeployer();
        factory = new MarketFactory(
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
    }

    function test_CreateMarketDeploysAndConnectsFullStack() public {
        uint256 marketId = factory.createMarket(_config("Will ETH close above $5,000 on 31 Dec 2026?", 5_000e6));
        MarketFactory.Market memory market = factory.market(marketId);
        require(marketId == 1 && factory.marketCount() == 1, "market id");
        require(
            market.vault.code.length != 0 && market.pool.code.length != 0 && market.router.code.length != 0, "stack"
        );
        require(ConditionalVault(market.vault).collateralCap() == 5_000e6, "market cap");
        require(resolver.isMarket(market.vault), "resolver registration");
        require(DlmmPredictionPool(market.pool).vault() == market.vault, "pool vault");
        require(PredictionRouter(market.router).pool() == DlmmPredictionPool(market.pool), "router pool");
        require(factory.globalCollateralLocked() == 0, "empty market does not consume global cap");
    }

    function test_AnyoneCanCreateAndQuestionIsUnique() public {
        MarketFactory.MarketConfig memory config = _config("Will ETH close above $5,000 on 31 Dec 2026?", 5_000e6);
        vm.prank(OUTSIDER);
        factory.createMarket(config);
        vm.expectRevert(MarketFactory.InvalidConfiguration.selector);
        factory.createMarket(config);
    }

    function test_PerMarketAndGlobalCapsAreEnforced() public {
        MarketFactory.MarketConfig memory tooLarge = _config("Market A?", 5_001e6);
        vm.expectRevert(MarketFactory.InvalidConfiguration.selector);
        factory.createMarket(tooLarge);

        uint256 a = factory.createMarket(_config("Market A?", 5_000e6));
        uint256 b = factory.createMarket(_config("Market B?", 5_000e6));
        uint256 c = factory.createMarket(_config("Market C?", 5_000e6));
        uint256 d = factory.createMarket(_config("Market D?", 1e6));
        collateral.mint(address(this), 15_000e6 + 1);
        _split(a, 5_000e6);
        _split(b, 5_000e6);
        _split(c, 5_000e6);
        MarketFactory.Market memory fourth = factory.market(d);
        collateral.approve(fourth.vault, 1);
        vm.expectRevert(MarketFactory.MarketCapExceeded.selector);
        ConditionalVault(fourth.vault).split(1, address(this));
        require(factory.globalCollateralLocked() == 15_000e6, "actual global collateral");
    }

    function _split(uint256 marketId, uint256 amount) private {
        MarketFactory.Market memory created = factory.market(marketId);
        collateral.approve(created.vault, amount);
        ConditionalVault(created.vault).split(amount, address(this));
    }

    function _config(string memory question, uint256 cap) private view returns (MarketFactory.MarketConfig memory) {
        return MarketFactory.MarketConfig({
            question: question,
            symbol: "ETH-5K",
            metadataHash: keccak256(bytes(question)),
            tickX18: 1e16,
            initialActiveBin: 50,
            tradingCloseTime: uint64(block.timestamp + 7 days),
            resolutionDeadline: uint64(block.timestamp + 8 days),
            collateralCap: cap,
            baseFeeBps: 50,
            maxTimeFeeBps: 300,
            timeFeeWindow: 72 hours
        });
    }
}

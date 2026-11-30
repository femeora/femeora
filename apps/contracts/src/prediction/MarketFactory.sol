// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LinearBinMath} from "../math/LinearBinMath.sol";
import {ConditionalVault} from "./ConditionalVault.sol";
import {DlmmPredictionPool} from "./DlmmPredictionPool.sol";
import {ManualResolver} from "./ManualResolver.sol";
import {PredictionRouter} from "./PredictionRouter.sol";
import {
    PredictionPoolDeployer,
    PredictionRouterDeployer,
    PredictionVaultDeployer
} from "./PredictionComponentDeployers.sol";

interface IERC20PredictionMetadata {
    function decimals() external view returns (uint8);
}

/// @notice Permissionless factory for capped binary prediction markets.
contract MarketFactory {
    struct MarketConfig {
        string question;
        string symbol;
        bytes32 metadataHash;
        uint256 tickX18;
        uint16 initialActiveBin;
        uint64 tradingCloseTime;
        uint64 resolutionDeadline;
        uint256 collateralCap;
        uint16 baseFeeBps;
        uint16 maxTimeFeeBps;
        uint64 timeFeeWindow;
    }

    struct Market {
        address vault;
        address yesToken;
        address noToken;
        address pool;
        address router;
        bytes32 questionHash;
        bytes32 metadataHash;
        uint64 tradingCloseTime;
        uint64 resolutionDeadline;
        uint64 createdAt;
        uint16 initialActiveBin;
        uint256 tickX18;
        uint256 collateralCap;
    }

    error Unauthorized();
    error InvalidConfiguration();
    error MarketCapExceeded();

    address public immutable collateral;
    uint8 public immutable collateralDecimals;
    ManualResolver public immutable resolver;
    address public immutable protocolFeeRecipient;
    uint16 public immutable protocolFeeShareBps;
    uint256 public immutable maximumMarketCollateralCap;
    uint256 public immutable globalCollateralCap;
    PredictionVaultDeployer public immutable vaultDeployer;
    PredictionPoolDeployer public immutable poolDeployer;
    PredictionRouterDeployer public immutable routerDeployer;

    address public administrator;
    uint256 public marketCount;
    uint256 public globalCollateralLocked;
    mapping(uint256 marketId => Market market) private _markets;
    mapping(bytes32 questionHash => uint256 marketId) public marketIdByQuestionHash;
    mapping(address vault => bool registered) public isMarketVault;

    event MarketCreated(
        uint256 indexed marketId,
        bytes32 indexed questionHash,
        string question,
        bytes32 indexed metadataHash,
        address vault,
        address pool,
        address router,
        address yesToken,
        address noToken,
        uint256 tickX18,
        uint16 initialActiveBin,
        uint64 tradingCloseTime,
        uint64 resolutionDeadline,
        uint256 collateralCap
    );
    event AdministratorUpdated(address indexed previousAdministrator, address indexed administrator);

    modifier onlyAdministrator() {
        if (msg.sender != administrator) revert Unauthorized();
        _;
    }

    constructor(
        address collateral_,
        address resolver_,
        address administrator_,
        address protocolFeeRecipient_,
        uint16 protocolFeeShareBps_,
        uint256 maximumMarketCollateralCap_,
        uint256 globalCollateralCap_,
        address vaultDeployer_,
        address poolDeployer_,
        address routerDeployer_
    ) {
        if (
            collateral_ == address(0) || resolver_ == address(0) || administrator_ == address(0)
                || protocolFeeRecipient_ == address(0) || protocolFeeShareBps_ > 10_000
                || maximumMarketCollateralCap_ == 0 || globalCollateralCap_ < maximumMarketCollateralCap_
                || vaultDeployer_.code.length == 0 || poolDeployer_.code.length == 0 || routerDeployer_.code.length == 0
        ) revert InvalidConfiguration();
        uint8 decimals = IERC20PredictionMetadata(collateral_).decimals();
        if (decimals > 36) revert InvalidConfiguration();
        collateral = collateral_;
        collateralDecimals = decimals;
        resolver = ManualResolver(resolver_);
        administrator = administrator_;
        protocolFeeRecipient = protocolFeeRecipient_;
        protocolFeeShareBps = protocolFeeShareBps_;
        maximumMarketCollateralCap = maximumMarketCollateralCap_;
        globalCollateralCap = globalCollateralCap_;
        vaultDeployer = PredictionVaultDeployer(vaultDeployer_);
        poolDeployer = PredictionPoolDeployer(poolDeployer_);
        routerDeployer = PredictionRouterDeployer(routerDeployer_);
    }

    function createMarket(MarketConfig calldata config) external returns (uint256 marketId) {
        bytes32 questionHash = keccak256(bytes(config.question));
        if (
            bytes(config.question).length == 0 || bytes(config.symbol).length == 0 || config.metadataHash == bytes32(0)
                || marketIdByQuestionHash[questionHash] != 0 || config.tradingCloseTime <= block.timestamp
                || config.resolutionDeadline <= config.tradingCloseTime || config.collateralCap == 0
                || config.collateralCap > maximumMarketCollateralCap || config.timeFeeWindow == 0
                || uint256(config.baseFeeBps) + uint256(config.maxTimeFeeBps) > 1_000
        ) revert InvalidConfiguration();
        uint256 binCount = LinearBinMath.binCount(config.tickX18);
        if (config.initialActiveBin == 0 || config.initialActiveBin >= binCount) revert InvalidConfiguration();
        ConditionalVault vault = vaultDeployer.deploy(
            collateral,
            collateralDecimals,
            address(resolver),
            address(this),
            config.resolutionDeadline,
            config.collateralCap,
            config.symbol
        );
        DlmmPredictionPool pool = poolDeployer.deploy(
            PredictionPoolDeployer.PoolConfig({
                vault: address(vault),
                tickX18: config.tickX18,
                initialActiveBin: config.initialActiveBin,
                tradingCloseTime: config.tradingCloseTime,
                baseFeeBps: config.baseFeeBps,
                maxTimeFeeBps: config.maxTimeFeeBps,
                timeFeeWindow: config.timeFeeWindow,
                administrator: administrator,
                protocolFeeRecipient: protocolFeeRecipient,
                protocolFeeShareBps: protocolFeeShareBps
            })
        );
        PredictionRouter router = routerDeployer.deploy(address(vault), address(pool));
        resolver.registerMarketFromFactory(address(vault), config.tradingCloseTime);

        marketId = ++marketCount;
        isMarketVault[address(vault)] = true;
        marketIdByQuestionHash[questionHash] = marketId;
        _markets[marketId] = Market({
            vault: address(vault),
            yesToken: address(vault.yesToken()),
            noToken: address(vault.noToken()),
            pool: address(pool),
            router: address(router),
            questionHash: questionHash,
            metadataHash: config.metadataHash,
            tradingCloseTime: config.tradingCloseTime,
            resolutionDeadline: config.resolutionDeadline,
            createdAt: uint64(block.timestamp),
            initialActiveBin: config.initialActiveBin,
            tickX18: config.tickX18,
            collateralCap: config.collateralCap
        });
        emit MarketCreated(
            marketId,
            questionHash,
            config.question,
            config.metadataHash,
            address(vault),
            address(pool),
            address(router),
            address(vault.yesToken()),
            address(vault.noToken()),
            config.tickX18,
            config.initialActiveBin,
            config.tradingCloseTime,
            config.resolutionDeadline,
            config.collateralCap
        );
    }

    function market(uint256 marketId) external view returns (Market memory) {
        Market memory result = _markets[marketId];
        if (result.vault == address(0)) revert InvalidConfiguration();
        return result;
    }

    function setAdministrator(address administrator_) external onlyAdministrator {
        if (administrator_ == address(0)) revert InvalidConfiguration();
        address previous = administrator;
        administrator = administrator_;
        emit AdministratorUpdated(previous, administrator_);
    }

    function reservePredictionCollateral(uint256 amount) external {
        if (!isMarketVault[msg.sender]) revert Unauthorized();
        if (globalCollateralLocked + amount > globalCollateralCap) revert MarketCapExceeded();
        globalCollateralLocked += amount;
    }

    function releasePredictionCollateral(uint256 amount) external {
        if (!isMarketVault[msg.sender]) revert Unauthorized();
        globalCollateralLocked -= amount;
    }
}

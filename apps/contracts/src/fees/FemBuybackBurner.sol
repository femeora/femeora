// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ProtocolAccess} from "../access/ProtocolAccess.sol";
import {IERC20Minimal} from "../interfaces/IERC20Minimal.sol";
import {BinPriceMath} from "../math/BinPriceMath.sol";
import {FullMath} from "../math/FullMath.sol";
import {TokenTransfer} from "../libraries/TokenTransfer.sol";
import {UUPSUpgradeable} from "../proxy/UUPSUpgradeable.sol";
import {ReentrancyGuard} from "../security/ReentrancyGuard.sol";

interface IFemBuybackSwapRouter {
    function swapDlmmExactInput(
        address pool,
        bool token0ToToken1,
        uint256 amountIn,
        uint256 minimumAmountOut,
        uint16 maximumBinCrossings,
        address recipient,
        uint256 deadline
    ) external returns (uint256 amountOut);
}

interface IFemBuybackDlmmPool {
    function token0() external view returns (address);
    function token1() external view returns (address);
    function activeBin() external view returns (int24);
    function binStepBps() external view returns (uint16);
}

/// @notice Receives the protocol-fee remainder after caller rewards, sends 10%
/// to treasury and permanently reserves the other 90% for FEM buyback and burn.
/// No administrative path can withdraw the reserved buyback balance.
contract FemBuybackBurner is ProtocolAccess, UUPSUpgradeable, ReentrancyGuard {
    using TokenTransfer for address;

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant TREASURY_BPS = 1_000;
    uint16 public constant MAX_DEVIATION_BPS_LIMIT = 1_000;
    uint16 public constant MAX_TIP_BPS = 50;
    uint48 public constant MIN_REFERENCE_AGE = 30 minutes;
    uint48 public constant MAX_REFERENCE_AGE = 2 hours;
    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    bytes32 public constant CHECKPOINTER_ROLE = keccak256("FEMEORA_BUYBACK_CHECKPOINTER_ROLE");

    struct RouteHop {
        address pool;
        bool token0ToToken1;
        uint16 maximumBinCrossings;
        uint256 minimumRateX18;
    }

    error InvalidConfiguration();
    error InvalidRoute();
    error RouteNotAllowed();
    error NothingReceived();
    error AmountTooLarge();
    error CooldownActive(uint256 nextEligibleAt);
    error ReferenceUnavailable();
    error PriceDeviation();
    error BuybackPaused();

    address public fem;
    address public treasury;
    address public swapRouter;
    address public canonicalFemPool;
    uint16 public maxDeviationBps;
    uint16 public tipBps;
    uint48 public cooldown;
    bool public paused;
    uint256 public totalBurned;

    mapping(address token => uint256 amount) public pendingBuyback;
    mapping(address token => uint256 amount) public maxPerExecution;
    mapping(address token => uint48 timestamp) public lastExecutionAt;
    mapping(address token => mapping(bytes32 routeHash => bool allowed)) public allowedRoutes;
    mapping(address token => bytes route) private _defaultRoutes;

    uint256 public referencePriceX18;
    uint48 public referenceTimestamp;

    event Received(address indexed token, uint256 amount, uint256 treasuryAmount);
    event BuybackExecuted(
        address indexed tokenIn, uint256 amountIn, uint256 femOut, address indexed executor, uint256 tip
    );
    event Burned(uint256 amount, uint256 totalBurned);
    event RouteUpdated(address indexed tokenIn, bytes32 indexed routeHash, bool allowed);
    event ExecutionLimitUpdated(address indexed token, uint256 maximumAmount);
    event ReferenceCheckpointed(uint256 priceX18, uint48 timestamp);
    event ConfigurationUpdated(uint16 maxDeviationBps, uint16 tipBps, uint48 cooldown, address treasury);
    event PauseUpdated(bool paused);

    constructor() {
        _disableInitializers();
    }

    function initialize(
        address admin,
        address upgrader,
        address fem_,
        address treasury_,
        address swapRouter_,
        address canonicalFemPool_
    ) external initializer {
        if (
            fem_ == address(0) || treasury_ == address(0) || swapRouter_ == address(0)
                || canonicalFemPool_ == address(0)
        ) revert InvalidConfiguration();
        __ProtocolAccess_init(admin, upgrader);
        fem = fem_;
        treasury = treasury_;
        swapRouter = swapRouter_;
        canonicalFemPool = canonicalFemPool_;
        maxDeviationBps = 300;
        cooldown = 30 minutes;
    }

    /// @notice Accounts newly received protocol fees. Exactly 10% is sent to
    /// treasury; rounding dust remains permanently reserved for buyback.
    function notifyReceived(address token) external nonReentrant returns (uint256 buybackAmount) {
        if (token == address(0)) revert InvalidConfiguration();
        uint256 balance = IERC20Minimal(token).balanceOf(address(this));
        uint256 accounted = pendingBuyback[token];
        if (balance <= accounted) revert NothingReceived();
        uint256 received = balance - accounted;
        uint256 treasuryAmount = received * TREASURY_BPS / BPS_DENOMINATOR;
        buybackAmount = received - treasuryAmount;
        pendingBuyback[token] = accounted + buybackAmount;
        if (treasuryAmount != 0) token.pushExact(treasury, treasuryAmount);
        emit Received(token, received, treasuryAmount);
    }

    /// @notice Burns FEM directly, or swaps an allowed canonical DLMM route and
    /// burns its FEM output. The route is ABI encoded as RouteHop[].
    function execute(address tokenIn, uint256 amountIn, uint256 minFemOut, bytes calldata route)
        external
        nonReentrant
        returns (uint256 femOut)
    {
        return _execute(tokenIn, amountIn, minFemOut, route);
    }

    /// @notice Convenience entry point used by the public burn page. The route
    /// remains timelock-controlled; the executor only chooses amount and limit.
    function executeDefault(address tokenIn, uint256 amountIn, uint256 minFemOut)
        external
        nonReentrant
        returns (uint256 femOut)
    {
        bytes memory route = tokenIn == fem ? bytes("") : _defaultRoutes[tokenIn];
        return _execute(tokenIn, amountIn, minFemOut, route);
    }

    function defaultRoute(address tokenIn) external view returns (bytes memory) {
        return _defaultRoutes[tokenIn];
    }

    function _execute(address tokenIn, uint256 amountIn, uint256 minFemOut, bytes memory route)
        private
        returns (uint256 femOut)
    {
        if (paused) revert BuybackPaused();
        if (amountIn == 0 || amountIn > pendingBuyback[tokenIn]) revert AmountTooLarge();
        uint256 maximum = maxPerExecution[tokenIn];
        if (maximum == 0 || amountIn > maximum) revert AmountTooLarge();
        uint48 previousExecution = lastExecutionAt[tokenIn];
        uint256 nextEligibleAt = uint256(previousExecution) + cooldown;
        if (previousExecution != 0 && block.timestamp < nextEligibleAt) {
            revert CooldownActive(nextEligibleAt);
        }

        uint256 tip = amountIn * tipBps / BPS_DENOMINATOR;
        uint256 swapAmount = amountIn - tip;
        pendingBuyback[tokenIn] -= amountIn;
        lastExecutionAt[tokenIn] = uint48(block.timestamp);
        if (tip != 0) tokenIn.pushExact(msg.sender, tip);

        if (tokenIn == fem) {
            if (route.length != 0) revert InvalidRoute();
            femOut = swapAmount;
        } else {
            bytes32 routeHash = keccak256(route);
            if (!allowedRoutes[tokenIn][routeHash]) revert RouteNotAllowed();
            RouteHop[] memory hops = abi.decode(route, (RouteHop[]));
            femOut = _executeRoute(tokenIn, swapAmount, minFemOut, hops);
        }
        if (femOut < minFemOut) revert PriceDeviation();
        _burn(femOut);
        emit BuybackExecuted(tokenIn, amountIn, femOut, msg.sender, tip);
    }

    function checkpointReferencePrice() external onlyRole(CHECKPOINTER_ROLE) {
        IFemBuybackDlmmPool pool = IFemBuybackDlmmPool(canonicalFemPool);
        uint256 price = BinPriceMath.priceFromBin(pool.activeBin(), pool.binStepBps());
        referencePriceX18 = price;
        referenceTimestamp = uint48(block.timestamp);
        emit ReferenceCheckpointed(price, uint48(block.timestamp));
    }

    function setRoute(address tokenIn, bytes calldata route, bool allowed) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (tokenIn == address(0) || route.length == 0) revert InvalidRoute();
        RouteHop[] memory hops = abi.decode(route, (RouteHop[]));
        _validateRoute(tokenIn, hops);
        bytes32 routeHash = keccak256(route);
        allowedRoutes[tokenIn][routeHash] = allowed;
        if (allowed) {
            _defaultRoutes[tokenIn] = route;
        } else if (keccak256(_defaultRoutes[tokenIn]) == routeHash) {
            delete _defaultRoutes[tokenIn];
        }
        emit RouteUpdated(tokenIn, routeHash, allowed);
    }

    function setMaxPerExecution(address token, uint256 amount) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (token == address(0)) revert InvalidConfiguration();
        maxPerExecution[token] = amount;
        emit ExecutionLimitUpdated(token, amount);
    }

    function setConfiguration(uint16 maxDeviationBps_, uint16 tipBps_, uint48 cooldown_, address treasury_)
        external
        onlyRole(DEFAULT_ADMIN_ROLE)
    {
        if (
            maxDeviationBps_ == 0 || maxDeviationBps_ > MAX_DEVIATION_BPS_LIMIT || tipBps_ > MAX_TIP_BPS
                || cooldown_ < 5 minutes || treasury_ == address(0)
        ) revert InvalidConfiguration();
        maxDeviationBps = maxDeviationBps_;
        tipBps = tipBps_;
        cooldown = cooldown_;
        treasury = treasury_;
        emit ConfigurationUpdated(maxDeviationBps_, tipBps_, cooldown_, treasury_);
    }

    function setPaused(bool paused_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        paused = paused_;
        emit PauseUpdated(paused_);
    }

    function _executeRoute(address tokenIn, uint256 amountIn, uint256 minFemOut, RouteHop[] memory hops)
        private
        returns (uint256 amountOut)
    {
        _validateRoute(tokenIn, hops);
        uint256 length = hops.length;
        address currentToken = tokenIn;
        uint256 currentAmount = amountIn;
        uint256 finalInput;
        bool finalDirection;
        for (uint256 i; i < length; ++i) {
            RouteHop memory hop = hops[i];
            IFemBuybackDlmmPool pool = IFemBuybackDlmmPool(hop.pool);
            address expectedInput = hop.token0ToToken1 ? pool.token0() : pool.token1();
            address output = hop.token0ToToken1 ? pool.token1() : pool.token0();
            if (expectedInput != currentToken) revert InvalidRoute();
            if (i + 1 == length) {
                finalInput = currentAmount;
                finalDirection = hop.token0ToToken1;
            }
            currentToken.forceApprove(swapRouter, currentAmount);
            uint256 routeMinimum = FullMath.mulDiv(currentAmount, hop.minimumRateX18, 1e18);
            uint256 minimumOutput = i + 1 == length && minFemOut > routeMinimum ? minFemOut : routeMinimum;
            currentAmount = IFemBuybackSwapRouter(swapRouter)
                .swapDlmmExactInput(
                    hop.pool,
                    hop.token0ToToken1,
                    currentAmount,
                    minimumOutput,
                    hop.maximumBinCrossings,
                    address(this),
                    block.timestamp
                );
            currentToken.forceApprove(swapRouter, 0);
            currentToken = output;
        }
        _checkPrice(finalInput, currentAmount, finalDirection);
        return currentAmount;
    }

    function _validateRoute(address tokenIn, RouteHop[] memory hops) private view {
        uint256 length = hops.length;
        if (length == 0 || length > 3) revert InvalidRoute();
        address currentToken = tokenIn;
        for (uint256 i; i < length; ++i) {
            RouteHop memory hop = hops[i];
            if (hop.pool == address(0) || hop.maximumBinCrossings == 0 || hop.minimumRateX18 == 0) {
                revert InvalidRoute();
            }
            IFemBuybackDlmmPool pool = IFemBuybackDlmmPool(hop.pool);
            address expectedInput = hop.token0ToToken1 ? pool.token0() : pool.token1();
            if (expectedInput != currentToken) revert InvalidRoute();
            currentToken = hop.token0ToToken1 ? pool.token1() : pool.token0();
        }
        if (hops[length - 1].pool != canonicalFemPool || currentToken != fem) revert InvalidRoute();
    }

    function _checkPrice(uint256 finalInput, uint256 femOut, bool finalDirection) private view {
        uint48 timestamp = referenceTimestamp;
        uint256 price = referencePriceX18;
        if (
            price == 0 || block.timestamp < uint256(timestamp) + MIN_REFERENCE_AGE
                || block.timestamp > uint256(timestamp) + MAX_REFERENCE_AGE
        ) revert ReferenceUnavailable();

        IFemBuybackDlmmPool pool = IFemBuybackDlmmPool(canonicalFemPool);
        uint256 spotPrice = BinPriceMath.priceFromBin(pool.activeBin(), pool.binStepBps());
        uint256 priceDelta = spotPrice > price ? spotPrice - price : price - spotPrice;
        if (FullMath.mulDiv(priceDelta, BPS_DENOMINATOR, price) > maxDeviationBps) {
            revert PriceDeviation();
        }

        uint256 expectedFemOut = BinPriceMath.quoteAtPrice(finalInput, price, finalDirection);
        uint256 minimumAtReference = FullMath.mulDiv(expectedFemOut, BPS_DENOMINATOR - maxDeviationBps, BPS_DENOMINATOR);
        if (femOut < minimumAtReference) revert PriceDeviation();
    }

    function _burn(uint256 amount) private {
        (bool success,) = fem.call(abi.encodeWithSignature("burn(uint256)", amount));
        if (!success) fem.pushExact(DEAD, amount);
        totalBurned += amount;
        emit Burned(amount, totalBurned);
    }

    function _authorizeUpgrade(address) internal override onlyRole(UPGRADER_ROLE) {}
}

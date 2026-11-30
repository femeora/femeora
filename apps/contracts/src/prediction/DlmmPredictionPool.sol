// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {TokenTransfer} from "../libraries/TokenTransfer.sol";
import {NonEmptyBinBitmap} from "../libraries/NonEmptyBinBitmap.sol";
import {FullMath} from "../math/FullMath.sol";
import {LinearBinMath} from "../math/LinearBinMath.sol";
import {ReentrancyGuard} from "../security/ReentrancyGuard.sol";

interface IPredictionVaultView {
    function collateral() external view returns (address);
    function yesToken() external view returns (address);
    function resolutionDeadline() external view returns (uint64);
    function state() external view returns (uint8);
    function redeem(uint256 yesAmount, uint256 noAmount, address recipient) external returns (uint256 collateralAmount);
}

/// @notice Linear-bin YES/collateral pool for one binary prediction market.
contract DlmmPredictionPool is ReentrancyGuard {
    using TokenTransfer for address;
    using NonEmptyBinBitmap for mapping(uint256 => uint256);

    uint256 public constant MINIMUM_BIN_LIQUIDITY = 1_000;
    uint256 public constant MAX_BATCH_BINS = 199;
    uint16 public constant MAX_SWAP_BIN_CROSSINGS = 256;
    uint256 private constant BPS = 10_000;

    enum MarketState {
        Trading,
        Closed,
        Resolved
    }

    struct Bin {
        uint128 outcomeReserve;
        uint128 collateralReserve;
        uint256 totalShares;
    }

    struct AddBin {
        uint16 binId;
        uint256 outcomeAmount;
        uint256 collateralAmount;
        uint256 minimumShares;
    }

    struct RemoveBin {
        uint16 binId;
        uint256 shares;
        uint256 minimumOutcome;
        uint256 minimumCollateral;
    }

    struct SwapState {
        uint256 remaining;
        uint256 amountOut;
        uint256 totalFee;
        uint256 protocolFee;
        uint16 currentBin;
        uint16 consumedBins;
    }

    error Unauthorized();
    error InvalidConfiguration();
    error InvalidAmount();
    error InvalidBin();
    error InvalidRecipient();
    error DeadlineExpired();
    error MarketNotTrading();
    error PoolPaused();
    error InsufficientLiquidity();
    error SlippageExceeded();

    address public immutable vault;
    address public immutable outcomeToken;
    address public immutable collateralToken;
    uint256 public immutable tickX18;
    uint16 public immutable maximumBin;
    uint64 public immutable tradingCloseTime;
    uint16 public immutable baseFeeBps;
    uint16 public immutable maxTimeFeeBps;
    uint64 public immutable timeFeeWindow;

    address public administrator;
    address public protocolFeeRecipient;
    uint16 public protocolFeeShareBps;
    bool public paused;
    uint16 public activeBin;
    uint128 public protocolOutcomeFees;
    uint128 public protocolCollateralFees;
    uint256 public totalOutcomeReserve;
    uint256 public totalCollateralReserve;

    mapping(uint16 binId => Bin bin) private _bins;
    mapping(uint16 binId => mapping(address account => uint256 shares)) public sharesOf;
    mapping(uint256 word => uint256 bits) private _nonEmptyBins;

    event LiquidityAdded(
        bytes32 indexed operationId,
        address indexed sender,
        address indexed recipient,
        uint16 binId,
        uint256 outcomeAmount,
        uint256 collateralAmount,
        uint256 shares
    );
    event LiquidityRemoved(
        bytes32 indexed operationId,
        address indexed sender,
        address indexed recipient,
        uint16 binId,
        uint256 outcomeAmount,
        uint256 collateralAmount,
        uint256 shares
    );
    event Swap(
        address indexed sender,
        address indexed recipient,
        bool collateralToOutcome,
        uint256 amountIn,
        uint256 amountOut,
        uint16 activeBinBefore,
        uint16 activeBinAfter,
        uint256 totalFee,
        uint256 protocolFee,
        uint16 binsConsumed
    );
    event ActiveBinUpdated(uint16 indexed activeBin);
    event PauseUpdated(bool paused);
    event ProtocolFeeConfigurationUpdated(address indexed recipient, uint16 shareBps);
    event ProtocolFeesCollected(address indexed recipient, uint256 outcomeAmount, uint256 collateralAmount);

    modifier onlyAdministrator() {
        if (msg.sender != administrator) revert Unauthorized();
        _;
    }

    modifier whenTrading() {
        if (marketState() != MarketState.Trading) revert MarketNotTrading();
        if (paused) revert PoolPaused();
        _;
    }

    constructor(
        address vault_,
        uint256 tickX18_,
        uint16 initialActiveBin,
        uint64 tradingCloseTime_,
        uint16 baseFeeBps_,
        uint16 maxTimeFeeBps_,
        uint64 timeFeeWindow_,
        address administrator_,
        address protocolFeeRecipient_,
        uint16 protocolFeeShareBps_
    ) {
        if (
            vault_ == address(0) || administrator_ == address(0) || protocolFeeRecipient_ == address(0)
                || timeFeeWindow_ == 0 || tradingCloseTime_ <= block.timestamp || protocolFeeShareBps_ > BPS
                || uint256(baseFeeBps_) + uint256(maxTimeFeeBps_) > 1_000
        ) revert InvalidConfiguration();
        uint256 count = LinearBinMath.binCount(tickX18_);
        if (count > type(uint16).max || initialActiveBin == 0 || initialActiveBin >= count) revert InvalidBin();
        IPredictionVaultView marketVault = IPredictionVaultView(vault_);
        if (tradingCloseTime_ >= marketVault.resolutionDeadline()) revert InvalidConfiguration();
        address outcome = marketVault.yesToken();
        address collateral = marketVault.collateral();
        if (outcome == address(0) || collateral == address(0)) revert InvalidConfiguration();

        vault = vault_;
        outcomeToken = outcome;
        collateralToken = collateral;
        tickX18 = tickX18_;
        maximumBin = uint16(count - 1);
        activeBin = initialActiveBin;
        tradingCloseTime = tradingCloseTime_;
        baseFeeBps = baseFeeBps_;
        maxTimeFeeBps = maxTimeFeeBps_;
        timeFeeWindow = timeFeeWindow_;
        administrator = administrator_;
        protocolFeeRecipient = protocolFeeRecipient_;
        protocolFeeShareBps = protocolFeeShareBps_;
    }

    function marketState() public view returns (MarketState) {
        if (IPredictionVaultView(vault).state() == 1) return MarketState.Resolved;
        if (block.timestamp >= tradingCloseTime) return MarketState.Closed;
        return MarketState.Trading;
    }

    /// @notice Fee-collector compatibility aliases. Prediction pools use YES as
    /// token0 and collateral as token1.
    function token0() external view returns (address) {
        return outcomeToken;
    }

    function token1() external view returns (address) {
        return collateralToken;
    }

    function currentFeeBps() public view returns (uint256) {
        uint256 remaining = block.timestamp >= tradingCloseTime ? 0 : tradingCloseTime - block.timestamp;
        uint256 timeFee = LinearBinMath.timeFeeBps(remaining, timeFeeWindow, maxTimeFeeBps);
        return LinearBinMath.totalFeeBps(baseFeeBps, timeFee, 0);
    }

    function binState(uint16 binId)
        external
        view
        returns (uint128 outcomeReserve, uint128 collateralReserve, uint256 totalShares, uint256 priceX18)
    {
        _validateBin(binId);
        Bin storage bin = _bins[binId];
        return (bin.outcomeReserve, bin.collateralReserve, bin.totalShares, LinearBinMath.priceFromBin(binId, tickX18));
    }

    function nextInitializedBin(uint16 fromBin, bool increasing) external view returns (bool found, uint16 binId) {
        _validateBin(fromBin);
        (bool located, int24 nextBin) = _nonEmptyBins.next(int24(uint24(fromBin)), increasing);
        if (!located || nextBin <= 0 || uint24(nextBin) > maximumBin) return (false, 0);
        return (true, uint16(uint24(nextBin)));
    }

    function addLiquidityBatch(
        bytes32 operationId,
        AddBin[] calldata additions,
        uint16 expectedActiveBin,
        address recipient,
        uint256 deadline
    ) external nonReentrant whenTrading returns (uint256 totalOutcome, uint256 totalCollateral) {
        _validateCall(recipient, deadline);
        if (expectedActiveBin != activeBin || additions.length == 0 || additions.length > MAX_BATCH_BINS) {
            revert InvalidAmount();
        }
        for (uint256 index; index < additions.length; ++index) {
            AddBin calldata addition = additions[index];
            _validateDeposit(addition);
            if (index != 0 && additions[index - 1].binId >= addition.binId) revert InvalidBin();
            totalOutcome += addition.outcomeAmount;
            totalCollateral += addition.collateralAmount;
        }
        if (totalOutcome != 0) outcomeToken.pullExact(msg.sender, totalOutcome);
        if (totalCollateral != 0) collateralToken.pullExact(msg.sender, totalCollateral);
        for (uint256 index; index < additions.length; ++index) {
            _add(operationId, additions[index], recipient);
        }
    }

    function removeLiquidityBatch(
        bytes32 operationId,
        RemoveBin[] calldata removals,
        uint256 minimumTotalOutcome,
        uint256 minimumTotalCollateral,
        address recipient,
        uint256 deadline
    ) external nonReentrant returns (uint256 totalOutcome, uint256 totalCollateral) {
        _validateCall(recipient, deadline);
        if (removals.length == 0 || removals.length > MAX_BATCH_BINS) revert InvalidAmount();
        for (uint256 index; index < removals.length; ++index) {
            if (index != 0 && removals[index - 1].binId >= removals[index].binId) revert InvalidBin();
            (uint256 outcomeAmount, uint256 collateralAmount) = _remove(operationId, removals[index], recipient);
            totalOutcome += outcomeAmount;
            totalCollateral += collateralAmount;
        }
        if (totalOutcome < minimumTotalOutcome || totalCollateral < minimumTotalCollateral) revert SlippageExceeded();
        if (totalOutcome != 0) outcomeToken.pushExact(recipient, totalOutcome);
        if (totalCollateral != 0) collateralToken.pushExact(recipient, totalCollateral);
    }

    /// @notice Removes liquidity after resolution and redeems the withdrawn YES
    /// tokens in the same transaction.
    function removeAndRedeemBatch(
        bytes32 operationId,
        RemoveBin[] calldata removals,
        uint256 minimumTotalOutcome,
        uint256 minimumTotalCollateral,
        address recipient,
        uint256 deadline
    ) external nonReentrant returns (uint256 totalOutcome, uint256 totalCollateral, uint256 redeemedCollateral) {
        _validateCall(recipient, deadline);
        if (marketState() != MarketState.Resolved) revert MarketNotTrading();
        if (removals.length == 0 || removals.length > MAX_BATCH_BINS) revert InvalidAmount();
        for (uint256 index; index < removals.length; ++index) {
            if (index != 0 && removals[index - 1].binId >= removals[index].binId) revert InvalidBin();
            (uint256 outcomeAmount, uint256 collateralAmount) = _remove(operationId, removals[index], recipient);
            totalOutcome += outcomeAmount;
            totalCollateral += collateralAmount;
        }
        if (totalOutcome < minimumTotalOutcome || totalCollateral < minimumTotalCollateral) revert SlippageExceeded();
        if (totalCollateral != 0) collateralToken.pushExact(recipient, totalCollateral);
        if (totalOutcome != 0) {
            redeemedCollateral = IPredictionVaultView(vault).redeem(totalOutcome, 0, recipient);
        }
    }

    function swapExactInput(
        bool collateralToOutcome,
        uint256 amountIn,
        uint256 minimumAmountOut,
        uint16 maximumBinCrossings,
        address recipient,
        uint256 deadline
    ) external nonReentrant whenTrading returns (uint256 amountOut, uint16 binsConsumed) {
        _validateCall(recipient, deadline);
        if (amountIn == 0 || maximumBinCrossings == 0 || maximumBinCrossings > MAX_SWAP_BIN_CROSSINGS) {
            revert InvalidAmount();
        }
        (collateralToOutcome ? collateralToken : outcomeToken).pullExact(msg.sender, amountIn);
        uint16 activeBinBefore = activeBin;
        uint256 totalFee;
        uint256 protocolFee;
        (amountOut, totalFee, protocolFee, binsConsumed) =
            _executeSwap(collateralToOutcome, amountIn, maximumBinCrossings, currentFeeBps());
        if (amountOut < minimumAmountOut) revert SlippageExceeded();
        (collateralToOutcome ? outcomeToken : collateralToken).pushExact(recipient, amountOut);
        emit ActiveBinUpdated(activeBin);
        emit Swap(
            msg.sender,
            recipient,
            collateralToOutcome,
            amountIn,
            amountOut,
            activeBinBefore,
            activeBin,
            totalFee,
            protocolFee,
            binsConsumed
        );
    }

    /// @notice Quotes an exact-input trade without requiring token balances or approvals.
    /// @dev Uses the same bin traversal and rounding rules as `swapExactInput`.
    function quoteExactInput(bool collateralToOutcome, uint256 amountIn, uint16 maximumBinCrossings)
        public
        view
        returns (uint256 amountOut, uint16 binsConsumed)
    {
        if (amountIn == 0 || maximumBinCrossings == 0 || maximumBinCrossings > MAX_SWAP_BIN_CROSSINGS) {
            revert InvalidAmount();
        }
        uint256 remaining = amountIn;
        uint16 currentBin = activeBin;
        uint256 feeBps = currentFeeBps();
        while (remaining != 0 && binsConsumed < maximumBinCrossings) {
            Bin storage bin = _bins[currentBin];
            uint256 outputReserve = collateralToOutcome ? bin.outcomeReserve : bin.collateralReserve;
            if (outputReserve != 0) {
                uint256 fee = LinearBinMath.feeAmount(remaining, feeBps);
                uint256 netInput = remaining - fee;
                uint256 priceX18 = LinearBinMath.priceFromBin(currentBin, tickX18);
                uint256 output = collateralToOutcome
                    ? LinearBinMath.outcomeForCollateral(netInput, priceX18)
                    : FullMath.mulDiv(netInput, priceX18, 1e18);
                uint256 consumed = remaining;
                if (output > outputReserve) {
                    output = outputReserve;
                    netInput = collateralToOutcome
                        ? LinearBinMath.collateralForOutcome(output, priceX18)
                        : FullMath.mulDivRoundingUp(output, 1e18, priceX18);
                    consumed = FullMath.mulDivRoundingUp(netInput, BPS, BPS - feeBps);
                }
                if (output != 0) {
                    remaining -= consumed;
                    amountOut += output;
                    ++binsConsumed;
                }
            }
            if (remaining == 0) break;
            (bool found, int24 nextBin) = _nonEmptyBins.next(int24(uint24(currentBin)), collateralToOutcome);
            if (!found || nextBin <= 0 || uint24(nextBin) > maximumBin) revert InsufficientLiquidity();
            currentBin = uint16(uint24(nextBin));
        }
        if (remaining != 0) revert InsufficientLiquidity();
    }

    function quoteExactOutput(bool collateralToOutcome, uint256 amountOut, uint16 maximumBinCrossings)
        public
        view
        returns (uint256 amountIn, uint16 binsConsumed)
    {
        if (amountOut == 0 || maximumBinCrossings == 0 || maximumBinCrossings > MAX_SWAP_BIN_CROSSINGS) {
            revert InvalidAmount();
        }
        uint256 remaining = amountOut;
        uint16 currentBin = activeBin;
        uint256 feeBps = currentFeeBps();
        while (remaining != 0 && binsConsumed < maximumBinCrossings) {
            Bin storage bin = _bins[currentBin];
            uint256 reserve = collateralToOutcome ? bin.outcomeReserve : bin.collateralReserve;
            if (reserve != 0) {
                uint256 output = remaining < reserve ? remaining : reserve;
                uint256 priceX18 = LinearBinMath.priceFromBin(currentBin, tickX18);
                uint256 netInput = collateralToOutcome
                    ? LinearBinMath.collateralForOutcome(output, priceX18)
                    : FullMath.mulDivRoundingUp(output, 1e18, priceX18);
                amountIn += FullMath.mulDivRoundingUp(netInput, BPS, BPS - feeBps);
                remaining -= output;
                ++binsConsumed;
            }
            if (remaining == 0) break;
            (bool found, int24 nextBin) = _nonEmptyBins.next(int24(uint24(currentBin)), collateralToOutcome);
            if (!found || nextBin <= 0 || uint24(nextBin) > maximumBin) revert InsufficientLiquidity();
            currentBin = uint16(uint24(nextBin));
        }
        if (remaining != 0) revert InsufficientLiquidity();
    }

    function swapExactOutput(
        bool collateralToOutcome,
        uint256 amountOut,
        uint256 maximumAmountIn,
        uint16 maximumBinCrossings,
        address recipient,
        uint256 deadline
    ) external nonReentrant whenTrading returns (uint256 amountIn, uint16 binsConsumed) {
        _validateCall(recipient, deadline);
        (amountIn, binsConsumed) = quoteExactOutput(collateralToOutcome, amountOut, maximumBinCrossings);
        if (amountIn > maximumAmountIn) revert SlippageExceeded();
        (collateralToOutcome ? collateralToken : outcomeToken).pullExact(msg.sender, amountIn);

        uint16 activeBinBefore = activeBin;
        uint256 remaining = amountOut;
        uint256 totalFee;
        uint256 protocolFee;
        uint16 currentBin = activeBin;
        uint16 consumed;
        uint256 feeBps = currentFeeBps();
        while (remaining != 0 && consumed < maximumBinCrossings) {
            (uint256 input, uint256 output, uint256 fee, uint256 protocolPortion) =
                _consumeBinExactOutput(currentBin, collateralToOutcome, remaining, feeBps);
            if (output != 0) {
                remaining -= output;
                totalFee += fee;
                protocolFee += protocolPortion;
                ++consumed;
            }
            if (remaining == 0) break;
            (bool found, int24 nextBin) = _nonEmptyBins.next(int24(uint24(currentBin)), collateralToOutcome);
            if (!found || nextBin <= 0 || uint24(nextBin) > maximumBin) revert InsufficientLiquidity();
            currentBin = uint16(uint24(nextBin));
            input;
        }
        if (remaining != 0 || consumed != binsConsumed) revert InsufficientLiquidity();
        activeBin = currentBin;
        (collateralToOutcome ? outcomeToken : collateralToken).pushExact(recipient, amountOut);
        emit ActiveBinUpdated(activeBin);
        emit Swap(
            msg.sender,
            recipient,
            collateralToOutcome,
            amountIn,
            amountOut,
            activeBinBefore,
            activeBin,
            totalFee,
            protocolFee,
            consumed
        );
    }

    function setPaused(bool paused_) external onlyAdministrator {
        paused = paused_;
        emit PauseUpdated(paused_);
    }

    function setProtocolFeeConfiguration(address recipient, uint16 shareBps) external onlyAdministrator {
        if (recipient == address(0) || shareBps > BPS) revert InvalidConfiguration();
        protocolFeeRecipient = recipient;
        protocolFeeShareBps = shareBps;
        emit ProtocolFeeConfigurationUpdated(recipient, shareBps);
    }

    function collectProtocolFees() external nonReentrant returns (uint256 outcomeAmount, uint256 collateralAmount) {
        if (msg.sender != protocolFeeRecipient) revert Unauthorized();
        outcomeAmount = protocolOutcomeFees;
        collateralAmount = protocolCollateralFees;
        protocolOutcomeFees = 0;
        protocolCollateralFees = 0;
        if (outcomeAmount != 0) outcomeToken.pushExact(msg.sender, outcomeAmount);
        if (collateralAmount != 0) collateralToken.pushExact(msg.sender, collateralAmount);
        emit ProtocolFeesCollected(msg.sender, outcomeAmount, collateralAmount);
    }

    function _executeSwap(bool collateralToOutcome, uint256 amountIn, uint16 maximumBinCrossings, uint256 feeBps)
        private
        returns (uint256 amountOut, uint256 totalFee, uint256 protocolFee, uint16 binsConsumed)
    {
        SwapState memory swap = SwapState(amountIn, 0, 0, 0, activeBin, 0);
        while (swap.remaining != 0 && swap.consumedBins < maximumBinCrossings) {
            (uint256 consumed, uint256 output, uint256 fee, uint256 protocolPortion) =
                _consumeBin(swap.currentBin, collateralToOutcome, swap.remaining, feeBps);
            if (consumed != 0) {
                swap.remaining -= consumed;
                swap.amountOut += output;
                swap.totalFee += fee;
                swap.protocolFee += protocolPortion;
                ++swap.consumedBins;
            }
            if (swap.remaining == 0) break;
            (bool found, int24 nextBin) = _nonEmptyBins.next(int24(uint24(swap.currentBin)), collateralToOutcome);
            if (!found || nextBin <= 0 || uint24(nextBin) > maximumBin) revert InsufficientLiquidity();
            swap.currentBin = uint16(uint24(nextBin));
        }
        if (swap.remaining != 0) revert InsufficientLiquidity();
        activeBin = swap.currentBin;
        return (swap.amountOut, swap.totalFee, swap.protocolFee, swap.consumedBins);
    }

    function _consumeBin(uint16 binId, bool collateralToOutcome, uint256 availableInput, uint256 feeBps)
        private
        returns (uint256 consumed, uint256 output, uint256 totalFee, uint256 protocolFee)
    {
        Bin storage bin = _bins[binId];
        uint256 outputReserve = collateralToOutcome ? bin.outcomeReserve : bin.collateralReserve;
        if (outputReserve == 0) return (0, 0, 0, 0);
        uint256 priceX18 = LinearBinMath.priceFromBin(binId, tickX18);
        totalFee = LinearBinMath.feeAmount(availableInput, feeBps);
        if (totalFee >= availableInput) return (0, 0, 0, 0);
        uint256 netInput = availableInput - totalFee;
        output = collateralToOutcome
            ? LinearBinMath.outcomeForCollateral(netInput, priceX18)
            : FullMath.mulDiv(netInput, priceX18, 1e18);
        if (output == 0) return (0, 0, 0, 0);
        if (output > outputReserve) {
            output = outputReserve;
            netInput = collateralToOutcome
                ? LinearBinMath.collateralForOutcome(output, priceX18)
                : FullMath.mulDivRoundingUp(output, 1e18, priceX18);
            consumed = FullMath.mulDivRoundingUp(netInput, BPS, BPS - feeBps);
            totalFee = consumed - netInput;
        } else {
            consumed = availableInput;
        }
        protocolFee = FullMath.mulDiv(totalFee, protocolFeeShareBps, BPS);
        if (collateralToOutcome) {
            protocolCollateralFees += _toUint128(protocolFee);
            _setReserves(bin, outputReserve - output, uint256(bin.collateralReserve) + consumed - protocolFee);
        } else {
            protocolOutcomeFees += _toUint128(protocolFee);
            _setReserves(bin, uint256(bin.outcomeReserve) + consumed - protocolFee, outputReserve - output);
        }
    }

    function _consumeBinExactOutput(uint16 binId, bool collateralToOutcome, uint256 requestedOutput, uint256 feeBps)
        private
        returns (uint256 input, uint256 output, uint256 totalFee, uint256 protocolFee)
    {
        Bin storage bin = _bins[binId];
        uint256 outputReserve = collateralToOutcome ? bin.outcomeReserve : bin.collateralReserve;
        if (outputReserve == 0) return (0, 0, 0, 0);
        output = requestedOutput < outputReserve ? requestedOutput : outputReserve;
        uint256 priceX18 = LinearBinMath.priceFromBin(binId, tickX18);
        uint256 netInput = collateralToOutcome
            ? LinearBinMath.collateralForOutcome(output, priceX18)
            : FullMath.mulDivRoundingUp(output, 1e18, priceX18);
        input = FullMath.mulDivRoundingUp(netInput, BPS, BPS - feeBps);
        totalFee = input - netInput;
        protocolFee = FullMath.mulDiv(totalFee, protocolFeeShareBps, BPS);
        if (collateralToOutcome) {
            protocolCollateralFees += _toUint128(protocolFee);
            _setReserves(bin, outputReserve - output, uint256(bin.collateralReserve) + input - protocolFee);
        } else {
            protocolOutcomeFees += _toUint128(protocolFee);
            _setReserves(bin, uint256(bin.outcomeReserve) + input - protocolFee, outputReserve - output);
        }
    }

    function _add(bytes32 operationId, AddBin calldata addition, address recipient) private {
        Bin storage bin = _bins[addition.binId];
        uint256 priceX18 = LinearBinMath.priceFromBin(addition.binId, tickX18);
        uint256 depositValue = LinearBinMath.liquidityValue(addition.outcomeAmount, addition.collateralAmount, priceX18);
        uint256 beforeValue = LinearBinMath.liquidityValue(bin.outcomeReserve, bin.collateralReserve, priceX18);
        uint256 shares;
        if (bin.totalShares == 0) {
            if (depositValue <= MINIMUM_BIN_LIQUIDITY) revert InvalidAmount();
            // Prediction markets must be able to release every outcome token after
            // resolution. Locking minimum shares forever would strand outcome
            // tokens in the pool and permanently consume the global collateral cap.
            // Keep the minimum initial deposit check, but issue all shares to the LP.
            shares = depositValue;
        } else {
            shares = FullMath.mulDiv(depositValue, bin.totalShares, beforeValue);
        }
        if (shares == 0 || shares < addition.minimumShares) revert SlippageExceeded();
        sharesOf[addition.binId][recipient] += shares;
        bin.totalShares += shares;
        _setReserves(
            bin,
            uint256(bin.outcomeReserve) + addition.outcomeAmount,
            uint256(bin.collateralReserve) + addition.collateralAmount
        );
        _nonEmptyBins.set(int24(uint24(addition.binId)));
        emit LiquidityAdded(
            operationId,
            msg.sender,
            recipient,
            addition.binId,
            addition.outcomeAmount,
            addition.collateralAmount,
            shares
        );
    }

    function _remove(bytes32 operationId, RemoveBin calldata removal, address recipient)
        private
        returns (uint256 outcomeAmount, uint256 collateralAmount)
    {
        _validateBin(removal.binId);
        Bin storage bin = _bins[removal.binId];
        uint256 owned = sharesOf[removal.binId][msg.sender];
        if (removal.shares == 0 || removal.shares > owned) revert InsufficientLiquidity();
        outcomeAmount = FullMath.mulDiv(removal.shares, bin.outcomeReserve, bin.totalShares);
        collateralAmount = FullMath.mulDiv(removal.shares, bin.collateralReserve, bin.totalShares);
        if (outcomeAmount < removal.minimumOutcome || collateralAmount < removal.minimumCollateral) {
            revert SlippageExceeded();
        }
        sharesOf[removal.binId][msg.sender] = owned - removal.shares;
        bin.totalShares -= removal.shares;
        _setReserves(
            bin, uint256(bin.outcomeReserve) - outcomeAmount, uint256(bin.collateralReserve) - collateralAmount
        );
        if (bin.outcomeReserve == 0 && bin.collateralReserve == 0) {
            _nonEmptyBins.clear(int24(uint24(removal.binId)));
        }
        emit LiquidityRemoved(
            operationId, msg.sender, recipient, removal.binId, outcomeAmount, collateralAmount, removal.shares
        );
    }

    function _validateDeposit(AddBin calldata addition) private view {
        _validateBin(addition.binId);
        if (addition.outcomeAmount == 0 && addition.collateralAmount == 0) revert InvalidAmount();
        if (addition.binId < activeBin && addition.outcomeAmount != 0) revert InvalidAmount();
        if (addition.binId > activeBin && addition.collateralAmount != 0) revert InvalidAmount();
    }

    function _validateBin(uint16 binId) private view {
        if (binId == 0 || binId > maximumBin) revert InvalidBin();
    }

    function _validateCall(address recipient, uint256 deadline) private view {
        if (block.timestamp > deadline) revert DeadlineExpired();
        if (recipient == address(0)) revert InvalidRecipient();
    }

    function _setReserves(Bin storage bin, uint256 outcomeReserve, uint256 collateralReserve) private {
        if (outcomeReserve > type(uint128).max || collateralReserve > type(uint128).max) {
            revert InsufficientLiquidity();
        }
        totalOutcomeReserve = totalOutcomeReserve - bin.outcomeReserve + outcomeReserve;
        totalCollateralReserve = totalCollateralReserve - bin.collateralReserve + collateralReserve;
        bin.outcomeReserve = uint128(outcomeReserve);
        bin.collateralReserve = uint128(collateralReserve);
    }

    function _toUint128(uint256 value) private pure returns (uint128) {
        if (value > type(uint128).max) revert InvalidAmount();
        return uint128(value);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {TokenTransfer} from "../libraries/TokenTransfer.sol";
import {ReentrancyGuard} from "../security/ReentrancyGuard.sol";
import {DlmmPredictionPool} from "./DlmmPredictionPool.sol";

interface IConditionalVaultRouter {
    function collateral() external view returns (address);
    function yesToken() external view returns (address);
    function noToken() external view returns (address);
    function split(uint256 amount, address recipient) external;
    function merge(uint256 amount, address recipient) external;
}

/// @notice User-facing YES and NO routes over one YES/collateral liquidity book.
contract PredictionRouter is ReentrancyGuard {
    using TokenTransfer for address;

    error InvalidConfiguration();
    error InvalidAmount();
    error SlippageExceeded();

    IConditionalVaultRouter public immutable vault;
    DlmmPredictionPool public immutable pool;
    address public immutable collateralToken;
    address public immutable yesToken;
    address public immutable noToken;

    event PredictionTrade(
        address indexed trader,
        address indexed recipient,
        uint8 indexed side,
        uint256 amountIn,
        uint256 amountOut,
        uint256 collateralNet
    );

    constructor(address vault_, address pool_) {
        if (vault_ == address(0) || pool_ == address(0)) revert InvalidConfiguration();
        IConditionalVaultRouter marketVault = IConditionalVaultRouter(vault_);
        DlmmPredictionPool marketPool = DlmmPredictionPool(pool_);
        address collateral = marketVault.collateral();
        address yes = marketVault.yesToken();
        address no = marketVault.noToken();
        if (
            marketPool.vault() != vault_ || marketPool.collateralToken() != collateral
                || marketPool.outcomeToken() != yes || collateral == address(0) || yes == address(0) || no == address(0)
        ) revert InvalidConfiguration();
        vault = marketVault;
        pool = marketPool;
        collateralToken = collateral;
        yesToken = yes;
        noToken = no;
    }

    /// @notice Buy YES directly from the shared book.
    function buyYes(
        uint256 collateralAmount,
        uint256 minimumYesOut,
        uint16 maximumBinCrossings,
        address recipient,
        uint256 deadline
    ) external nonReentrant returns (uint256 yesOut) {
        _validate(collateralAmount, recipient);
        collateralToken.pullExact(msg.sender, collateralAmount);
        collateralToken.forceApprove(address(pool), collateralAmount);
        (yesOut,) = pool.swapExactInput(true, collateralAmount, minimumYesOut, maximumBinCrossings, recipient, deadline);
        emit PredictionTrade(msg.sender, recipient, 0, collateralAmount, yesOut, collateralAmount);
    }

    /// @notice Sell YES directly into the shared book.
    function sellYes(
        uint256 yesAmount,
        uint256 minimumCollateralOut,
        uint16 maximumBinCrossings,
        address recipient,
        uint256 deadline
    ) external nonReentrant returns (uint256 collateralOut) {
        _validate(yesAmount, recipient);
        yesToken.pullExact(msg.sender, yesAmount);
        yesToken.forceApprove(address(pool), yesAmount);
        (collateralOut,) =
            pool.swapExactInput(false, yesAmount, minimumCollateralOut, maximumBinCrossings, recipient, deadline);
        emit PredictionTrade(msg.sender, recipient, 1, yesAmount, collateralOut, collateralOut);
    }

    /// @notice Buy NO by splitting a complete set and selling the paired YES.
    function buyNo(
        uint256 collateralAmount,
        uint256 minimumCollateralRefund,
        uint16 maximumBinCrossings,
        address recipient,
        uint256 deadline
    ) external nonReentrant returns (uint256 noOut, uint256 collateralRefund) {
        _validate(collateralAmount, recipient);
        collateralToken.pullExact(msg.sender, collateralAmount);
        collateralToken.forceApprove(address(vault), collateralAmount);
        vault.split(collateralAmount, address(this));
        yesToken.forceApprove(address(pool), collateralAmount);
        (collateralRefund,) = pool.swapExactInput(
            false, collateralAmount, minimumCollateralRefund, maximumBinCrossings, recipient, deadline
        );
        noToken.pushExact(recipient, collateralAmount);
        noOut = collateralAmount;
        emit PredictionTrade(msg.sender, recipient, 2, collateralAmount, noOut, collateralAmount - collateralRefund);
    }

    /// @notice Sell NO by buying the matching YES and merging the complete set.
    function sellNo(
        uint256 noAmount,
        uint256 maximumCollateralIn,
        uint256 minimumNetCollateralOut,
        uint16 maximumBinCrossings,
        address recipient,
        uint256 deadline
    ) external nonReentrant returns (uint256 collateralIn, uint256 netCollateralOut) {
        _validate(noAmount, recipient);
        if (maximumCollateralIn == 0) revert InvalidAmount();
        noToken.pullExact(msg.sender, noAmount);
        collateralToken.pullExact(msg.sender, maximumCollateralIn);
        collateralToken.forceApprove(address(pool), maximumCollateralIn);
        (collateralIn,) =
            pool.swapExactOutput(true, noAmount, maximumCollateralIn, maximumBinCrossings, address(this), deadline);
        vault.merge(noAmount, recipient);
        if (maximumCollateralIn > collateralIn) {
            collateralToken.pushExact(msg.sender, maximumCollateralIn - collateralIn);
        }
        if (collateralIn >= noAmount) revert SlippageExceeded();
        netCollateralOut = noAmount - collateralIn;
        if (netCollateralOut < minimumNetCollateralOut) revert SlippageExceeded();
        emit PredictionTrade(msg.sender, recipient, 3, noAmount, netCollateralOut, netCollateralOut);
    }

    function _validate(uint256 amount, address recipient) private pure {
        if (amount == 0) revert InvalidAmount();
        if (recipient == address(0)) revert InvalidConfiguration();
    }
}

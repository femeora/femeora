// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IERC20Minimal} from "../interfaces/IERC20Minimal.sol";
import {TokenTransfer} from "../libraries/TokenTransfer.sol";
import {FullMath} from "../math/FullMath.sol";
import {ReentrancyGuard} from "../security/ReentrancyGuard.sol";
import {OutcomeToken} from "./OutcomeToken.sol";

interface IGlobalPredictionCollateralController {
    function reservePredictionCollateral(uint256 amount) external;
    function releasePredictionCollateral(uint256 amount) external;
}

/// @notice Collateral vault for one binary prediction market.
contract ConditionalVault is ReentrancyGuard {
    uint256 public constant PAYOUT_SCALE = 1e18;
    uint256 public constant FALLBACK_DELAY = 30 days;

    enum State {
        Open,
        Resolved
    }

    error Unauthorized();
    error InvalidConfiguration();
    error InvalidAmount();
    error InvalidState();
    error FallbackNotReady();
    error CollateralCapExceeded();

    address public immutable collateral;
    address public immutable resolver;
    address public immutable collateralController;
    uint64 public immutable resolutionDeadline;
    uint256 public immutable collateralCap;
    OutcomeToken public immutable yesToken;
    OutcomeToken public immutable noToken;

    State public state;
    uint256 public payoutYesX18;
    uint256 public payoutNoX18;
    uint256 public collateralLocked;

    event Split(address indexed account, address indexed recipient, uint256 amount);
    event Merged(address indexed account, address indexed recipient, uint256 amount);
    event Resolved(uint256 payoutYesX18, uint256 payoutNoX18, bool fallbackResolution);
    event Redeemed(
        address indexed account,
        address indexed recipient,
        uint256 yesAmount,
        uint256 noAmount,
        uint256 collateralAmount
    );

    modifier onlyResolver() {
        if (msg.sender != resolver) revert Unauthorized();
        _;
    }

    constructor(
        address collateral_,
        uint8 collateralDecimals,
        address resolver_,
        address collateralController_,
        uint64 resolutionDeadline_,
        uint256 collateralCap_,
        string memory marketSymbol
    ) {
        if (
            collateral_ == address(0) || resolver_ == address(0) || resolutionDeadline_ <= block.timestamp
                || collateralDecimals > 36 || collateralCap_ == 0 || bytes(marketSymbol).length == 0
        ) revert InvalidConfiguration();
        collateral = collateral_;
        resolver = resolver_;
        collateralController = collateralController_;
        resolutionDeadline = resolutionDeadline_;
        collateralCap = collateralCap_;
        yesToken = new OutcomeToken(
            string.concat(marketSymbol, " YES"), string.concat(marketSymbol, "-YES"), collateralDecimals, address(this)
        );
        noToken = new OutcomeToken(
            string.concat(marketSymbol, " NO"), string.concat(marketSymbol, "-NO"), collateralDecimals, address(this)
        );
    }

    function split(uint256 amount, address recipient) external nonReentrant {
        if (state != State.Open) revert InvalidState();
        if (amount == 0 || recipient == address(0)) revert InvalidAmount();
        if (collateralLocked + amount > collateralCap) revert CollateralCapExceeded();
        if (collateralController != address(0)) {
            IGlobalPredictionCollateralController(collateralController).reservePredictionCollateral(amount);
        }
        TokenTransfer.pullExact(collateral, msg.sender, amount);
        collateralLocked += amount;
        yesToken.mint(recipient, amount);
        noToken.mint(recipient, amount);
        emit Split(msg.sender, recipient, amount);
    }

    function merge(uint256 amount, address recipient) external nonReentrant {
        if (state != State.Open) revert InvalidState();
        if (amount == 0 || recipient == address(0)) revert InvalidAmount();
        yesToken.burn(msg.sender, amount);
        noToken.burn(msg.sender, amount);
        collateralLocked -= amount;
        if (collateralController != address(0)) {
            IGlobalPredictionCollateralController(collateralController).releasePredictionCollateral(amount);
        }
        TokenTransfer.pushExact(collateral, recipient, amount);
        emit Merged(msg.sender, recipient, amount);
    }

    function resolve(uint256 payoutYesX18_, uint256 payoutNoX18_) external onlyResolver {
        _resolve(payoutYesX18_, payoutNoX18_, false);
    }

    function fallbackInvalid() external {
        if (block.timestamp < uint256(resolutionDeadline) + FALLBACK_DELAY) revert FallbackNotReady();
        _resolve(PAYOUT_SCALE / 2, PAYOUT_SCALE / 2, true);
    }

    function redeem(uint256 yesAmount, uint256 noAmount, address recipient)
        external
        nonReentrant
        returns (uint256 collateralAmount)
    {
        if (state != State.Resolved) revert InvalidState();
        if ((yesAmount == 0 && noAmount == 0) || recipient == address(0)) revert InvalidAmount();
        if (yesAmount != 0) yesToken.burn(msg.sender, yesAmount);
        if (noAmount != 0) noToken.burn(msg.sender, noAmount);
        collateralAmount = FullMath.mulDiv(yesAmount, payoutYesX18, PAYOUT_SCALE)
            + FullMath.mulDiv(noAmount, payoutNoX18, PAYOUT_SCALE);
        collateralLocked -= collateralAmount;
        if (collateralController != address(0)) {
            IGlobalPredictionCollateralController(collateralController).releasePredictionCollateral(collateralAmount);
        }
        TokenTransfer.pushExact(collateral, recipient, collateralAmount);
        emit Redeemed(msg.sender, recipient, yesAmount, noAmount, collateralAmount);
    }

    function collateralBalance() external view returns (uint256) {
        return IERC20Minimal(collateral).balanceOf(address(this));
    }

    function outstandingLiability() external view returns (uint256) {
        if (state == State.Open) return yesToken.totalSupply();
        return FullMath.mulDiv(yesToken.totalSupply(), payoutYesX18, PAYOUT_SCALE)
            + FullMath.mulDiv(noToken.totalSupply(), payoutNoX18, PAYOUT_SCALE);
    }

    function _resolve(uint256 payoutYesX18_, uint256 payoutNoX18_, bool fallbackResolution) private {
        if (state != State.Open) revert InvalidState();
        if (payoutYesX18_ + payoutNoX18_ != PAYOUT_SCALE) revert InvalidConfiguration();
        state = State.Resolved;
        payoutYesX18 = payoutYesX18_;
        payoutNoX18 = payoutNoX18_;
        emit Resolved(payoutYesX18_, payoutNoX18_, fallbackResolution);
    }
}

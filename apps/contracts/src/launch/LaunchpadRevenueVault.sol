// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {TokenTransfer} from "../libraries/TokenTransfer.sol";
import {ReentrancyGuard} from "../security/ReentrancyGuard.sol";

/// @notice Fixed-supply launchpad revenue shares with quote-token accounting.
/// Revenue is recognized from balance deltas, so existing curve and graduation
/// fee transfers can pay this vault without introducing a parallel fee router.
contract LaunchpadRevenueVault is ReentrancyGuard {
    using TokenTransfer for address;

    error DeadlineExpired();
    error InsufficientAllowance();
    error InsufficientBalance();
    error InvalidAmount();
    error InvalidRecipient();
    error OwnerStakeProtected();
    error OwnerSharesLocked();
    error SaleUnavailable();
    error UnauthorizedOwner();

    uint256 public constant TOTAL_SHARES = 1_000_000 ether;
    uint16 public constant MIN_OWNER_BPS = 2_000;
    uint16 private constant BPS_DENOMINATOR = 10_000;
    uint256 public constant OWNER_LOCK_DURATION = 30 days;
    uint256 private constant ACC_PRECISION = 1e27;

    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public constant totalSupply = TOTAL_SHARES;

    uint256 public immutable launchpadId;
    address public immutable launchpadOwner;
    address public immutable quoteToken;
    uint256 public immutable minimumOwnerShares;

    mapping(address account => uint256 amount) public balanceOf;
    mapping(address owner => mapping(address spender => uint256 amount)) public allowance;

    uint256 public revenuePerShare;
    uint256 public totalRevenueReceived;
    uint256 public totalRevenueClaimed;
    mapping(address account => uint256 amount) public accruedRevenueScaled;
    mapping(address account => uint256 amount) public revenueDebtScaled;

    uint256 public saleSharesRemaining;
    uint256 public salePricePerShare;
    uint48 public saleDeadline;
    uint48 public ownerLockedUntil;
    bool public outsideHolders;

    event Approval(address indexed owner, address indexed spender, uint256 amount);
    event Transfer(address indexed from, address indexed to, uint256 amount);
    event RevenueSynced(address indexed token, uint256 amount, uint256 revenuePerShare);
    event RevenueClaimed(address indexed account, address indexed token, uint256 amount);
    event SaleConfigured(uint256 shares, uint256 pricePerShare, uint48 deadline);
    event SaleCancelled(uint256 returnedShares);
    event SharesPurchased(address indexed buyer, uint256 shares, uint256 quotePaid);

    constructor(
        uint256 launchpadId_,
        address owner_,
        address quoteToken_,
        string memory launchpadName,
        string memory launchpadSymbol,
        uint16 minimumOwnerBps
    ) {
        if (launchpadId_ == 0 || owner_ == address(0) || quoteToken_ == address(0)) {
            revert InvalidRecipient();
        }
        launchpadId = launchpadId_;
        launchpadOwner = owner_;
        quoteToken = quoteToken_;
        if (minimumOwnerBps < MIN_OWNER_BPS || minimumOwnerBps > BPS_DENOMINATOR) {
            revert InvalidAmount();
        }
        minimumOwnerShares = TOTAL_SHARES * minimumOwnerBps / BPS_DENOMINATOR;
        name = string.concat(launchpadName, " Revenue Share");
        symbol = string.concat("lp", launchpadSymbol);
        balanceOf[owner_] = TOTAL_SHARES;
        emit Transfer(address(0), owner_, TOTAL_SHARES);
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address recipient, uint256 amount) external returns (bool) {
        _transfer(msg.sender, recipient, amount, false);
        return true;
    }

    function transferFrom(address sender, address recipient, uint256 amount) external returns (bool) {
        uint256 approved = allowance[sender][msg.sender];
        if (approved != type(uint256).max) {
            if (approved < amount) revert InsufficientAllowance();
            allowance[sender][msg.sender] = approved - amount;
            emit Approval(sender, msg.sender, approved - amount);
        }
        _transfer(sender, recipient, amount, false);
        return true;
    }

    /// @param pricePerShare Quote-token base units paid for one 1e18 share.
    function configureSale(uint256 shares, uint256 pricePerShare, uint48 deadline) external nonReentrant {
        if (msg.sender != launchpadOwner) revert UnauthorizedOwner();
        if (shares == 0 || pricePerShare == 0) revert InvalidAmount();
        if (deadline <= block.timestamp) revert DeadlineExpired();
        if (block.timestamp < ownerLockedUntil) revert OwnerSharesLocked();
        _syncRevenue();
        if (saleSharesRemaining != 0) _cancelSale();
        if (balanceOf[launchpadOwner] < shares + minimumOwnerShares) revert OwnerStakeProtected();
        _transfer(launchpadOwner, address(this), shares, true);
        saleSharesRemaining = shares;
        salePricePerShare = pricePerShare;
        saleDeadline = deadline;
        emit SaleConfigured(shares, pricePerShare, deadline);
    }

    function cancelSale() external nonReentrant {
        if (msg.sender != launchpadOwner) revert UnauthorizedOwner();
        _syncRevenue();
        _cancelSale();
    }

    function buyShares(uint256 shares, uint256 maximumQuote, address recipient)
        external
        nonReentrant
        returns (uint256 quotePaid)
    {
        if (recipient == address(0) || recipient == launchpadOwner || recipient == address(this)) {
            revert InvalidRecipient();
        }
        if (shares == 0 || shares > saleSharesRemaining || block.timestamp > saleDeadline) {
            revert SaleUnavailable();
        }
        quotePaid = _mulDivUp(shares, salePricePerShare, 1 ether);
        if (quotePaid == 0 || quotePaid > maximumQuote) revert InvalidAmount();
        quoteToken.pullExact(msg.sender, quotePaid);
        quoteToken.pushExact(launchpadOwner, quotePaid);
        saleSharesRemaining -= shares;
        outsideHolders = true;
        uint256 lockUntil = block.timestamp + OWNER_LOCK_DURATION;
        if (lockUntil > ownerLockedUntil) ownerLockedUntil = uint48(lockUntil);
        _transfer(address(this), recipient, shares, true);
        emit SharesPurchased(recipient, shares, quotePaid);
    }

    function syncRevenue() external nonReentrant returns (uint256 received) {
        received = _syncRevenue();
    }

    function claimableRevenue(address account) external view returns (uint256) {
        uint256 projectedPerShare = revenuePerShare;
        uint256 observed = _quoteBalance() + totalRevenueClaimed;
        if (observed > totalRevenueReceived) {
            projectedPerShare += (observed - totalRevenueReceived) * ACC_PRECISION / TOTAL_SHARES;
        }
        uint256 grossScaled = balanceOf[account] * projectedPerShare;
        uint256 debtScaled = revenueDebtScaled[account];
        uint256 pendingScaled = grossScaled > debtScaled ? grossScaled - debtScaled : 0;
        return (accruedRevenueScaled[account] + pendingScaled) / ACC_PRECISION;
    }

    function claimRevenue(address recipient) external nonReentrant returns (uint256 amount) {
        if (recipient == address(0)) revert InvalidRecipient();
        _syncRevenue();
        _settle(msg.sender);
        uint256 scaled = accruedRevenueScaled[msg.sender];
        amount = scaled / ACC_PRECISION;
        if (amount == 0) revert InvalidAmount();
        accruedRevenueScaled[msg.sender] = scaled - amount * ACC_PRECISION;
        totalRevenueClaimed += amount;
        quoteToken.pushExact(recipient, amount);
        emit RevenueClaimed(msg.sender, quoteToken, amount);
    }

    function _cancelSale() private {
        uint256 remaining = saleSharesRemaining;
        saleSharesRemaining = 0;
        salePricePerShare = 0;
        saleDeadline = 0;
        if (remaining != 0) _transfer(address(this), launchpadOwner, remaining, true);
        emit SaleCancelled(remaining);
    }

    function _transfer(address sender, address recipient, uint256 amount, bool bypassOwnerLock) private {
        if (recipient == address(0)) revert InvalidRecipient();
        if (amount == 0 || balanceOf[sender] < amount) revert InsufficientBalance();
        if (sender == launchpadOwner && !bypassOwnerLock) {
            if (block.timestamp < ownerLockedUntil) revert OwnerSharesLocked();
            if (balanceOf[sender] - amount < minimumOwnerShares) revert OwnerStakeProtected();
        }
        _syncRevenue();
        _settle(sender);
        if (recipient != sender) _settle(recipient);
        balanceOf[sender] -= amount;
        balanceOf[recipient] += amount;
        revenueDebtScaled[sender] = balanceOf[sender] * revenuePerShare;
        revenueDebtScaled[recipient] = balanceOf[recipient] * revenuePerShare;
        emit Transfer(sender, recipient, amount);
    }

    function _syncRevenue() private returns (uint256 received) {
        uint256 observed = _quoteBalance() + totalRevenueClaimed;
        if (observed <= totalRevenueReceived) return 0;
        received = observed - totalRevenueReceived;
        totalRevenueReceived = observed;
        uint256 increment = received * ACC_PRECISION / TOTAL_SHARES;
        revenuePerShare += increment;
        // Shares waiting in the sale escrow remain economically owned by the
        // launchpad owner until purchased; their revenue must never be stranded.
        uint256 escrowRevenueScaled = balanceOf[address(this)] * increment;
        if (escrowRevenueScaled != 0) accruedRevenueScaled[launchpadOwner] += escrowRevenueScaled;
        revenueDebtScaled[address(this)] = balanceOf[address(this)] * revenuePerShare;
        emit RevenueSynced(quoteToken, received, revenuePerShare);
    }

    function _settle(address account) private {
        uint256 grossScaled = balanceOf[account] * revenuePerShare;
        uint256 debtScaled = revenueDebtScaled[account];
        if (grossScaled > debtScaled) accruedRevenueScaled[account] += grossScaled - debtScaled;
        revenueDebtScaled[account] = grossScaled;
    }

    function _quoteBalance() private view returns (uint256 balance) {
        (bool success, bytes memory result) =
            quoteToken.staticcall(abi.encodeWithSignature("balanceOf(address)", address(this)));
        if (!success || result.length < 32) revert InvalidAmount();
        balance = abi.decode(result, (uint256));
    }

    function _mulDivUp(uint256 x, uint256 y, uint256 denominator) private pure returns (uint256 result) {
        if (x != 0 && y > type(uint256).max / x) revert InvalidAmount();
        uint256 product = x * y;
        result = product / denominator;
        if (product % denominator != 0) result += 1;
    }
}

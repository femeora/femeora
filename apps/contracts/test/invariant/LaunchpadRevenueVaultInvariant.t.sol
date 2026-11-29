// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LaunchpadRevenueVault} from "../../src/launch/LaunchpadRevenueVault.sol";
import {MockERC20} from "../mocks/MockERC20.sol";

contract RevenueShareActor {
    LaunchpadRevenueVault public immutable vault;

    constructor(LaunchpadRevenueVault vault_) {
        vault = vault_;
    }

    function move(address recipient, uint256 amount) external {
        vault.transfer(recipient, amount);
    }

    function claim() external {
        if (vault.claimableRevenue(address(this)) != 0) vault.claimRevenue(address(this));
    }
}

contract LaunchpadRevenueVaultHandler {
    MockERC20 public immutable quote;
    LaunchpadRevenueVault public immutable vault;
    RevenueShareActor public immutable holderA;
    RevenueShareActor public immutable holderB;

    constructor() {
        quote = new MockERC20("Global Dollar", "USDG", 6);
        vault = new LaunchpadRevenueVault(1, address(this), address(quote), "Invariant", "INV", 2_000);
        holderA = new RevenueShareActor(vault);
        holderB = new RevenueShareActor(vault);

        vault.configureSale(600_000 ether, 1e6, uint48(block.timestamp + 365 days));
        quote.mint(address(this), 600_000e6);
        quote.approve(address(vault), type(uint256).max);
        vault.buyShares(300_000 ether, 300_000e6, address(holderA));
        vault.buyShares(300_000 ether, 300_000e6, address(holderB));
    }

    function addRevenue(uint96 rawAmount) external {
        uint256 amount = uint256(rawAmount) % 1_000_000e6 + 1;
        quote.mint(address(vault), amount);
        vault.syncRevenue();
    }

    function moveAtoB(uint96 rawAmount) external {
        _move(holderA, address(holderB), rawAmount);
    }

    function moveBtoA(uint96 rawAmount) external {
        _move(holderB, address(holderA), rawAmount);
    }

    function claimA() external {
        holderA.claim();
    }

    function claimB() external {
        holderB.claim();
    }

    function claimOwner() external {
        if (vault.claimableRevenue(address(this)) != 0) vault.claimRevenue(address(this));
    }

    function _move(RevenueShareActor sender, address recipient, uint96 rawAmount) private {
        uint256 balance = vault.balanceOf(address(sender));
        if (balance == 0) return;
        uint256 amount = uint256(rawAmount) % balance + 1;
        sender.move(recipient, amount);
    }
}

contract LaunchpadRevenueVaultInvariant {
    LaunchpadRevenueVaultHandler private handler;
    LaunchpadRevenueVault private vault;
    MockERC20 private quote;
    address[] private _targets;

    function setUp() public {
        handler = new LaunchpadRevenueVaultHandler();
        vault = handler.vault();
        quote = handler.quote();
        _targets.push(address(handler));
    }

    function targetContracts() external view returns (address[] memory) {
        return _targets;
    }

    function invariant_ShareSupplyIsConserved() public view {
        uint256 balances = vault.balanceOf(address(handler)) + vault.balanceOf(address(handler.holderA()))
            + vault.balanceOf(address(handler.holderB())) + vault.balanceOf(address(vault));
        require(balances == vault.TOTAL_SHARES(), "share supply drift");
        require(vault.balanceOf(address(handler)) >= vault.minimumOwnerShares(), "owner stake below minimum");
    }

    function invariant_RecognizedRevenueIsFullyBacked() public view {
        require(
            quote.balanceOf(address(vault)) + vault.totalRevenueClaimed() == vault.totalRevenueReceived(),
            "recognized revenue not backed"
        );
        require(vault.totalRevenueClaimed() <= vault.totalRevenueReceived(), "claims exceed revenue");
    }

    function invariant_ClaimsAndClaimableConserveRevenueWithinRounding() public view {
        uint256 accounted = vault.totalRevenueClaimed() + vault.claimableRevenue(address(handler))
            + vault.claimableRevenue(address(handler.holderA())) + vault.claimableRevenue(address(handler.holderB()));
        uint256 received = vault.totalRevenueReceived();
        require(accounted <= received, "holder accounting exceeds revenue");
        require(received - accounted <= 3, "holder accounting dust too large");
    }
}

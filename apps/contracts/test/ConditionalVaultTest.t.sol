// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ConditionalVault} from "../src/prediction/ConditionalVault.sol";
import {OutcomeToken} from "../src/prediction/OutcomeToken.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface Vm {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert(bytes4) external;
}

contract ConditionalVaultTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant ALICE = address(0xA11CE);
    address private constant BOB = address(0xB0B);

    MockERC20 private collateral;
    ConditionalVault private vault;
    OutcomeToken private yes;
    OutcomeToken private no;
    uint64 private deadline;

    function setUp() public {
        collateral = new MockERC20("Global Dollar", "USDG", 6);
        deadline = uint64(block.timestamp + 7 days);
        vault = new ConditionalVault(address(collateral), 6, address(this), address(0), deadline, 5_000e6, "FEM-100M");
        yes = vault.yesToken();
        no = vault.noToken();
        collateral.mint(ALICE, 1_000_000e6);
        vm.prank(ALICE);
        collateral.approve(address(vault), type(uint256).max);
    }

    function test_SplitAndMergeMaintainCompleteSetInvariant() public {
        vm.prank(ALICE);
        vault.split(100e6, ALICE);
        require(yes.balanceOf(ALICE) == 100e6, "yes mint");
        require(no.balanceOf(ALICE) == 100e6, "no mint");
        require(collateral.balanceOf(address(vault)) == 100e6, "collateral locked");
        require(vault.outstandingLiability() == 100e6, "liability");

        vm.prank(ALICE);
        vault.merge(40e6, BOB);
        require(yes.balanceOf(ALICE) == 60e6, "yes burn");
        require(no.balanceOf(ALICE) == 60e6, "no burn");
        require(collateral.balanceOf(BOB) == 40e6, "merge payout");
        require(vault.collateralLocked() == 60e6, "locked accounting");
    }

    function test_YesResolutionPaysOnlyYes() public {
        vm.prank(ALICE);
        vault.split(100e6, ALICE);
        vault.resolve(1e18, 0);

        vm.prank(ALICE);
        uint256 paid = vault.redeem(100e6, 100e6, ALICE);
        require(paid == 100e6, "yes payout");
        require(vault.collateralLocked() == 0, "fully redeemed");
        require(yes.totalSupply() == 0 && no.totalSupply() == 0, "burned outcomes");
    }

    function test_InvalidResolutionPaysHalfPerOutcome() public {
        vm.prank(ALICE);
        vault.split(100e6, ALICE);
        vault.resolve(5e17, 5e17);

        vm.prank(ALICE);
        uint256 paid = vault.redeem(40e6, 20e6, BOB);
        require(paid == 30e6, "invalid payout");
        require(collateral.balanceOf(BOB) == 30e6, "recipient payout");
        require(vault.outstandingLiability() == 70e6, "remaining liability");
    }

    function test_FallbackInvalidCannotLeaveFundsStuck() public {
        vm.prank(ALICE);
        vault.split(10e6, ALICE);
        vm.expectRevert(ConditionalVault.FallbackNotReady.selector);
        vault.fallbackInvalid();

        vm.warp(uint256(deadline) + 30 days);
        vault.fallbackInvalid();
        require(vault.payoutYesX18() == 5e17 && vault.payoutNoX18() == 5e17, "fallback payout");
    }

    function test_RejectsSplitAndMergeAfterResolution() public {
        vault.resolve(0, 1e18);
        vm.expectRevert(ConditionalVault.InvalidState.selector);
        vm.prank(ALICE);
        vault.split(1e6, ALICE);
        vm.expectRevert(ConditionalVault.InvalidState.selector);
        vm.prank(ALICE);
        vault.merge(1e6, ALICE);
    }

    function test_CollateralCapCannotBeExceeded() public {
        collateral.mint(ALICE, 5_000e6);
        vm.prank(ALICE);
        vault.split(5_000e6, ALICE);
        vm.expectRevert(ConditionalVault.CollateralCapExceeded.selector);
        vm.prank(ALICE);
        vault.split(1, ALICE);
    }

    function testFuzz_CompleteSetAccountingAlwaysRemainsFullyCollateralized(uint256 rawAmount, uint256 rawMerge)
        public
    {
        uint256 amount = 1 + (rawAmount % 5_000e6);
        uint256 mergeAmount = rawMerge % (amount + 1);
        vm.prank(ALICE);
        vault.split(amount, ALICE);
        if (mergeAmount != 0) {
            vm.prank(ALICE);
            vault.merge(mergeAmount, ALICE);
        }
        uint256 remaining = amount - mergeAmount;
        require(yes.totalSupply() == remaining && no.totalSupply() == remaining, "complete set supply");
        require(vault.collateralLocked() == remaining, "locked accounting");
        require(collateral.balanceOf(address(vault)) >= vault.outstandingLiability(), "fully collateralized");
    }
}

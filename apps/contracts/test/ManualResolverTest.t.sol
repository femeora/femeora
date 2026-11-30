// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ConditionalVault} from "../src/prediction/ConditionalVault.sol";
import {ManualResolver} from "../src/prediction/ManualResolver.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface ResolverVm {
    function prank(address) external;
    function warp(uint256) external;
    function expectRevert(bytes4) external;
}

contract ManualResolverTest {
    ResolverVm private constant vm = ResolverVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant DISPUTER = address(0xD15);

    ManualResolver private resolver;
    ConditionalVault private vault;
    uint64 private closeTime;

    function setUp() public {
        resolver = new ManualResolver(address(this), 24 hours);
        MockERC20 collateral = new MockERC20("Global Dollar", "USDG", 6);
        closeTime = uint64(block.timestamp + 1 days);
        vault = new ConditionalVault(
            address(collateral), 6, address(resolver), address(0), uint64(block.timestamp + 7 days), 5_000e6, "FEM-100M"
        );
        resolver.registerMarket(address(vault), closeTime);
    }

    function test_ProposalFinalizesAfterChallengeWindow() public {
        bytes32 evidence = keccak256("primary source");
        vm.warp(closeTime);
        resolver.propose(address(vault), 1e18, 0, evidence);
        vm.expectRevert(ManualResolver.ChallengeActive.selector);
        resolver.finalize(address(vault));

        vm.warp(block.timestamp + 24 hours);
        resolver.finalize(address(vault));
        require(uint8(vault.state()) == uint8(ConditionalVault.State.Resolved), "resolved");
        require(vault.payoutYesX18() == 1e18, "yes wins");
    }

    function test_PublicDisputeAndSingleRevision() public {
        vm.warp(closeTime);
        resolver.propose(address(vault), 1e18, 0, keccak256("first evidence"));
        vm.prank(DISPUTER);
        resolver.dispute(address(vault), keccak256("dispute evidence"));
        require(resolver.disputeNotes(address(vault), 1) == keccak256("dispute evidence"), "note recorded");

        resolver.revise(address(vault), 5e17, 5e17, keccak256("revised evidence"));
        vm.expectRevert(ManualResolver.RevisionAlreadyUsed.selector);
        resolver.revise(address(vault), 0, 1e18, keccak256("second revision"));

        vm.warp(block.timestamp + 24 hours);
        resolver.finalize(address(vault));
        require(vault.payoutYesX18() == 5e17 && vault.payoutNoX18() == 5e17, "invalid outcome");
    }

    function test_RejectsInvalidPayoutVectorAndLateDispute() public {
        vm.warp(closeTime);
        vm.expectRevert(ManualResolver.InvalidProposal.selector);
        resolver.propose(address(vault), 6e17, 5e17, keccak256("bad payout"));

        resolver.propose(address(vault), 0, 1e18, keccak256("valid payout"));
        vm.warp(block.timestamp + 24 hours);
        vm.expectRevert(ManualResolver.ChallengeClosed.selector);
        vm.prank(DISPUTER);
        resolver.dispute(address(vault), keccak256("too late"));
    }

    function test_CommitteeCanBeHandedToGovernance() public {
        resolver.setCommittee(DISPUTER);
        require(resolver.committee() == DISPUTER, "committee handover");
        vm.expectRevert(ManualResolver.Unauthorized.selector);
        resolver.setRegistrar(address(0xBEEF), true);
        vm.prank(DISPUTER);
        resolver.setRegistrar(address(0xBEEF), true);
        require(resolver.isRegistrar(address(0xBEEF)), "new committee controls registrar");
    }

    function test_OutcomeCannotBeProposedWhileMarketTrades() public {
        vm.expectRevert(ManualResolver.MarketStillTrading.selector);
        resolver.propose(address(vault), 1e18, 0, keccak256("premature"));
    }
}

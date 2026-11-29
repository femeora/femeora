// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {LaunchConfigRegistry} from "../src/launch/LaunchConfigRegistry.sol";
import {LaunchpadRegistry} from "../src/launch/LaunchpadRegistry.sol";
import {LaunchpadRevenueVault} from "../src/launch/LaunchpadRevenueVault.sol";
import {LaunchpadRevenueVaultFactory} from "../src/launch/LaunchpadRevenueVaultFactory.sol";
import {LaunchTypes} from "../src/launch/LaunchTypes.sol";
import {ERC1967Proxy} from "../src/proxy/ERC1967Proxy.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface RevenueVaultVm {
    function prank(address account) external;
    function startPrank(address account) external;
    function stopPrank() external;
    function warp(uint256 timestamp) external;
}

contract LaunchpadRevenueVaultTest {
    RevenueVaultVm private constant vm = RevenueVaultVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address private constant BUYER = address(0xB0B);
    address private constant RECIPIENT = address(0xCA11);

    MockERC20 private quote;
    LaunchpadRegistry private registry;
    LaunchpadRevenueVaultFactory private factory;
    LaunchpadRevenueVault private vault;

    function setUp() public {
        quote = new MockERC20("Global Dollar", "USDG", 6);
        registry = LaunchpadRegistry(
            address(
                new ERC1967Proxy(
                    address(new LaunchpadRegistry()),
                    abi.encodeCall(LaunchpadRegistry.initialize, (address(this), address(this)))
                )
            )
        );
        registry.setRole(registry.FACTORY_ROLE(), address(this), true);
        uint256 launchpadId = registry.registerLaunchpad(_launchpad(), new address[](0));

        factory = LaunchpadRevenueVaultFactory(
            address(
                new ERC1967Proxy(
                    address(new LaunchpadRevenueVaultFactory()),
                    abi.encodeCall(LaunchpadRevenueVaultFactory.initialize, (address(this), address(this), registry))
                )
            )
        );
        registry.setRevenueVaultFactory(address(factory));
        address predicted = factory.predictRevenueVault(launchpadId, "FEMORA", 2_000);
        address deployed = factory.createRevenueVault(launchpadId, "FEMORA", 2_000);
        require(predicted == deployed, "prediction mismatch");
        vault = LaunchpadRevenueVault(deployed);
        require(registry.launchpad(launchpadId).feeRecipient == deployed, "recipient not activated");
    }

    function testSaleRevenueClaimsAndTransferAccounting() public {
        vault.configureSale(200_000 ether, 2e6, uint48(block.timestamp + 7 days));
        quote.mint(BUYER, 1_000e6);
        vm.startPrank(BUYER);
        quote.approve(address(vault), type(uint256).max);
        uint256 paid = vault.buyShares(100 ether, 200e6, BUYER);
        vm.stopPrank();
        require(paid == 200e6, "sale payment");
        require(vault.balanceOf(BUYER) == 100 ether, "buyer shares");
        require(quote.balanceOf(address(this)) == 200e6, "owner sale proceeds");
        require(vault.totalRevenueReceived() == 0, "sale proceeds counted as revenue");
        require(vault.outsideHolders(), "outside holder missing");

        quote.mint(address(vault), 1_000e6);
        vault.syncRevenue();
        require(vault.claimableRevenue(BUYER) == 100_000, "buyer first revenue");
        uint256 ownerClaimable = vault.claimableRevenue(address(this));
        require(ownerClaimable >= 999_899_999 && ownerClaimable <= 999_900_001, "owner first revenue");

        vm.prank(BUYER);
        vault.transfer(RECIPIENT, 50 ether);
        quote.mint(address(vault), 1_000e6);
        vault.syncRevenue();
        require(vault.claimableRevenue(BUYER) == 150_000, "buyer accrued revenue");
        require(vault.claimableRevenue(RECIPIENT) == 50_000, "recipient revenue");

        uint256 before = quote.balanceOf(BUYER);
        vm.prank(BUYER);
        uint256 claimed = vault.claimRevenue(BUYER);
        require(claimed == 150_000, "buyer claim");
        require(quote.balanceOf(BUYER) == before + claimed, "buyer payout");
        require(vault.totalRevenueReceived() == 2_000e6, "received accounting");
        require(vault.totalRevenueClaimed() == claimed, "claimed accounting");
    }

    function testRevenueArrivingBeforeTransferStaysWithPriorHolder() public {
        vault.configureSale(200_000 ether, 1e6, uint48(block.timestamp + 7 days));
        quote.mint(BUYER, 100e6);
        vm.startPrank(BUYER);
        quote.approve(address(vault), 100e6);
        vault.buyShares(100 ether, 100e6, BUYER);
        vm.stopPrank();

        quote.mint(address(vault), 1_000e6);
        vm.prank(BUYER);
        vault.transfer(RECIPIENT, 100 ether);
        require(vault.claimableRevenue(BUYER) == 100_000, "historical revenue moved");
        require(vault.claimableRevenue(RECIPIENT) == 0, "recipient received historical revenue");

        quote.mint(address(vault), 1_000e6);
        require(vault.claimableRevenue(BUYER) == 100_000, "sender earned future revenue");
        require(vault.claimableRevenue(RECIPIENT) == 100_000, "recipient future revenue missing");
    }

    function testFuzzRevenueConservation(uint256 shareSeed, uint256 revenueSeed) public {
        uint256 shares = (shareSeed % 700_000 + 1) * 1 ether;
        uint256 quotePaid = shares / 1 ether;
        uint256 revenue = 1_000_000 + (revenueSeed % 1e18);
        vault.configureSale(700_000 ether, 1, uint48(block.timestamp + 7 days));
        quote.mint(BUYER, quotePaid);
        vm.startPrank(BUYER);
        quote.approve(address(vault), quotePaid);
        vault.buyShares(shares, quotePaid, BUYER);
        vm.stopPrank();

        quote.mint(address(vault), revenue);
        vault.syncRevenue();
        vm.prank(BUYER);
        vault.claimRevenue(BUYER);
        vault.claimRevenue(address(this));

        uint256 claimed = vault.totalRevenueClaimed();
        require(claimed <= revenue, "claims exceeded revenue");
        require(revenue - claimed <= 2, "excess accounting dust");
        require(quote.balanceOf(address(vault)) == revenue - claimed, "vault balance mismatch");
    }

    function testOwnerStakeAndThirtyDayLockCannotBeBypassed() public {
        vault.configureSale(200_000 ether, 1e6, uint48(block.timestamp + 7 days));
        quote.mint(BUYER, 10e6);
        vm.startPrank(BUYER);
        quote.approve(address(vault), type(uint256).max);
        vault.buyShares(1 ether, 1e6, BUYER);
        vm.stopPrank();

        (bool locked,) = address(vault).call(abi.encodeCall(vault.transfer, (RECIPIENT, 1 ether)));
        require(!locked, "owner lock bypassed");
        (bool relisted,) =
            address(vault).call(abi.encodeCall(vault.configureSale, (1 ether, 1e6, uint48(block.timestamp + 1 days))));
        require(!relisted, "owner relisted during lock");

        vm.warp(block.timestamp + 30 days);
        vault.cancelSale();
        uint256 transferable = vault.balanceOf(address(this)) - vault.minimumOwnerShares();
        vault.transfer(RECIPIENT, transferable);
        require(vault.balanceOf(address(this)) == vault.minimumOwnerShares(), "minimum owner stake");
        (bool belowMinimum,) = address(vault).call(abi.encodeCall(vault.transfer, (RECIPIENT, 1)));
        require(!belowMinimum, "minimum stake bypassed");
    }

    function testOwnerCanChooseHigherImmutableMinimumAtCreation() public {
        LaunchpadRevenueVault custom =
            new LaunchpadRevenueVault(99, address(this), address(quote), "Custom", "CUSTOM", 3_500);
        require(custom.minimumOwnerShares() == 350_000 ether, "custom minimum");
        custom.configureSale(650_000 ether, 1e6, uint48(block.timestamp + 7 days));
        (bool exceedsMinimum,) = address(custom)
            .call(abi.encodeCall(custom.configureSale, (650_000 ether + 1, 1e6, uint48(block.timestamp + 7 days))));
        require(!exceedsMinimum, "custom minimum bypassed");
    }

    function testOwnerMinimumCannotBeConfiguredBelowTwentyPercent() public {
        try new LaunchpadRevenueVault(99, address(this), address(quote), "Unsafe", "LOW", 1_999) returns (
            LaunchpadRevenueVault
        ) {
            revert("minimum below twenty percent accepted");
        } catch {}
    }

    function testFactoryReplacementCannotReplaceVaultAfterOutsideHolder() public {
        vault.configureSale(200_000 ether, 1e6, uint48(block.timestamp + 7 days));
        quote.mint(BUYER, 1e6);
        vm.startPrank(BUYER);
        quote.approve(address(vault), 1e6);
        vault.buyShares(1 ether, 1e6, BUYER);
        vm.stopPrank();

        LaunchpadRevenueVaultFactory replacement = LaunchpadRevenueVaultFactory(
            address(
                new ERC1967Proxy(
                    address(new LaunchpadRevenueVaultFactory()),
                    abi.encodeCall(LaunchpadRevenueVaultFactory.initialize, (address(this), address(this), registry))
                )
            )
        );
        registry.setRevenueVaultFactory(address(replacement));
        (bool replaced,) = address(replacement)
            .call(abi.encodeCall(replacement.createRevenueVault, (uint256(1), "REPLACE", uint16(2_000))));
        require(!replaced, "holder-protected vault replaced");
        require(registry.launchpad(1).feeRecipient == address(vault), "recipient changed");
        require(registry.revenueVaultByLaunchpad(1) == address(vault), "canonical vault changed");
    }

    function testOnlyOwnerCanCreateOneVault() public {
        vm.prank(BUYER);
        (bool unauthorized,) =
            address(factory).call(abi.encodeCall(factory.createRevenueVault, (uint256(1), "BAD", uint16(2_000))));
        require(!unauthorized, "unauthorized vault");
        (bool duplicate,) =
            address(factory).call(abi.encodeCall(factory.createRevenueVault, (uint256(1), "DUP", uint16(2_000))));
        require(!duplicate, "duplicate vault");
    }

    function _launchpad() private view returns (LaunchTypes.Launchpad memory) {
        return LaunchTypes.Launchpad({
            owner: address(this),
            feeRecipient: address(this),
            identity: LaunchTypes.Identity({
                name: "Femeora Protected Launchpad",
                slug: "femeora-protected",
                metadataURI: "ipfs://femeora",
                domain: "femeora.tech",
                xHandle: "femeoraApp"
            }),
            economics: LaunchTypes.Economics({
                quoteToken: address(quote),
                tradeFeePips: 3_000,
                creatorSharePips: 500_000,
                launchpadSharePips: 300_000,
                protocolSharePips: 200_000,
                lpCreatorSharePips: 500_000,
                lpLaunchpadSharePips: 250_000,
                lpProtocolSharePips: 250_000,
                graduationThreshold: 5_000e6,
                curveTokenSupply: 800_000_000 ether
            }),
            graduation: LaunchTypes.GraduationConfig({
                target: LaunchTypes.GraduationTarget.DAMM,
                startFeePips: 500_000,
                endFeePips: 3_000,
                durationSeconds: 30 minutes,
                feeCurve: LaunchTypes.FeeCurve.Linear,
                dlmmBinStepBps: 0,
                dlmmSeedShape: 0
            }),
            protection: LaunchTypes.ProtectionConfig({
                enabled: true,
                xRequired: true,
                devBuyCapPips: 50_000,
                earlyBuyCapPips: 10_000,
                earlyBuyDurationSeconds: 10 minutes
            }),
            active: true
        });
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FemBuybackBurner} from "../src/fees/FemBuybackBurner.sol";
import {FeeSplitter} from "../src/fees/FeeSplitter.sol";
import {ERC1967Proxy} from "../src/proxy/ERC1967Proxy.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface Vm {
    function warp(uint256 timestamp) external;
}

contract BurnableMockERC20 is MockERC20 {
    constructor(string memory name_, string memory symbol_, uint8 decimals_) MockERC20(name_, symbol_, decimals_) {}

    function burn(uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        totalSupply -= amount;
    }
}

contract BuybackPoolMock {
    address public immutable token0;
    address public immutable token1;
    uint16 public immutable binStepBps = 100;
    int24 public activeBin;

    constructor(address token0_, address token1_) {
        token0 = token0_;
        token1 = token1_;
    }

    function setActiveBin(int24 bin) external {
        activeBin = bin;
    }
}

contract BuybackRouterMock {
    function swapDlmmExactInput(
        address pool,
        bool token0ToToken1,
        uint256 amountIn,
        uint256 minimumAmountOut,
        uint16,
        address recipient,
        uint256
    ) external returns (uint256 amountOut) {
        BuybackPoolMock target = BuybackPoolMock(pool);
        address tokenIn = token0ToToken1 ? target.token0() : target.token1();
        address tokenOut = token0ToToken1 ? target.token1() : target.token0();
        MockERC20(tokenIn).transferFrom(msg.sender, address(this), amountIn);
        amountOut = amountIn;
        require(amountOut >= minimumAmountOut, "slippage");
        MockERC20(tokenOut).transfer(recipient, amountOut);
    }
}

contract BuybackPositionManagerMock {
    address public owner;
    bool public open = true;

    constructor(address owner_) {
        owner = owner_;
    }

    function ownerOf(uint256) external view returns (address) {
        return owner;
    }

    function positions(uint256) external view returns (address, int24, int24, uint8, bytes32, address, bool) {
        return (address(1), 0, 1, 0, bytes32(0), address(0), open);
    }
}

contract FemBuybackBurnerTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    FemBuybackBurner private burner;
    BurnableMockERC20 private fem;
    MockERC20 private usdg;
    BuybackPoolMock private pool;
    BuybackRouterMock private router;
    address private constant TREASURY = address(0xA11CE);
    address private constant EXECUTOR = address(0xB0B);

    function setUp() public {
        fem = new BurnableMockERC20("Femeora", "FEM", 18);
        usdg = new MockERC20("Global Dollar", "USDG", 18);
        pool = new BuybackPoolMock(address(fem), address(usdg));
        router = new BuybackRouterMock();
        FemBuybackBurner implementation = new FemBuybackBurner();
        burner = FemBuybackBurner(
            address(
                new ERC1967Proxy(
                    address(implementation),
                    abi.encodeCall(
                        FemBuybackBurner.initialize,
                        (address(this), address(this), address(fem), TREASURY, address(router), address(pool))
                    )
                )
            )
        );
        burner.setRole(burner.CHECKPOINTER_ROLE(), address(this), true);
        burner.setMaxPerExecution(address(usdg), 1_000 ether);
        burner.setMaxPerExecution(address(fem), 1_000 ether);
        fem.mint(address(router), 10_000 ether);
        vm.warp(10_000);
        burner.checkpointReferencePrice();
        vm.warp(10_000 + burner.MIN_REFERENCE_AGE());
    }

    function testNotifyReceivedSplitsTenPercentAndReservesNinetyPercent() public {
        usdg.mint(address(burner), 101 ether);
        uint256 reserved = burner.notifyReceived(address(usdg));
        require(usdg.balanceOf(TREASURY) == 10.1 ether, "treasury split");
        require(reserved == 90.9 ether, "buyback split");
        require(burner.pendingBuyback(address(usdg)) == 90.9 ether, "pending");
    }

    function testFuzzNotifyReceivedAlwaysUsesExactNinetyTenSplit(uint128 seed) public {
        uint256 received = uint256(seed) + 1;
        usdg.mint(address(burner), received);
        burner.notifyReceived(address(usdg));
        uint256 treasuryAmount = received * 1_000 / 10_000;
        require(usdg.balanceOf(TREASURY) == treasuryAmount, "fuzz treasury");
        require(burner.pendingBuyback(address(usdg)) == received - treasuryAmount, "fuzz buyback");
    }

    function testExecuteAllowedRouteBuysAndBurnsFem() public {
        usdg.mint(address(burner), 100 ether);
        burner.notifyReceived(address(usdg));
        bytes memory route = _route();
        burner.setRoute(address(usdg), route, true);
        uint256 supplyBefore = fem.totalSupply();

        burner.execute(address(usdg), 90 ether, 89 ether, route);

        require(burner.totalBurned() == 90 ether, "burn accounting");
        require(fem.totalSupply() == supplyBefore - 90 ether, "supply burned");
        require(burner.pendingBuyback(address(usdg)) == 0, "pending consumed");
    }

    function testFemFeesSkipSwapAndBurnDirectly() public {
        fem.mint(address(burner), 100 ether);
        burner.notifyReceived(address(fem));
        uint256 supplyBefore = fem.totalSupply();
        burner.execute(address(fem), 90 ether, 90 ether, "");
        require(fem.totalSupply() == supplyBefore - 90 ether, "direct burn");
    }

    function testRejectsUnapprovedRoute() public {
        usdg.mint(address(burner), 100 ether);
        burner.notifyReceived(address(usdg));
        (bool success,) = address(burner)
            .call(abi.encodeCall(FemBuybackBurner.execute, (address(usdg), 90 ether, 89 ether, _route())));
        require(!success, "unapproved route accepted");
    }

    function testRejectsStaleReference() public {
        usdg.mint(address(burner), 100 ether);
        burner.notifyReceived(address(usdg));
        bytes memory route = _route();
        burner.setRoute(address(usdg), route, true);
        vm.warp(10_000 + burner.MAX_REFERENCE_AGE() + 1);
        (bool success,) =
            address(burner).call(abi.encodeCall(FemBuybackBurner.execute, (address(usdg), 90 ether, 89 ether, route)));
        require(!success, "stale reference accepted");
    }

    function testRejectsSpotDeviationAboveLimit() public {
        usdg.mint(address(burner), 100 ether);
        burner.notifyReceived(address(usdg));
        bytes memory route = _route();
        burner.setRoute(address(usdg), route, true);
        pool.setActiveBin(50);
        (bool success,) =
            address(burner).call(abi.encodeCall(FemBuybackBurner.execute, (address(usdg), 90 ether, 1 ether, route)));
        require(!success, "deviating price accepted");
    }

    function testRejectsSecondExecutionInsideCooldown() public {
        bytes memory route = _route();
        burner.setRoute(address(usdg), route, true);
        usdg.mint(address(burner), 200 ether);
        burner.notifyReceived(address(usdg));
        burner.execute(address(usdg), 90 ether, 89 ether, route);
        (bool success,) =
            address(burner).call(abi.encodeCall(FemBuybackBurner.execute, (address(usdg), 90 ether, 89 ether, route)));
        require(!success, "cooldown bypassed");
    }

    function testTailRewardIsPaidBeforeRemainderReachesBurner() public {
        address caller = address(0xCA11E2);
        FeeSplitter implementation = new FeeSplitter();
        FeeSplitter splitter = FeeSplitter(
            address(
                new ERC1967Proxy(
                    address(implementation),
                    abi.encodeCall(FeeSplitter.initialize, (address(this), address(this), TREASURY))
                )
            )
        );
        BuybackPositionManagerMock manager = new BuybackPositionManagerMock(caller);
        splitter.setPositionManager(address(manager));
        splitter.setTailRewardBps(1_000);
        splitter.setRole(splitter.DISTRIBUTOR_ROLE(), address(this), true);
        splitter.setBuybackBurner(address(burner));
        usdg.mint(address(this), 100 ether);
        usdg.approve(address(splitter), type(uint256).max);

        splitter.distributeForTail(address(usdg), caller, 1, 100 ether);

        require(usdg.balanceOf(caller) == 10 ether, "caller paid first");
        require(usdg.balanceOf(TREASURY) == 9 ether, "ten percent of remainder");
        require(burner.pendingBuyback(address(usdg)) == 81 ether, "ninety percent buyback");
    }

    function testFeeSplitterSendsRemainderIntoBuybackFlowAfterTailReward() public {
        FeeSplitter implementation = new FeeSplitter();
        FeeSplitter splitter = FeeSplitter(
            address(
                new ERC1967Proxy(
                    address(implementation),
                    abi.encodeCall(FeeSplitter.initialize, (address(this), address(this), TREASURY))
                )
            )
        );
        splitter.setTailRewardBps(1_000);
        splitter.setRole(splitter.DISTRIBUTOR_ROLE(), address(this), true);
        splitter.setBuybackBurner(address(burner));
        usdg.mint(address(this), 100 ether);
        usdg.approve(address(splitter), type(uint256).max);

        splitter.distribute(address(usdg), address(0), 100 ether);

        // Legacy/unattributed distribution has no caller reward. The whole
        // protocol amount reaches the burner, then splits 90/10 there.
        require(usdg.balanceOf(TREASURY) == 10 ether, "burner treasury share");
        require(burner.pendingBuyback(address(usdg)) == 90 ether, "buyback reserve");
    }

    function _route() private view returns (bytes memory encoded) {
        FemBuybackBurner.RouteHop[] memory hops = new FemBuybackBurner.RouteHop[](1);
        hops[0] = FemBuybackBurner.RouteHop({
            pool: address(pool), token0ToToken1: false, maximumBinCrossings: 32, minimumRateX18: 99e16
        });
        return abi.encode(hops);
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FemBuybackBurner} from "../../src/fees/FemBuybackBurner.sol";
import {ERC1967Proxy} from "../../src/proxy/ERC1967Proxy.sol";
import {MockERC20} from "../mocks/MockERC20.sol";

contract BuybackInvariantPool {
    address public immutable token0;
    address public immutable token1;

    constructor(address token0_, address token1_) {
        token0 = token0_;
        token1 = token1_;
    }
}

contract FemBuybackBurnerHandler {
    FemBuybackBurner public immutable burner;
    MockERC20 public immutable token;
    uint256 public immutable initialPending;

    constructor() {
        token = new MockERC20("Protocol Fee", "FEE", 18);
        MockERC20 fem = new MockERC20("Femeora", "FEM", 18);
        BuybackInvariantPool pool = new BuybackInvariantPool(address(fem), address(token));
        FemBuybackBurner implementation = new FemBuybackBurner();
        burner = FemBuybackBurner(
            address(
                new ERC1967Proxy(
                    address(implementation),
                    abi.encodeCall(
                        FemBuybackBurner.initialize,
                        (address(this), address(this), address(fem), address(0xA11CE), address(1), address(pool))
                    )
                )
            )
        );
        token.mint(address(burner), 1_000 ether);
        initialPending = burner.notifyReceived(address(token));
    }

    function configure(uint16 deviationSeed, uint16 tipSeed, uint48 cooldownSeed, address treasury) external {
        uint16 deviation = uint16(uint256(deviationSeed) % 1_000 + 1);
        uint16 tip = uint16(uint256(tipSeed) % 51);
        uint48 cooldown = uint48(uint256(cooldownSeed) % (30 days - 5 minutes + 1) + 5 minutes);
        address recipient = treasury == address(0) ? address(0xBEEF) : treasury;
        burner.setConfiguration(deviation, tip, cooldown, recipient);
    }

    function setLimit(uint128 amount) external {
        burner.setMaxPerExecution(address(token), uint256(amount));
    }

    function togglePause(bool paused) external {
        burner.setPaused(paused);
    }

    function updateRole(address account, bool enabled) external {
        burner.setRole(burner.CHECKPOINTER_ROLE(), account == address(0) ? address(0xCAFE) : account, enabled);
    }
}

contract FemBuybackBurnerInvariant {
    FemBuybackBurnerHandler private handler;
    address[] private _targets;

    function setUp() public {
        handler = new FemBuybackBurnerHandler();
        _targets.push(address(handler));
    }

    function targetContracts() external view returns (address[] memory) {
        return _targets;
    }

    function invariant_AdminConfigurationCannotMoveBuybackReserve() public view {
        FemBuybackBurner burner = handler.burner();
        MockERC20 token = handler.token();
        require(burner.pendingBuyback(address(token)) == handler.initialPending(), "pending reserve changed");
        require(token.balanceOf(address(burner)) == handler.initialPending(), "reserved tokens moved");
    }
}

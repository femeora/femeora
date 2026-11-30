// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ConditionalVault} from "../src/prediction/ConditionalVault.sol";
import {DlmmPredictionPool} from "../src/prediction/DlmmPredictionPool.sol";
import {OutcomeToken} from "../src/prediction/OutcomeToken.sol";
import {PredictionPositionManager} from "../src/prediction/PredictionPositionManager.sol";
import {MockERC20} from "./mocks/MockERC20.sol";

interface PositionVm { function prank(address) external; function expectRevert(bytes4) external; }

contract PredictionPositionManagerTest {
    PositionVm private constant vm=PositionVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant ALICE=address(0xA11CE); address private constant BOB=address(0xB0B);
    MockERC20 collateral; ConditionalVault vault; OutcomeToken yes; DlmmPredictionPool pool; PredictionPositionManager manager;

    function setUp() public {
        collateral=new MockERC20("Global Dollar","USDG",6);
        vault=new ConditionalVault(address(collateral),6,address(this),address(0),uint64(block.timestamp+7 days),5_000e6,"TEST");
        yes=vault.yesToken(); pool=new DlmmPredictionPool(address(vault),1e16,50,uint64(block.timestamp+3 days),50,300,72 hours,address(this),address(this),0);
        manager=new PredictionPositionManager(); collateral.mint(ALICE,100e6);
        vm.prank(ALICE); collateral.approve(address(vault),type(uint256).max); vm.prank(ALICE); vault.split(50e6,ALICE);
        vm.prank(ALICE); collateral.approve(address(manager),type(uint256).max); vm.prank(ALICE); yes.approve(address(manager),type(uint256).max);
        collateral.mint(BOB,100e6); vm.prank(BOB); collateral.approve(address(vault),type(uint256).max); vm.prank(BOB); vault.split(50e6,BOB);
        vm.prank(BOB); collateral.approve(address(manager),type(uint256).max); vm.prank(BOB); yes.approve(address(manager),type(uint256).max);
    }

    function test_CreateTailExactRangeAndClose() public {
        uint256 source=_create(ALICE,address(0),0);
        uint256 tail=_create(BOB,ALICE,source);
        (address tailPool,uint16 lower,uint16 upper,address referrer,uint256 sourceId,bool open)=manager.positions(tail);
        require(tailPool==address(pool)&&lower==45&&upper==55&&referrer==ALICE&&sourceId==source&&open,"tail link");
        vm.prank(BOB); manager.closePosition(tail,0,0,BOB,block.timestamp+1);
        (,,,,,bool stillOpen)=manager.positions(tail); require(!stillOpen,"closed");
    }

    function test_TailRequiresLiveMatchingSource() public {
        uint256 source=_create(ALICE,address(0),0);
        vm.expectRevert(PredictionPositionManager.InvalidPosition.selector);
        vm.prank(BOB); manager.createPosition(_params(BOB,BOB,source));
    }

    function _create(address user,address referrer,uint256 source) private returns(uint256 id){PredictionPositionManager.CreateParams memory p=_params(user,referrer,source); vm.prank(user); id=manager.createPosition(p);}
    function _params(address recipient,address referrer,uint256 source) private view returns(PredictionPositionManager.CreateParams memory p){
        DlmmPredictionPool.AddBin[] memory adds=new DlmmPredictionPool.AddBin[](2); adds[0]=DlmmPredictionPool.AddBin(45,0,5e6,0); adds[1]=DlmmPredictionPool.AddBin(55,5e6,0,0);
        p=PredictionPositionManager.CreateParams(address(pool),adds,50,recipient,referrer,source,block.timestamp+1);
    }
}

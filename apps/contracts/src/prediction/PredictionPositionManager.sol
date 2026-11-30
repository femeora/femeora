// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {DlmmPredictionPool} from "./DlmmPredictionPool.sol";
import {TokenTransfer} from "../libraries/TokenTransfer.sol";
import {ReentrancyGuard} from "../security/ReentrancyGuard.sol";

/// @notice NFT-like custody layer for prediction LP ranges and exact-range Tail attribution.
/// @dev Isolated from PositionManagerV2 so existing canonical pools and storage remain unchanged.
contract PredictionPositionManager is ReentrancyGuard {
    using TokenTransfer for address;

    struct Position { address pool; uint16 lowerBin; uint16 upperBin; address referrer; uint256 sourcePositionId; bool open; }
    struct CreateParams {
        address pool;
        DlmmPredictionPool.AddBin[] additions;
        uint16 expectedActiveBin;
        address recipient;
        address referrer;
        uint256 sourcePositionId;
        uint256 deadline;
    }

    string public constant name = "Femeora Prediction Position";
    string public constant symbol = "FPP";
    uint256 public nextPositionId = 1;
    mapping(uint256 => Position) public positions;
    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(uint256 => mapping(uint16 => uint256)) public binShares;
    mapping(uint256 => uint16[]) private _bins;

    error InvalidPosition(); error InvalidRange(); error UnauthorizedPosition(); error UnsafeRecipient();
    event Transfer(address indexed from,address indexed to,uint256 indexed tokenId);
    event PredictionPositionCreated(uint256 indexed positionId,address indexed owner,address indexed pool,uint16 lowerBin,uint16 upperBin,address referrer,uint256 sourcePositionId);
    event PredictionPositionClosed(uint256 indexed positionId,uint256 outcomeAmount,uint256 collateralAmount);

    function ownerOf(uint256 id) public view returns (address owner) { owner = _owners[id]; if (owner == address(0)) revert InvalidPosition(); }
    function balanceOf(address owner) external view returns (uint256) { if (owner == address(0)) revert UnsafeRecipient(); return _balances[owner]; }
    function positionBins(uint256 id) external view returns (uint16[] memory) { ownerOf(id); return _bins[id]; }

    function createPosition(CreateParams calldata p) external nonReentrant returns (uint256 id) {
        if (p.pool == address(0) || p.recipient == address(0) || p.additions.length == 0) revert InvalidRange();
        if (p.sourcePositionId != 0) {
            Position storage source = positions[p.sourcePositionId];
            if (!source.open || source.pool != p.pool || ownerOf(p.sourcePositionId) != p.referrer) revert InvalidPosition();
        }
        DlmmPredictionPool pool = DlmmPredictionPool(p.pool);
        uint256 totalOutcome; uint256 totalCollateral;
        uint16 lower = p.additions[0].binId; uint16 upper = p.additions[p.additions.length - 1].binId;
        for (uint256 i; i < p.additions.length; ++i) { totalOutcome += p.additions[i].outcomeAmount; totalCollateral += p.additions[i].collateralAmount; }
        address outcome = pool.outcomeToken(); address collateral = pool.collateralToken();
        if (totalOutcome != 0) { outcome.pullExact(msg.sender,totalOutcome); outcome.forceApprove(p.pool,totalOutcome); }
        if (totalCollateral != 0) { collateral.pullExact(msg.sender,totalCollateral); collateral.forceApprove(p.pool,totalCollateral); }
        uint256[] memory beforeShares = new uint256[](p.additions.length);
        for (uint256 i; i < p.additions.length; ++i) beforeShares[i] = pool.sharesOf(p.additions[i].binId,address(this));
        pool.addLiquidityBatch(keccak256(abi.encode(address(this),nextPositionId)),p.additions,p.expectedActiveBin,address(this),p.deadline);
        outcome.forceApprove(p.pool,0); collateral.forceApprove(p.pool,0);
        id = nextPositionId++;
        positions[id] = Position(p.pool,lower,upper,p.referrer,p.sourcePositionId,true);
        for (uint256 i; i < p.additions.length; ++i) { uint16 bin = p.additions[i].binId; uint256 minted = pool.sharesOf(bin,address(this))-beforeShares[i]; if (minted==0) revert InvalidRange(); _bins[id].push(bin); binShares[id][bin]=minted; }
        _owners[id]=p.recipient; _balances[p.recipient]++; emit Transfer(address(0),p.recipient,id);
        emit PredictionPositionCreated(id,p.recipient,p.pool,lower,upper,p.referrer,p.sourcePositionId);
    }

    function closePosition(uint256 id,uint256 minimumOutcome,uint256 minimumCollateral,address recipient,uint256 deadline) external nonReentrant returns(uint256 outcome,uint256 collateral) {
        if (ownerOf(id)!=msg.sender) revert UnauthorizedPosition(); if(recipient==address(0)) revert UnsafeRecipient();
        Position storage position=positions[id]; if(!position.open) revert InvalidPosition();
        DlmmPredictionPool.RemoveBin[] memory removals=new DlmmPredictionPool.RemoveBin[](_bins[id].length);
        for(uint256 i;i<_bins[id].length;++i){uint16 bin=_bins[id][i]; removals[i]=DlmmPredictionPool.RemoveBin(bin,binShares[id][bin],0,0); binShares[id][bin]=0;}
        (outcome,collateral)=DlmmPredictionPool(position.pool).removeLiquidityBatch(keccak256(abi.encode(address(this),id,"close")),removals,minimumOutcome,minimumCollateral,recipient,deadline);
        position.open=false; emit PredictionPositionClosed(id,outcome,collateral);
    }

    function closeAndRedeemPosition(uint256 id,uint256 minimumOutcome,uint256 minimumCollateral,address recipient,uint256 deadline) external nonReentrant returns(uint256 outcome,uint256 collateral,uint256 redeemed) {
        if (ownerOf(id)!=msg.sender) revert UnauthorizedPosition(); if(recipient==address(0)) revert UnsafeRecipient();
        Position storage position=positions[id]; if(!position.open) revert InvalidPosition();
        DlmmPredictionPool.RemoveBin[] memory removals=_removals(id);
        (outcome,collateral,redeemed)=DlmmPredictionPool(position.pool).removeAndRedeemBatch(keccak256(abi.encode(address(this),id,"redeem")),removals,minimumOutcome,minimumCollateral,recipient,deadline);
        position.open=false; emit PredictionPositionClosed(id,outcome,collateral);
    }

    function _removals(uint256 id) private returns(DlmmPredictionPool.RemoveBin[] memory removals) {
        removals=new DlmmPredictionPool.RemoveBin[](_bins[id].length);
        for(uint256 i;i<_bins[id].length;++i){uint16 bin=_bins[id][i]; removals[i]=DlmmPredictionPool.RemoveBin(bin,binShares[id][bin],0,0); binShares[id][bin]=0;}
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PredictionPositionManager} from "../src/prediction/PredictionPositionManager.sol";

interface PredictionPositionDeployVm { function envString(string calldata) external view returns(string memory); function envBool(string calldata) external view returns(bool); function envUint(string calldata) external view returns(uint256); function envAddress(string calldata) external view returns(address); function addr(uint256) external view returns(address); function startBroadcast(uint256) external; function stopBroadcast() external; function projectRoot() external view returns(string memory); function serializeString(string calldata,string calldata,string calldata) external returns(string memory); function serializeUint(string calldata,string calldata,uint256) external returns(string memory); function serializeAddress(string calldata,string calldata,address) external returns(string memory); function writeJson(string calldata,string calldata) external; }

contract PreparePredictionPositionManagerDeployment {
    PredictionPositionDeployVm private constant vm=PredictionPositionDeployVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    function run() external returns (PredictionPositionManager manager) {
        require(block.chainid == 4663 && keccak256(bytes(vm.envString("APP_NETWORK"))) == keccak256("mainnet"), "mainnet only");
        require(vm.envBool("PREDICTION_POSITION_MANAGER_AUDIT_APPROVED"), "position manager audit required");
        require(vm.envBool("WRITE_PREDICTION_POSITION_MANAGER_MANIFEST"), "manifest write required");
        uint256 key=vm.envUint("DEPLOYER_PRIVATE_KEY"); address deployer=vm.envAddress("DEPLOYER_ADDRESS");
        require(key!=0&&vm.addr(key)==deployer,"deployer mismatch");
        vm.startBroadcast(key); manager=new PredictionPositionManager(); vm.stopBroadcast();
        string memory root=vm.projectRoot(); string memory object="predictionPositionManager";
        vm.serializeString(object,"network","mainnet"); vm.serializeUint(object,"chainId",block.chainid); vm.serializeUint(object,"deploymentBlock",block.number);
        string memory json=vm.serializeAddress(object,"predictionPositionManager",address(manager));
        vm.writeJson(json,string.concat(root,"/deployments/mainnet-prediction-position-manager.json"));
    }
}

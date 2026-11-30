// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {PredictionPositionManager} from "../src/prediction/PredictionPositionManager.sol";

interface PredictionPositionVerifyVm { function projectRoot() external view returns(string memory); function readFile(string calldata) external view returns(string memory); function parseJsonAddress(string calldata,string calldata) external pure returns(address); }

contract VerifyPredictionPositionManager {
    PredictionPositionVerifyVm private constant vm=PredictionPositionVerifyVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    function run() external view {
        string memory json=vm.readFile(string.concat(vm.projectRoot(),"/deployments/mainnet-prediction-position-manager.json"));
        address manager=vm.parseJsonAddress(json,".predictionPositionManager");
        require(manager.code.length!=0,"manager code missing");
        require(keccak256(bytes(PredictionPositionManager(manager).name()))==keccak256("Femeora Prediction Position"),"name mismatch");
        require(PredictionPositionManager(manager).nextPositionId()==1,"unexpected initial state");
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {FeeSplitter} from "../src/fees/FeeSplitter.sol";
import {FemBuybackBurner} from "../src/fees/FemBuybackBurner.sol";
import {LaunchFactory} from "../src/launch/LaunchFactory.sol";

interface FemBuybackVerifyVm {
    function projectRoot() external view returns (string memory);
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function parseJsonUint(string calldata json, string calldata key) external pure returns (uint256);
    function load(address target, bytes32 slot) external view returns (bytes32);
}

contract VerifyFemBuyback {
    FemBuybackVerifyVm private constant vm =
        FemBuybackVerifyVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    bytes32 private constant IMPLEMENTATION_SLOT = bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1);

    function run() external view {
        require(block.chainid == 4_663, "mainnet only");
        string memory root = vm.projectRoot();
        string memory governance = vm.readFile(string.concat(root, "/deployments/mainnet-governance.json"));
        string memory manifest = vm.readFile(string.concat(root, "/deployments/mainnet-fem-buyback.json"));
        address timelock = vm.parseJsonAddress(governance, ".protocolTimelock");
        address splitterAddress = vm.parseJsonAddress(manifest, ".feeSplitter");
        address launchFactoryAddress = vm.parseJsonAddress(manifest, ".launchFactory");
        address burnerAddress = vm.parseJsonAddress(manifest, ".burner");
        address splitterImplementation = vm.parseJsonAddress(manifest, ".feeSplitterImplementation");
        address launchImplementation = vm.parseJsonAddress(manifest, ".launchFactoryImplementation");
        address burnerImplementation = vm.parseJsonAddress(manifest, ".burnerImplementation");
        address fem = vm.parseJsonAddress(manifest, ".fem");
        address usdg = vm.parseJsonAddress(manifest, ".usdg");
        address checkpointer = vm.parseJsonAddress(manifest, ".checkpointer");
        require(
            splitterAddress.code.length != 0 && launchFactoryAddress.code.length != 0 && burnerAddress.code.length != 0,
            "deployment code missing"
        );
        require(_implementation(splitterAddress) == splitterImplementation, "splitter implementation mismatch");
        require(_implementation(launchFactoryAddress) == launchImplementation, "launch implementation mismatch");
        require(_implementation(burnerAddress) == burnerImplementation, "burner implementation mismatch");

        FeeSplitter splitter = FeeSplitter(splitterAddress);
        LaunchFactory launchFactory = LaunchFactory(launchFactoryAddress);
        FemBuybackBurner burner = FemBuybackBurner(burnerAddress);
        require(splitter.buybackBurner() == burnerAddress, "splitter burner inactive");
        require(launchFactory.protocolFeeRecipient() == burnerAddress, "future launch routing inactive");
        require(burner.fem() == fem && burner.treasury() != address(0), "burner identity mismatch");
        require(burner.maxDeviationBps() == 300 && burner.cooldown() == 30 minutes, "guard mismatch");
        require(burner.tipBps() == 0 && !burner.paused(), "unexpected execution state");
        require(
            burner.maxPerExecution(usdg) == vm.parseJsonUint(manifest, ".maxUsdgPerExecution")
                && burner.maxPerExecution(fem) == vm.parseJsonUint(manifest, ".maxFemPerExecution"),
            "execution limit mismatch"
        );
        require(burner.defaultRoute(usdg).length != 0, "USDG route missing");
        require(burner.hasRole(burner.DEFAULT_ADMIN_ROLE(), timelock), "burner admin mismatch");
        require(burner.hasRole(burner.UPGRADER_ROLE(), timelock), "burner upgrader mismatch");
        require(burner.hasRole(burner.CHECKPOINTER_ROLE(), checkpointer), "checkpointer missing");
    }

    function _implementation(address proxy) private view returns (address) {
        return address(uint160(uint256(vm.load(proxy, IMPLEMENTATION_SLOT))));
    }
}

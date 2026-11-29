// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ERC1967Proxy} from "../src/proxy/ERC1967Proxy.sol";
import {FeeSplitter} from "../src/fees/FeeSplitter.sol";
import {FemBuybackBurner} from "../src/fees/FemBuybackBurner.sol";
import {LaunchFactory} from "../src/launch/LaunchFactory.sol";

interface FemBuybackDeployVm {
    function envAddress(string calldata name) external view returns (address);
    function envString(string calldata name) external view returns (string memory);
    function envUint(string calldata name) external view returns (uint256);
    function envBool(string calldata name) external view returns (bool);
    function addr(uint256 privateKey) external view returns (address);
    function startBroadcast(uint256 privateKey) external;
    function stopBroadcast() external;
    function projectRoot() external view returns (string memory);
    function readFile(string calldata path) external view returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key) external pure returns (address);
    function serializeAddress(string calldata objectKey, string calldata valueKey, address value)
        external
        returns (string memory);
    function serializeBytes(string calldata objectKey, string calldata valueKey, bytes calldata value)
        external
        returns (string memory);
    function serializeString(string calldata objectKey, string calldata valueKey, string calldata value)
        external
        returns (string memory);
    function serializeUint(string calldata objectKey, string calldata valueKey, uint256 value)
        external
        returns (string memory);
    function writeJson(string calldata json, string calldata path) external;
}

interface BuybackPoolView {
    function token0() external view returns (address);
    function token1() external view returns (address);
}

/// @notice Deploys the P3 implementation contracts and burner proxy. Existing
/// proxies and recipients are mutated only by the later Safe/timelock schedule.
contract PrepareFemBuybackDeployment {
    FemBuybackDeployVm private constant vm =
        FemBuybackDeployVm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address private constant FEM = 0x6f6A3a9b30f783eF9F9F8651e49B797b8C2aA117;
    address private constant CANONICAL_FEM_USDG = 0x6F24D163271fcE50Ca483BE5b6dd71E1c65cCE5e;

    function run()
        external
        returns (FeeSplitter splitterImplementation, LaunchFactory launchImplementation, FemBuybackBurner burner)
    {
        require(
            keccak256(bytes(vm.envString("APP_NETWORK"))) == keccak256("mainnet") && block.chainid == 4_663,
            "mainnet only"
        );
        require(vm.envBool("P3_DEPLOYMENT_APPROVED"), "P3 deployment locked");
        require(vm.envBool("P3_EXTERNAL_REVIEW_APPROVED"), "external review required");
        require(vm.envBool("WRITE_FEM_BUYBACK_MANIFEST"), "manifest write required");

        uint256 privateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.envAddress("DEPLOYER_ADDRESS");
        require(privateKey != 0 && vm.addr(privateKey) == deployer, "deployer mismatch");
        address usdg = vm.envAddress("QUOTE_TOKEN_ADDRESS");
        address checkpointer = vm.envAddress("BUYBACK_CHECKPOINTER_ADDRESS");
        uint256 maxUsdg = vm.envUint("BUYBACK_MAX_USDG_PER_EXECUTION");
        uint256 maxFem = vm.envUint("BUYBACK_MAX_FEM_PER_EXECUTION");
        require(checkpointer != address(0) && maxUsdg != 0 && maxFem != 0, "missing buyback config");

        string memory root = vm.projectRoot();
        string memory core = vm.readFile(string.concat(root, "/deployments/mainnet.json"));
        string memory launch = vm.readFile(string.concat(root, "/deployments/mainnet-launch.json"));
        string memory governance = vm.readFile(string.concat(root, "/deployments/mainnet-governance.json"));
        address splitter = vm.parseJsonAddress(core, ".feeSplitter");
        address router = vm.parseJsonAddress(core, ".swapRouter");
        address treasury = vm.parseJsonAddress(core, ".treasury");
        address launchFactory = vm.parseJsonAddress(launch, ".launchFactory");
        address timelock = vm.parseJsonAddress(governance, ".protocolTimelock");
        require(
            splitter.code.length != 0 && router.code.length != 0 && launchFactory.code.length != 0
                && timelock.code.length != 0 && FEM.code.length != 0 && CANONICAL_FEM_USDG.code.length != 0,
            "deployment code missing"
        );
        BuybackPoolView pool = BuybackPoolView(CANONICAL_FEM_USDG);
        require(
            (pool.token0() == FEM && pool.token1() == usdg) || (pool.token0() == usdg && pool.token1() == FEM),
            "canonical pair mismatch"
        );

        vm.startBroadcast(privateKey);
        splitterImplementation = new FeeSplitter();
        launchImplementation = new LaunchFactory();
        FemBuybackBurner burnerImplementation = new FemBuybackBurner();
        burner = FemBuybackBurner(
            address(
                new ERC1967Proxy(
                    address(burnerImplementation),
                    abi.encodeCall(
                        FemBuybackBurner.initialize, (timelock, timelock, FEM, treasury, router, CANONICAL_FEM_USDG)
                    )
                )
            )
        );
        vm.stopBroadcast();

        bool usdgToFem = pool.token0() == usdg;
        FemBuybackBurner.RouteHop[] memory hops = new FemBuybackBurner.RouteHop[](1);
        hops[0] = FemBuybackBurner.RouteHop({
            pool: CANONICAL_FEM_USDG, token0ToToken1: usdgToFem, maximumBinCrossings: 32, minimumRateX18: 1
        });
        bytes memory route = abi.encode(hops);

        string memory key = "femBuyback";
        vm.serializeString(key, "network", "mainnet");
        vm.serializeAddress(key, "fem", FEM);
        vm.serializeAddress(key, "usdg", usdg);
        vm.serializeAddress(key, "canonicalFemUsdgPool", CANONICAL_FEM_USDG);
        vm.serializeAddress(key, "checkpointer", checkpointer);
        vm.serializeAddress(key, "feeSplitter", splitter);
        vm.serializeAddress(key, "feeSplitterImplementation", address(splitterImplementation));
        vm.serializeAddress(key, "launchFactory", launchFactory);
        vm.serializeAddress(key, "launchFactoryImplementation", address(launchImplementation));
        vm.serializeAddress(key, "burner", address(burner));
        vm.serializeAddress(key, "burnerImplementation", address(burnerImplementation));
        vm.serializeUint(key, "maxUsdgPerExecution", maxUsdg);
        vm.serializeUint(key, "maxFemPerExecution", maxFem);
        vm.serializeBytes(
            key,
            "feeSplitterUpgradeCalldata",
            abi.encodeWithSignature("upgradeToAndCall(address,bytes)", address(splitterImplementation), bytes(""))
        );
        vm.serializeBytes(
            key,
            "launchFactoryUpgradeCalldata",
            abi.encodeWithSignature("upgradeToAndCall(address,bytes)", address(launchImplementation), bytes(""))
        );
        vm.serializeBytes(
            key, "activateBurnerCalldata", abi.encodeCall(FeeSplitter.setBuybackBurner, (address(burner)))
        );
        vm.serializeBytes(
            key,
            "activateNewLaunchFeesCalldata",
            abi.encodeCall(LaunchFactory.setProtocolFeeRecipient, (address(burner)))
        );
        vm.serializeBytes(
            key,
            "grantCheckpointerCalldata",
            abi.encodeCall(burner.setRole, (burner.CHECKPOINTER_ROLE(), checkpointer, true))
        );
        vm.serializeBytes(key, "setUsdgLimitCalldata", abi.encodeCall(burner.setMaxPerExecution, (usdg, maxUsdg)));
        vm.serializeBytes(key, "setFemLimitCalldata", abi.encodeCall(burner.setMaxPerExecution, (FEM, maxFem)));
        string memory json =
            vm.serializeBytes(key, "setUsdgRouteCalldata", abi.encodeCall(burner.setRoute, (usdg, route, true)));
        vm.writeJson(json, string.concat(root, "/deployments/mainnet-fem-buyback.json"));
    }
}

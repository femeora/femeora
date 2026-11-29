// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {ProtocolAccess} from "../access/ProtocolAccess.sol";
import {UUPSUpgradeable} from "../proxy/UUPSUpgradeable.sol";
import {LaunchpadRegistry} from "./LaunchpadRegistry.sol";
import {LaunchpadRevenueVault} from "./LaunchpadRevenueVault.sol";
import {LaunchTypes} from "./LaunchTypes.sol";

contract LaunchpadRevenueVaultFactory is ProtocolAccess, UUPSUpgradeable {
    error InvalidConfiguration();
    error UnauthorizedOwner();
    error VaultExists();

    LaunchpadRegistry public launchpadRegistry;
    mapping(uint256 launchpadId => address vault) public vaultByLaunchpad;
    mapping(address vault => bool valid) public isVault;

    event RevenueVaultCreated(
        uint256 indexed launchpadId,
        address indexed vault,
        address indexed owner,
        address quoteToken,
        uint256 minimumOwnerShares
    );

    constructor() {
        _disableInitializers();
    }

    function initialize(address admin, address upgrader, LaunchpadRegistry launchpadRegistry_) external initializer {
        if (address(launchpadRegistry_) == address(0)) revert InvalidConfiguration();
        __ProtocolAccess_init(admin, upgrader);
        launchpadRegistry = launchpadRegistry_;
    }

    function createRevenueVault(uint256 launchpadId, string calldata shareSymbol, uint16 minimumOwnerBps)
        external
        returns (address vault)
    {
        LaunchTypes.Launchpad memory launchpad = launchpadRegistry.launchpad(launchpadId);
        if (launchpad.owner != msg.sender) revert UnauthorizedOwner();
        if (vaultByLaunchpad[launchpadId] != address(0)) revert VaultExists();
        bytes memory symbol = bytes(shareSymbol);
        if (symbol.length < 2 || symbol.length > 12) revert InvalidConfiguration();
        vault = address(
            new LaunchpadRevenueVault{salt: bytes32(launchpadId)}(
                launchpadId,
                launchpad.owner,
                launchpad.economics.quoteToken,
                launchpad.identity.name,
                shareSymbol,
                minimumOwnerBps
            )
        );
        vaultByLaunchpad[launchpadId] = vault;
        isVault[vault] = true;
        launchpadRegistry.activateRevenueVault(launchpadId, launchpad.owner, vault);
        emit RevenueVaultCreated(
            launchpadId,
            vault,
            launchpad.owner,
            launchpad.economics.quoteToken,
            LaunchpadRevenueVault(vault).minimumOwnerShares()
        );
    }

    function predictRevenueVault(uint256 launchpadId, string calldata shareSymbol, uint16 minimumOwnerBps)
        external
        view
        returns (address predicted)
    {
        LaunchTypes.Launchpad memory launchpad = launchpadRegistry.launchpad(launchpadId);
        bytes memory creation = abi.encodePacked(
            type(LaunchpadRevenueVault).creationCode,
            abi.encode(
                launchpadId,
                launchpad.owner,
                launchpad.economics.quoteToken,
                launchpad.identity.name,
                shareSymbol,
                minimumOwnerBps
            )
        );
        bytes32 hash =
            keccak256(abi.encodePacked(bytes1(0xff), address(this), bytes32(launchpadId), keccak256(creation)));
        predicted = address(uint160(uint256(hash)));
    }

    function _authorizeUpgrade(address) internal override onlyRole(UPGRADER_ROLE) {}
}

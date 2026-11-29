// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface ILaunchpadRevenueVaultFactory {
    function isVault(address vault) external view returns (bool);
}

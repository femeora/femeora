// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

interface ILaunchpadRevenueVault {
    function launchpadId() external view returns (uint256);
    function launchpadOwner() external view returns (address);
    function outsideHolders() external view returns (bool);
}

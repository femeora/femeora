// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Plain outcome token controlled exclusively by its ConditionalVault.
contract OutcomeToken {
    error Unauthorized();
    error InvalidRecipient();
    error InsufficientBalance();
    error InsufficientAllowance();

    string public name;
    string public symbol;
    uint8 public immutable decimals;
    address public immutable vault;
    uint256 public totalSupply;

    mapping(address account => uint256 balance) public balanceOf;
    mapping(address owner => mapping(address spender => uint256 amount)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    modifier onlyVault() {
        if (msg.sender != vault) revert Unauthorized();
        _;
    }

    constructor(string memory name_, string memory symbol_, uint8 decimals_, address vault_) {
        if (vault_ == address(0)) revert InvalidRecipient();
        name = name_;
        symbol = symbol_;
        decimals = decimals_;
        vault = vault_;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address recipient, uint256 amount) external returns (bool) {
        _transfer(msg.sender, recipient, amount);
        return true;
    }

    function transferFrom(address sender, address recipient, uint256 amount) external returns (bool) {
        uint256 approved = allowance[sender][msg.sender];
        if (approved != type(uint256).max) {
            if (approved < amount) revert InsufficientAllowance();
            allowance[sender][msg.sender] = approved - amount;
            emit Approval(sender, msg.sender, approved - amount);
        }
        _transfer(sender, recipient, amount);
        return true;
    }

    function mint(address recipient, uint256 amount) external onlyVault {
        if (recipient == address(0)) revert InvalidRecipient();
        totalSupply += amount;
        balanceOf[recipient] += amount;
        emit Transfer(address(0), recipient, amount);
    }

    function burn(address owner, uint256 amount) external onlyVault {
        uint256 balance = balanceOf[owner];
        if (balance < amount) revert InsufficientBalance();
        unchecked {
            balanceOf[owner] = balance - amount;
            totalSupply -= amount;
        }
        emit Transfer(owner, address(0), amount);
    }

    function _transfer(address sender, address recipient, uint256 amount) private {
        if (recipient == address(0)) revert InvalidRecipient();
        uint256 balance = balanceOf[sender];
        if (balance < amount) revert InsufficientBalance();
        unchecked {
            balanceOf[sender] = balance - amount;
            balanceOf[recipient] += amount;
        }
        emit Transfer(sender, recipient, amount);
    }
}

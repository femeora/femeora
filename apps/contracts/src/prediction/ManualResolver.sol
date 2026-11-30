// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

interface IResolvableConditionalVault {
    function resolver() external view returns (address);
    function state() external view returns (uint8);
    function resolve(uint256 payoutYesX18, uint256 payoutNoX18) external;
}

/// @notice Governance-committee resolver with a public challenge window.
/// @dev Disputes are public evidence signals. The committee can revise a proposal once.
contract ManualResolver {
    uint256 public constant PAYOUT_SCALE = 1e18;

    struct Proposal {
        uint128 payoutYesX18;
        uint128 payoutNoX18;
        uint64 challengeEndsAt;
        uint32 disputeCount;
        bool revised;
        bool finalized;
        bytes32 evidenceHash;
    }

    error Unauthorized();
    error InvalidConfiguration();
    error InvalidMarket();
    error InvalidProposal();
    error ChallengeActive();
    error ChallengeClosed();
    error RevisionAlreadyUsed();
    error MarketStillTrading();

    address public committee;
    uint64 public immutable challengeWindow;
    mapping(address marketVault => bool registered) public isMarket;
    mapping(address marketVault => uint64 closeTime) public earliestResolutionTime;
    mapping(address account => bool enabled) public isRegistrar;
    mapping(address marketVault => Proposal proposal) public proposals;
    mapping(address marketVault => mapping(uint32 disputeIndex => bytes32 noteHash)) public disputeNotes;

    event MarketRegistered(address indexed marketVault);
    event RegistrarUpdated(address indexed registrar, bool enabled);
    event CommitteeUpdated(address indexed previousCommittee, address indexed committee);
    event OutcomeProposed(
        address indexed marketVault,
        uint256 payoutYesX18,
        uint256 payoutNoX18,
        bytes32 indexed evidenceHash,
        uint64 challengeEndsAt
    );
    event OutcomeDisputed(
        address indexed marketVault, address indexed disputer, uint32 indexed disputeIndex, bytes32 noteHash
    );
    event OutcomeRevised(
        address indexed marketVault,
        uint256 payoutYesX18,
        uint256 payoutNoX18,
        bytes32 indexed evidenceHash,
        uint64 challengeEndsAt
    );
    event OutcomeFinalized(address indexed marketVault, uint256 payoutYesX18, uint256 payoutNoX18);

    modifier onlyCommittee() {
        if (msg.sender != committee) revert Unauthorized();
        _;
    }

    constructor(address committee_, uint64 challengeWindow_) {
        if (committee_ == address(0) || challengeWindow_ == 0) revert InvalidConfiguration();
        committee = committee_;
        challengeWindow = challengeWindow_;
    }

    function registerMarket(address marketVault, uint64 tradingCloseTime) external onlyCommittee {
        _registerMarket(marketVault, tradingCloseTime);
    }

    function registerMarketFromFactory(address marketVault, uint64 tradingCloseTime) external {
        if (!isRegistrar[msg.sender]) revert Unauthorized();
        _registerMarket(marketVault, tradingCloseTime);
    }

    function setRegistrar(address registrar, bool enabled) external onlyCommittee {
        if (registrar == address(0)) revert InvalidConfiguration();
        isRegistrar[registrar] = enabled;
        emit RegistrarUpdated(registrar, enabled);
    }

    function setCommittee(address committee_) external onlyCommittee {
        if (committee_ == address(0)) revert InvalidConfiguration();
        address previous = committee;
        committee = committee_;
        emit CommitteeUpdated(previous, committee_);
    }

    function _registerMarket(address marketVault, uint64 tradingCloseTime) private {
        if (
            marketVault == address(0) || marketVault.code.length == 0 || isMarket[marketVault]
                || IResolvableConditionalVault(marketVault).resolver() != address(this)
                || tradingCloseTime <= block.timestamp
        ) revert InvalidMarket();
        isMarket[marketVault] = true;
        earliestResolutionTime[marketVault] = tradingCloseTime;
        emit MarketRegistered(marketVault);
    }

    function propose(address marketVault, uint256 payoutYesX18, uint256 payoutNoX18, bytes32 evidenceHash)
        external
        onlyCommittee
    {
        if (!isMarket[marketVault]) revert InvalidMarket();
        if (block.timestamp < earliestResolutionTime[marketVault]) revert MarketStillTrading();
        Proposal storage proposal = proposals[marketVault];
        if (proposal.challengeEndsAt != 0 || proposal.finalized) revert InvalidProposal();
        _validatePayout(payoutYesX18, payoutNoX18, evidenceHash);
        uint64 challengeEndsAt = _challengeEnd();
        proposal.payoutYesX18 = uint128(payoutYesX18);
        proposal.payoutNoX18 = uint128(payoutNoX18);
        proposal.challengeEndsAt = challengeEndsAt;
        proposal.evidenceHash = evidenceHash;
        emit OutcomeProposed(marketVault, payoutYesX18, payoutNoX18, evidenceHash, challengeEndsAt);
    }

    function dispute(address marketVault, bytes32 noteHash) external {
        Proposal storage proposal = proposals[marketVault];
        if (!isMarket[marketVault] || proposal.challengeEndsAt == 0 || proposal.finalized) revert InvalidProposal();
        if (block.timestamp >= proposal.challengeEndsAt) revert ChallengeClosed();
        if (noteHash == bytes32(0)) revert InvalidProposal();
        uint32 disputeIndex = ++proposal.disputeCount;
        disputeNotes[marketVault][disputeIndex] = noteHash;
        emit OutcomeDisputed(marketVault, msg.sender, disputeIndex, noteHash);
    }

    function revise(address marketVault, uint256 payoutYesX18, uint256 payoutNoX18, bytes32 evidenceHash)
        external
        onlyCommittee
    {
        Proposal storage proposal = proposals[marketVault];
        if (!isMarket[marketVault] || proposal.challengeEndsAt == 0 || proposal.finalized) revert InvalidProposal();
        if (block.timestamp >= proposal.challengeEndsAt) revert ChallengeClosed();
        if (proposal.revised) revert RevisionAlreadyUsed();
        _validatePayout(payoutYesX18, payoutNoX18, evidenceHash);
        uint64 challengeEndsAt = _challengeEnd();
        proposal.payoutYesX18 = uint128(payoutYesX18);
        proposal.payoutNoX18 = uint128(payoutNoX18);
        proposal.challengeEndsAt = challengeEndsAt;
        proposal.evidenceHash = evidenceHash;
        proposal.revised = true;
        emit OutcomeRevised(marketVault, payoutYesX18, payoutNoX18, evidenceHash, challengeEndsAt);
    }

    function finalize(address marketVault) external {
        Proposal storage proposal = proposals[marketVault];
        if (!isMarket[marketVault] || proposal.challengeEndsAt == 0 || proposal.finalized) revert InvalidProposal();
        if (block.timestamp < proposal.challengeEndsAt) revert ChallengeActive();
        proposal.finalized = true;
        IResolvableConditionalVault(marketVault).resolve(proposal.payoutYesX18, proposal.payoutNoX18);
        emit OutcomeFinalized(marketVault, proposal.payoutYesX18, proposal.payoutNoX18);
    }

    function _validatePayout(uint256 payoutYesX18, uint256 payoutNoX18, bytes32 evidenceHash) private pure {
        if (payoutYesX18 + payoutNoX18 != PAYOUT_SCALE || evidenceHash == bytes32(0)) revert InvalidProposal();
    }

    function _challengeEnd() private view returns (uint64 challengeEndsAt) {
        uint256 end = block.timestamp + challengeWindow;
        if (end > type(uint64).max) revert InvalidConfiguration();
        return uint64(end);
    }
}

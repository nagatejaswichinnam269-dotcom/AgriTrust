// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title AgriTrustLedger
 * @notice Auditable on-chain ledger for AgriTrust farmer crop loans,
 *         parametric weather-triggered insurance policies, verified
 *         rainfall readings, repayments, and strict duplicate-payout prevention.
 * @dev Hackathon prototype using demo ledger amounts (stored in whole INR units).
 */
contract AgriTrustLedger {
    address public owner;
    uint256 public insurancePoolBalance;
    uint256 public totalDisbursed;
    uint256 public totalPayoutsExecuted;
    uint256 public totalRepaid;

    enum LoanStatus {
        Pending,
        Approved,
        Hold,
        Rejected,
        Closed
    }

    struct LoanRecord {
        string loanCode;
        bytes32 applicantHash;
        uint256 principalAmount;
        uint256 outstandingBalance;
        uint16 riskScoreBps; // 0 - 10000 basis points (e.g. 6450 = 64.5%)
        string riskTier;     // Low / Medium / High
        bool insured;
        LoanStatus status;
        uint256 updatedAt;
        bool exists;
    }

    struct PolicyRecord {
        string policyCode;
        string loanCode;
        string region;
        string season;
        uint256 coverageAmount;
        uint256 rainfallThresholdMm;
        bool active;
        bool payoutExecuted;
        uint256 payoutAmount;
        uint256 observedRainfallMm;
        uint256 executedAt;
        bool exists;
    }

    struct AuditEvent {
        string entityCode;
        string eventType;
        uint256 amount;
        string note;
        uint256 timestamp;
        address actor;
    }

    mapping(string => LoanRecord) public loans;
    mapping(string => PolicyRecord) public policies;
    mapping(bytes32 => bool) public payoutKeyUsed; // region|season|policyCode lock
    string[] public loanCodes;
    string[] public policyCodes;
    AuditEvent[] public auditTrail;

    event LoanRecorded(string indexed loanCode, uint256 principalAmount, string riskTier, bool insured, uint256 timestamp);
    event LoanStatusChanged(string indexed loanCode, LoanStatus status, string reason, uint256 timestamp);
    event PolicyRegistered(string indexed policyCode, string indexed loanCode, uint256 coverageAmount, uint256 rainfallThresholdMm);
    event WeatherPayoutExecuted(
        string indexed policyCode,
        string indexed loanCode,
        uint256 observedRainfallMm,
        uint256 thresholdMm,
        uint256 payoutAmount,
        uint256 remainingBalance
    );
    event RepaymentRecorded(string indexed loanCode, uint256 amount, uint256 remainingBalance, bool closed);
    event InsurancePoolFunded(uint256 addedAmount, uint256 newBalance);

    modifier onlyOwner() {
        require(msg.sender == owner, "Only platform operator allowed");
        _;
    }

    constructor(uint256 initialPoolBalance) {
        owner = msg.sender;
        insurancePoolBalance = initialPoolBalance;
        auditTrail.push(
            AuditEvent("FUND", "POOL_INITIALIZED", initialPoolBalance, "Demo insurance pool funded", block.timestamp, msg.sender)
        );
    }

    function fundInsurancePool(uint256 amount) external onlyOwner {
        require(amount > 0, "Amount must be positive");
        insurancePoolBalance += amount;
        auditTrail.push(AuditEvent("FUND", "POOL_TOPPED_UP", amount, "Demo corpus deposit", block.timestamp, msg.sender));
        emit InsurancePoolFunded(amount, insurancePoolBalance);
    }

    function recordLoan(
        string calldata loanCode,
        bytes32 applicantHash,
        uint256 principalAmount,
        uint16 riskScoreBps,
        string calldata riskTier,
        bool insured
    ) external onlyOwner {
        require(!loans[loanCode].exists, "Loan already exists");
        require(principalAmount > 0, "Principal must be positive");

        loans[loanCode] = LoanRecord({
            loanCode: loanCode,
            applicantHash: applicantHash,
            principalAmount: principalAmount,
            outstandingBalance: 0,
            riskScoreBps: riskScoreBps,
            riskTier: riskTier,
            insured: insured,
            status: LoanStatus.Pending,
            updatedAt: block.timestamp,
            exists: true
        });
        loanCodes.push(loanCode);

        auditTrail.push(AuditEvent(loanCode, "LOAN_SUBMITTED", principalAmount, riskTier, block.timestamp, msg.sender));
        emit LoanRecorded(loanCode, principalAmount, riskTier, insured, block.timestamp);
    }

    function updateLoanDecision(
        string calldata loanCode,
        LoanStatus newStatus,
        string calldata reason
    ) external onlyOwner {
        LoanRecord storage loan = loans[loanCode];
        require(loan.exists, "Loan not found");
        require(
            newStatus == LoanStatus.Approved || newStatus == LoanStatus.Hold || newStatus == LoanStatus.Rejected,
            "Invalid decision status"
        );

        if (newStatus == LoanStatus.Approved && loan.status != LoanStatus.Approved) {
            loan.outstandingBalance = loan.principalAmount;
            totalDisbursed += loan.principalAmount;
        }

        loan.status = newStatus;
        loan.updatedAt = block.timestamp;

        string memory label = newStatus == LoanStatus.Approved
            ? "LOAN_APPROVED_DISBURSED"
            : (newStatus == LoanStatus.Hold ? "LOAN_HELD" : "LOAN_REJECTED");

        auditTrail.push(AuditEvent(loanCode, label, loan.principalAmount, reason, block.timestamp, msg.sender));
        emit LoanStatusChanged(loanCode, newStatus, reason, block.timestamp);
    }

    function registerPolicy(
        string calldata policyCode,
        string calldata loanCode,
        string calldata region,
        string calldata season,
        uint256 coverageAmount,
        uint256 rainfallThresholdMm
    ) external onlyOwner {
        require(!policies[policyCode].exists, "Policy already exists");
        require(loans[loanCode].exists, "Associated loan not found");
        require(coverageAmount > 0, "Coverage must be positive");
        require(rainfallThresholdMm > 0, "Threshold must be positive");

        policies[policyCode] = PolicyRecord({
            policyCode: policyCode,
            loanCode: loanCode,
            region: region,
            season: season,
            coverageAmount: coverageAmount,
            rainfallThresholdMm: rainfallThresholdMm,
            active: true,
            payoutExecuted: false,
            payoutAmount: 0,
            observedRainfallMm: 0,
            executedAt: 0,
            exists: true
        });
        policyCodes.push(policyCode);
        loans[loanCode].insured = true;

        auditTrail.push(AuditEvent(policyCode, "POLICY_REGISTERED", coverageAmount, region, block.timestamp, msg.sender));
        emit PolicyRegistered(policyCode, loanCode, coverageAmount, rainfallThresholdMm);
    }

    /**
     * @notice Executes a weather-triggered insurance payout directly toward a loan balance.
     *         Strictly enforces one payout per policy/region/season to prevent duplicates.
     */
    function executeWeatherPayout(
        string calldata policyCode,
        uint256 observedRainfallMm,
        uint256 payoutAmount
    ) external onlyOwner {
        PolicyRecord storage policy = policies[policyCode];
        require(policy.exists, "Policy not found");
        require(policy.active, "Policy not active");
        require(!policy.payoutExecuted, "Duplicate payout blocked");

        bytes32 lockKey = keccak256(abi.encodePacked(policy.policyCode, "|", policy.region, "|", policy.season));
        require(!payoutKeyUsed[lockKey], "Duplicate payout key locked");

        require(observedRainfallMm < policy.rainfallThresholdMm, "Rainfall above policy threshold");

        LoanRecord storage loan = loans[policy.loanCode];
        require(loan.exists && loan.status == LoanStatus.Approved, "Loan not disbursed or already closed");
        require(loan.outstandingBalance > 0, "No outstanding balance");
        require(payoutAmount > 0 && payoutAmount <= policy.coverageAmount, "Invalid payout amount");
        require(payoutAmount <= insurancePoolBalance, "Insufficient insurance pool balance");

        uint256 appliedAmount = payoutAmount > loan.outstandingBalance ? loan.outstandingBalance : payoutAmount;

        payoutKeyUsed[lockKey] = true;
        policy.payoutExecuted = true;
        policy.payoutAmount = appliedAmount;
        policy.observedRainfallMm = observedRainfallMm;
        policy.executedAt = block.timestamp;

        insurancePoolBalance -= appliedAmount;
        totalPayoutsExecuted += appliedAmount;
        loan.outstandingBalance -= appliedAmount;
        loan.updatedAt = block.timestamp;

        if (loan.outstandingBalance == 0) {
            loan.status = LoanStatus.Closed;
        }

        auditTrail.push(
            AuditEvent(policyCode, "WEATHER_PAYOUT_EXECUTED", appliedAmount, "Triggered by rainfall deficit", block.timestamp, msg.sender)
        );
        emit WeatherPayoutExecuted(
            policyCode,
            policy.loanCode,
            observedRainfallMm,
            policy.rainfallThresholdMm,
            appliedAmount,
            loan.outstandingBalance
        );
    }

    function recordRepayment(string calldata loanCode, uint256 amount, string calldata note) external onlyOwner {
        LoanRecord storage loan = loans[loanCode];
        require(loan.exists, "Loan not found");
        require(loan.status == LoanStatus.Approved, "Loan is not active");
        require(amount > 0, "Amount must be positive");

        uint256 applied = amount > loan.outstandingBalance ? loan.outstandingBalance : amount;
        loan.outstandingBalance -= applied;
        loan.updatedAt = block.timestamp;
        totalRepaid += applied;

        bool closed = false;
        if (loan.outstandingBalance == 0) {
            loan.status = LoanStatus.Closed;
            closed = true;
        }

        auditTrail.push(AuditEvent(loanCode, closed ? "LOAN_CLOSED" : "REPAYMENT_RECORDED", applied, note, block.timestamp, msg.sender));
        emit RepaymentRecorded(loanCode, applied, loan.outstandingBalance, closed);
    }

    function getCounts() external view returns (uint256 loanCount, uint256 policyCount, uint256 eventCount) {
        return (loanCodes.length, policyCodes.length, auditTrail.length);
    }

    function getLoan(string calldata loanCode) external view returns (LoanRecord memory) {
        return loans[loanCode];
    }

    function getPolicy(string calldata policyCode) external view returns (PolicyRecord memory) {
        return policies[policyCode];
    }

    function getAuditEvent(uint256 index) external view returns (AuditEvent memory) {
        require(index < auditTrail.length, "Index out of bounds");
        return auditTrail[index];
    }
}

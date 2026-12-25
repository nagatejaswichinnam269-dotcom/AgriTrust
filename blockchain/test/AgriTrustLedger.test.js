const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("AgriTrustLedger", function () {
  async function deployFixture() {
    const [owner, other] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("AgriTrustLedger");
    const ledger = await Factory.deploy(1000000n);
    await ledger.waitForDeployment();
    return { ledger, owner, other };
  }

  it("initializes demo insurance pool and blocks non-owner writes", async function () {
    const { ledger, other } = await deployFixture();
    expect(await ledger.insurancePoolBalance()).to.equal(1000000n);

    const applicantHash = ethers.keccak256(ethers.toUtf8Bytes("farmer-1"));
    await expect(
      ledger.connect(other).recordLoan("LN-001", applicantHash, 100000, 3200, "Low", true)
    ).to.be.revertedWith("Only platform operator allowed");
  });

  it("handles full lifecycle: loan -> approve -> policy -> payout -> duplicate block -> repayment -> close", async function () {
    const { ledger } = await deployFixture();
    const applicantHash = ethers.keccak256(ethers.toUtf8Bytes("farmer-ravi"));

    await ledger.recordLoan("LN-101", applicantHash, 120000, 4800, "Medium", true);
    await ledger.updateLoanDecision("LN-101", 1, "Approved after SHAP review");

    let loan = await ledger.getLoan("LN-101");
    expect(loan.outstandingBalance).to.equal(120000n);
    expect(loan.status).to.equal(1n); // Approved

    await ledger.registerPolicy("POL-101", "LN-101", "Maharashtra", "Kharif 2026", 80000, 500);

    // Reject payout when rainfall meets/exceeds threshold
    await expect(
      ledger.executeWeatherPayout("POL-101", 520, 40000)
    ).to.be.revertedWith("Rainfall above policy threshold");

    // Execute eligible payout when rainfall drops below threshold
    await ledger.executeWeatherPayout("POL-101", 310, 60000);
    loan = await ledger.getLoan("LN-101");
    expect(loan.outstandingBalance).to.equal(60000n);
    expect(await ledger.insurancePoolBalance()).to.equal(940000n);

    // Block duplicate payout for same policy/region/season
    await expect(
      ledger.executeWeatherPayout("POL-101", 280, 20000)
    ).to.be.revertedWith("Duplicate payout blocked");

    // Repay remaining balance and confirm auto-close
    await ledger.recordRepayment("LN-101", 60000, "Final borrower repayment");
    loan = await ledger.getLoan("LN-101");
    expect(loan.outstandingBalance).to.equal(0n);
    expect(loan.status).to.equal(4n); // Closed

    const counts = await ledger.getCounts();
    expect(counts[0]).to.equal(1n);
    expect(counts[1]).to.equal(1n);
    expect(counts[2]).to.be.greaterThanOrEqual(6n);
  });

  it("handles uninsured loan rejection and hold reasons", async function () {
    const { ledger } = await deployFixture();
    const applicantHash = ethers.keccak256(ethers.toUtf8Bytes("farmer-uninsured"));

    await ledger.recordLoan("LN-202", applicantHash, 250000, 8100, "High", false);
    await ledger.updateLoanDecision("LN-202", 2, "Income documentation requested");
    let loan = await ledger.getLoan("LN-202");
    expect(loan.status).to.equal(2n); // Hold
    expect(loan.outstandingBalance).to.equal(0n);

    await ledger.updateLoanDecision("LN-202", 3, "Excessive debt-to-income ratio");
    loan = await ledger.getLoan("LN-202");
    expect(loan.status).to.equal(3n); // Rejected
  });
});

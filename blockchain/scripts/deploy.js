const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const initialPool = 5000000n; // ₹50,00,000 demo insurance corpus
  const AgriTrustLedger = await hre.ethers.getContractFactory("AgriTrustLedger");
  const ledger = await AgriTrustLedger.deploy(initialPool);
  await ledger.waitForDeployment();

  const address = await ledger.getAddress();
  const artifact = await hre.artifacts.readArtifact("AgriTrustLedger");

  const deploymentInfo = {
    contractName: "AgriTrustLedger",
    address,
    network: hre.network.name,
    chainId: Number((await hre.ethers.provider.getNetwork()).chainId),
    deployedAt: new Date().toISOString(),
    initialPool: Number(initialPool),
    abi: artifact.abi,
  };

  const outPath = path.join(__dirname, "..", "deployed-contract.json");
  fs.writeFileSync(outPath, JSON.stringify(deploymentInfo, null, 2));

  console.log(`AgriTrustLedger deployed to: ${address}`);
  console.log(`Saved ABI + deployment info to: ${outPath}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

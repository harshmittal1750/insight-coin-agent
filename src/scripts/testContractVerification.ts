#!/usr/bin/env ts-node

/**
 * Test script for contract verification functionality
 * Run with: npx ts-node src/scripts/testContractVerification.ts
 */

import {
  contractVerifier,
  ContractVerifier,
  CHAIN_CONFIGS,
} from "../services/contractVerifier";
import { logger } from "../utils/logger";

// Test contracts on different chains
const TEST_CONTRACTS = [
  // Ethereum Mainnet
  {
    name: "USDC (Verified, Not Proxy)",
    address: "0xA0b86a33E6441e6e80D0f6D20242a1c4b6b4c1c2", // USDC
    chainId: 1 as const,
    expectedVerified: true,
    expectedProxy: false,
  },
  {
    name: "USDT (Verified, Proxy)",
    address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", // USDT (proxy)
    chainId: 1 as const,
    expectedVerified: true,
    expectedProxy: true,
  },
  {
    name: "Random Address (Not Verified)",
    address: "0x1234567890123456789012345678901234567890",
    chainId: 1 as const,
    expectedVerified: false,
    expectedProxy: false,
  },
  // BSC
  {
    name: "CAKE on BSC (Verified)",
    address: "0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82", // PancakeSwap CAKE
    chainId: 56 as const,
    expectedVerified: true,
    expectedProxy: false,
  },
  // Polygon
  {
    name: "WMATIC on Polygon (Verified)",
    address: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", // WMATIC
    chainId: 137 as const,
    expectedVerified: true,
    expectedProxy: false,
  },
];

async function testContractVerification() {
  console.log("🧪 Starting Contract Verification Tests\n");

  // Check rate limit status
  const rateLimitStatus = contractVerifier.getRateLimitStatus();
  console.log("📊 Rate Limit Status:");
  console.log(
    `   Requests today: ${rateLimitStatus.requestsToday}/${rateLimitStatus.maxRequestsPerDay}`
  );
  console.log(`   Can make request: ${rateLimitStatus.canMakeRequest}\n`);

  if (!rateLimitStatus.canMakeRequest) {
    console.log("❌ Rate limit exceeded, cannot run tests");
    return;
  }

  let passedTests = 0;
  let totalTests = TEST_CONTRACTS.length;

  for (const testContract of TEST_CONTRACTS) {
    console.log(`\n🔍 Testing: ${testContract.name}`);
    console.log(`   Address: ${testContract.address}`);
    console.log(
      `   Chain: ${CHAIN_CONFIGS[testContract.chainId].name} (${testContract.chainId}) - ${CHAIN_CONFIGS[testContract.chainId].explorerName}`
    );

    try {
      const result = await contractVerifier.verifyContract(
        testContract.address,
        testContract.chainId
      );

      console.log(`   Result: ${result.verificationStatus}`);
      console.log(`   Verified: ${result.isVerified}`);
      console.log(`   Proxy: ${result.isProxy}`);

      if (result.contractName) {
        console.log(`   Contract Name: ${result.contractName}`);
      }

      if (result.compilerVersion) {
        console.log(`   Compiler: ${result.compilerVersion}`);
      }

      // Check if results match expectations
      const verifiedMatch = result.isVerified === testContract.expectedVerified;
      const proxyMatch = result.isProxy === testContract.expectedProxy;

      if (verifiedMatch && proxyMatch) {
        console.log(`   ✅ Test PASSED`);
        passedTests++;
      } else {
        console.log(`   ❌ Test FAILED`);
        console.log(
          `      Expected verified: ${testContract.expectedVerified}, got: ${result.isVerified}`
        );
        console.log(
          `      Expected proxy: ${testContract.expectedProxy}, got: ${result.isProxy}`
        );
      }

      // Small delay between requests
      await new Promise((resolve) => setTimeout(resolve, 1000));
    } catch (error) {
      console.log(`   ❌ Test ERROR: ${error}`);
    }
  }

  console.log(`\n📊 Test Results: ${passedTests}/${totalTests} tests passed`);

  if (passedTests === totalTests) {
    console.log("🎉 All tests passed!");
  } else {
    console.log("⚠️ Some tests failed. Check the results above.");
  }

  // Final rate limit status
  const finalRateLimitStatus = contractVerifier.getRateLimitStatus();
  console.log(`\n📊 Final Rate Limit Status:`);
  console.log(
    `   Requests used: ${finalRateLimitStatus.requestsToday}/${finalRateLimitStatus.maxRequestsPerDay}`
  );
}

async function testSupportedChains() {
  console.log("\n🌐 Testing Supported Chains:");

  const testNetworks = [
    "ethereum",
    "bsc",
    "polygon",
    "arbitrum",
    "optimism",
    "base",
    "avalanche",
    "solana",
    "unknown",
  ];

  for (const network of testNetworks) {
    const isSupported = ContractVerifier.isSupportedChain(network);
    const chainId = ContractVerifier.getChainIdFromNetwork(network);

    console.log(
      `   ${network}: ${isSupported ? "✅ Supported" : "❌ Not Supported"} (Chain ID: ${chainId || "N/A"})`
    );
  }
}

async function main() {
  try {
    await testSupportedChains();
    await testContractVerification();
  } catch (error) {
    console.error("Test execution failed:", error);
    process.exit(1);
  }
}

// Run the tests
if (require.main === module) {
  main();
}

export { testContractVerification, testSupportedChains };

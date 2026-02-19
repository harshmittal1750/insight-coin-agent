import axios, { AxiosResponse } from "axios";
import { logger } from "../../utils/logger";
import { config } from "../../config";

// Chain ID mappings for Etherscan API v2
export const CHAIN_CONFIGS = {
  // Ethereum Mainnet
  1: {
    name: "ethereum",
    explorerName: "Etherscan",
  },
  // Binance Smart Chain
  56: {
    name: "bsc",
    explorerName: "BscScan",
  },
  // Polygon
  137: {
    name: "polygon",
    explorerName: "PolygonScan",
  },
  // Arbitrum One
  42161: {
    name: "arbitrum",
    explorerName: "Arbiscan",
  },
  // Optimism
  10: {
    name: "optimism",
    explorerName: "Optimism Etherscan",
  },
  // Base
  8453: {
    name: "base",
    explorerName: "BaseScan",
  },
  // Avalanche C-Chain
  43114: {
    name: "avalanche",
    explorerName: "SnowTrace",
  },
} as const;

// Etherscan API v2 base URL (same for all chains)
export const ETHERSCAN_API_V2_URL = "https://api.etherscan.io/v2/api";

export type SupportedChainId = keyof typeof CHAIN_CONFIGS;

export interface ContractVerificationResult {
  isVerified: boolean;
  isProxy: boolean;
  contractName?: string;
  compilerVersion?: string;
  sourceCode?: string;
  proxyImplementation?: string;
  verificationStatus: "verified" | "not_verified" | "proxy" | "error";
  chainId: number;
  contractAddress: string;
}

export interface EtherscanContractResponse {
  status: string;
  message: string;
  result: Array<{
    SourceCode: string;
    ABI: string;
    ContractName: string;
    CompilerVersion: string;
    OptimizationUsed: string;
    Runs: string;
    ConstructorArguments: string;
    EVMVersion: string;
    Library: string;
    LicenseType: string;
    Proxy: string;
    Implementation: string;
    SwarmSource: string;
  }>;
}

export class ContractVerifier {
  private readonly etherscanApiKey: string;
  private readonly requestQueue: Array<() => Promise<any>> = [];
  private readonly maxRequestsPerSecond = 4; // Conservative limit (5/sec max)
  private readonly maxRequestsPerDay = 95000; // Conservative limit (100k/day max)
  private requestCount = 0;
  private dailyResetTime = new Date();
  private lastRequestTime = 0;

  constructor() {
    this.etherscanApiKey =
      config.etherscan?.apiKey || process.env.ETHERSCAN_API_KEY || "";

    if (!this.etherscanApiKey) {
      logger.warn(
        "⚠️ Etherscan API key not configured. Contract verification will be limited."
      );
    }

    // Reset daily counter at midnight
    this.resetDailyCounterIfNeeded();
  }

  /**
   * Verify if a contract is verified and not a proxy
   * @param contractAddress The contract address to verify
   * @param chainId The chain ID (defaults to Ethereum mainnet)
   * @returns Contract verification result
   */
  public async verifyContract(
    contractAddress: string,
    chainId: SupportedChainId = 1
  ): Promise<ContractVerificationResult> {
    const result: ContractVerificationResult = {
      isVerified: false,
      isProxy: false,
      verificationStatus: "error",
      chainId,
      contractAddress: contractAddress.toLowerCase(),
    };

    try {
      // Check if we have API key
      if (!this.etherscanApiKey) {
        logger.warn(
          `No Etherscan API key - skipping verification for ${contractAddress}`
        );
        result.verificationStatus = "not_verified";
        return result;
      }

      // Check rate limits
      if (!this.canMakeRequest()) {
        logger.warn(
          `Rate limit exceeded - skipping verification for ${contractAddress}`
        );
        result.verificationStatus = "error";
        return result;
      }

      // Get chain config
      const chainConfig = CHAIN_CONFIGS[chainId];
      if (!chainConfig) {
        logger.warn(
          `Unsupported chain ID ${chainId} for contract ${contractAddress}`
        );
        result.verificationStatus = "error";
        return result;
      }

      logger.info(
        `🔍 Verifying contract ${contractAddress} on ${chainConfig.name}...`
      );

      // Make API request with rate limiting
      const contractInfo = await this.makeRateLimitedRequest(() =>
        this.fetchContractSource(contractAddress, chainId)
      );

      if (!contractInfo || contractInfo.status !== "1") {
        logger.info(
          `❌ Contract ${contractAddress} not verified on ${chainConfig.name}`
        );
        result.verificationStatus = "not_verified";
        return result;
      }

      const contractData = contractInfo.result[0];
      if (!contractData) {
        result.verificationStatus = "not_verified";
        return result;
      }

      // Check if contract is verified
      const hasSourceCode =
        contractData.SourceCode && contractData.SourceCode.trim() !== "";
      const hasContractName =
        contractData.ContractName && contractData.ContractName.trim() !== "";

      if (!hasSourceCode || !hasContractName) {
        logger.info(
          `❌ Contract ${contractAddress} has incomplete verification`
        );
        result.verificationStatus = "not_verified";
        return result;
      }

      // Check if it's a proxy contract
      const isProxy = this.detectProxyContract(contractData);

      result.isVerified = true;
      result.isProxy = isProxy;
      result.contractName = contractData.ContractName;
      result.compilerVersion = contractData.CompilerVersion;

      // Handle proxy implementation
      if (
        contractData.Implementation &&
        contractData.Implementation.trim() !== ""
      ) {
        result.proxyImplementation = contractData.Implementation;
      }

      result.verificationStatus = isProxy ? "proxy" : "verified";

      if (isProxy) {
        logger.info(
          `🔄 Contract ${contractAddress} is a proxy contract - filtering out`
        );
      } else {
        logger.info(
          `✅ Contract ${contractAddress} is verified and not a proxy`
        );
      }

      return result;
    } catch (error) {
      logger.error(`Error verifying contract ${contractAddress}:`, error);
      result.verificationStatus = "error";
      return result;
    }
  }

  /**
   * Fetch contract source code from Etherscan API v2
   */
  private async fetchContractSource(
    contractAddress: string,
    chainId: SupportedChainId
  ): Promise<EtherscanContractResponse | null> {
    const chainConfig = CHAIN_CONFIGS[chainId];

    try {
      const response: AxiosResponse<EtherscanContractResponse> =
        await axios.get(ETHERSCAN_API_V2_URL, {
          params: {
            chainid: chainId,
            module: "contract",
            action: "getsourcecode",
            address: contractAddress,
            apikey: this.etherscanApiKey,
          },
          timeout: 10000,
          headers: {
            "User-Agent": "insight-coin-ai/1.0",
          },
        });

      return response.data;
    } catch (error) {
      logger.error(
        `Failed to fetch contract source for ${contractAddress} on ${chainConfig.explorerName}:`,
        error
      );
      return null;
    }
  }

  /**
   * Detect if a contract is a proxy based on various indicators
   */
  private detectProxyContract(contractData: any): boolean {
    // Check explicit proxy field
    if (contractData.Proxy === "1") {
      return true;
    }

    // Check if implementation address exists
    if (contractData.Implementation && contractData.Implementation !== "") {
      return true;
    }

    // Check source code for proxy patterns
    const sourceCode = contractData.SourceCode?.toLowerCase() || "";
    const contractName = contractData.ContractName?.toLowerCase() || "";

    // Common proxy patterns
    const proxyPatterns = [
      "proxy",
      "upgradeable",
      "delegate",
      "implementation",
      "beacon",
      "transparent",
      "uups",
      "minimal proxy",
      "clone",
    ];

    // Check contract name for proxy indicators
    if (proxyPatterns.some((pattern) => contractName.includes(pattern))) {
      return true;
    }

    // Check source code for proxy-related functions
    const proxyFunctions = [
      "delegatecall",
      "_implementation",
      "upgradeto",
      "_setimplementation",
      "beacon()",
      "_admin",
    ];

    if (proxyFunctions.some((func) => sourceCode.includes(func))) {
      return true;
    }

    return false;
  }

  /**
   * Check if we can make a request within rate limits
   */
  private canMakeRequest(): boolean {
    this.resetDailyCounterIfNeeded();

    // Check daily limit
    if (this.requestCount >= this.maxRequestsPerDay) {
      return false;
    }

    // Check per-second limit
    const now = Date.now();
    const timeSinceLastRequest = now - this.lastRequestTime;
    const minInterval = 1000 / this.maxRequestsPerSecond; // ms between requests

    return timeSinceLastRequest >= minInterval;
  }

  /**
   * Make a rate-limited request
   */
  private async makeRateLimitedRequest<T>(
    requestFn: () => Promise<T>
  ): Promise<T> {
    // Wait if needed to respect rate limits
    const now = Date.now();
    const timeSinceLastRequest = now - this.lastRequestTime;
    const minInterval = 1000 / this.maxRequestsPerSecond;

    if (timeSinceLastRequest < minInterval) {
      const waitTime = minInterval - timeSinceLastRequest;
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }

    // Update counters
    this.lastRequestTime = Date.now();
    this.requestCount++;

    // Make the request
    return await requestFn();
  }

  /**
   * Reset daily counter if needed
   */
  private resetDailyCounterIfNeeded(): void {
    const now = new Date();
    const resetTime = new Date(this.dailyResetTime);
    resetTime.setDate(resetTime.getDate() + 1);
    resetTime.setHours(0, 0, 0, 0);

    if (now >= resetTime) {
      this.requestCount = 0;
      this.dailyResetTime = now;
      logger.info("🔄 Reset Etherscan API daily request counter");
    }
  }

  /**
   * Get current rate limit status
   */
  public getRateLimitStatus(): {
    requestsToday: number;
    maxRequestsPerDay: number;
    canMakeRequest: boolean;
  } {
    this.resetDailyCounterIfNeeded();

    return {
      requestsToday: this.requestCount,
      maxRequestsPerDay: this.maxRequestsPerDay,
      canMakeRequest: this.canMakeRequest(),
    };
  }

  /**
   * Batch verify multiple contracts with proper rate limiting
   */
  public async verifyContracts(
    contracts: Array<{ address: string; chainId: SupportedChainId }>
  ): Promise<ContractVerificationResult[]> {
    const results: ContractVerificationResult[] = [];

    for (const contract of contracts) {
      try {
        const result = await this.verifyContract(
          contract.address,
          contract.chainId
        );
        results.push(result);

        // Small delay between requests for safety
        await new Promise((resolve) => setTimeout(resolve, 100));
      } catch (error) {
        logger.error(
          `Error in batch verification for ${contract.address}:`,
          error
        );
        results.push({
          isVerified: false,
          isProxy: false,
          verificationStatus: "error",
          chainId: contract.chainId,
          contractAddress: contract.address,
        });
      }
    }

    return results;
  }

  /**
   * Check if a network/chain is supported for contract verification
   */
  public static isSupportedChain(networkName: string): boolean {
    const supportedNetworks = Object.values(CHAIN_CONFIGS).map(
      (config) => config.name
    );
    return supportedNetworks.includes(networkName as any);
  }

  /**
   * Get chain ID from network name
   */
  public static getChainIdFromNetwork(
    networkName: string
  ): SupportedChainId | null {
    const entry = Object.entries(CHAIN_CONFIGS).find(
      ([_, config]) => config.name === networkName
    );
    return entry ? (parseInt(entry[0]) as SupportedChainId) : null;
  }
}

// Singleton instance
export const contractVerifier = new ContractVerifier();

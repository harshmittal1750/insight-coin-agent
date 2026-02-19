import axios, { AxiosInstance } from "axios";
import { logger } from "../../utils/logger";
import { PriceData } from "../../types";

// GoPlus Labs API Response Types
export interface TokenSecurityResponse {
  code: number;
  message: string;
  result: {
    [contractAddress: string]: TokenSecurityData;
  };
}

export interface TokenSecurityData {
  anti_whale_modifiable: string;
  buy_tax: string;
  can_take_back_ownership: string;
  cannot_buy: string;
  creator_address: string;
  creator_balance: string;
  creator_percent: string;
  dex: Dex[];
  external_call: string;
  hidden_owner: string;
  holder_count: string;
  holders: Holder[];
  honeypot_with_same_creator: string;
  is_anti_whale: string;
  is_blacklisted: string;
  is_honeypot: string;
  is_in_dex: string;
  is_mintable: string;
  is_open_source: string;
  is_proxy: string;
  is_whitelisted: string;
  lp_holder_count: string;
  lp_holders: LpHolder[];
  lp_total_supply: string;
  owner_address: string;
  owner_balance: string;
  owner_change_balance: string;
  owner_percent: string;
  personal_slippage_modifiable: string;
  selfdestruct: string;
  sell_tax: string;
  slippage_modifiable: string;
  token_name: string;
  token_symbol: string;
  total_supply: string;
  trading_cooldown: string;
  transfer_pausable: string;
  transfer_tax: string;
}

export interface Dex {
  liquidity_type: string;
  name: string;
  liquidity: string;
  pool_manager?: string;
  pair: string;
}

export interface Holder {
  address: string;
  tag: string;
  is_contract: number;
  balance: string;
  percent: string;
  is_locked: number;
}

export interface LpHolder {
  address: string;
  tag: string;
  value: string;
  is_contract: number;
  balance: string;
  percent: string;
  NFT_list: NftList[];
  is_locked: number;
}

export interface NftList {
  value: string;
  NFT_id: string;
  amount: string;
  in_effect: string;
  NFT_percentage: string;
}

export interface SecurityCheckResult {
  isScam: boolean;
  riskLevel: "low" | "medium" | "high" | "critical";
  warnings: string[];
  scores: {
    honeypot: number;
    buyTax: number;
    sellTax: number;
    ownershipRisk: number;
    liquidityRisk: number;
  };
  details?: TokenSecurityData;
}

export class TokenSecurityChecker {
  private readonly baseURL = "https://open-api.gopluslabs.io/api/v1";
  private readonly solanaBaseURL = "https://api.gopluslabs.io/api/v1";
  private readonly client: AxiosInstance;
  private readonly solanaClient: AxiosInstance;
  private readonly chainIdMap: Map<string, string>;

  constructor() {
    this.client = axios.create({
      baseURL: this.baseURL,
      timeout: 15000,
      headers: {
        Accept: "*/*",
      },
    });

    // Separate client for Solana (different base URL)
    this.solanaClient = axios.create({
      baseURL: this.solanaBaseURL,
      timeout: 15000,
      headers: {
        Accept: "*/*",
      },
    });

    // Map network names to chain IDs (Solana uses special endpoint)
    this.chainIdMap = new Map([
      ["eth", "1"],
      ["ethereum", "1"],
      ["bsc", "56"],
      ["polygon_pos", "137"],
      ["polygon", "137"],
      ["arbitrum", "42161"],
      ["base", "8453"],
      ["optimism", "10"],
      ["avax", "43114"],
      ["avalanche", "43114"],
      ["fantom", "250"],
      ["cronos", "25"],
      ["moonbeam", "1284"],
      ["moonriver", "1285"],
      ["metis", "1088"],
      ["boba", "288"],
      ["celo", "42220"],
      ["harmony", "1666600000"],
      ["heco", "128"],
      ["okex", "66"],
      ["solana", "solana"], // Special case - uses different endpoint
      ["sol", "solana"],
      // Add more as needed
    ]);

    // Response interceptor for error handling (EVM chains)
    this.client.interceptors.response.use(
      (response) => response,
      (error) => {
        logger.error(
          "GoPlus API error (EVM):",
          error.response?.data || error.message
        );
        throw error;
      }
    );

    // Response interceptor for error handling (Solana)
    this.solanaClient.interceptors.response.use(
      (response) => response,
      (error) => {
        logger.error(
          "GoPlus API error (Solana):",
          error.response?.data || error.message
        );
        throw error;
      }
    );
  }

  /**
   * Check token security for a single token
   */
  public async checkTokenSecurity(
    network: string,
    contractAddress: string
  ): Promise<SecurityCheckResult | null> {
    try {
      const chainId = this.getChainId(network);
      if (!chainId) {
        logger.warn(`⚠️ Network ${network} not supported for security checks`);
        return null;
      }

      logger.info(
        `🔍 Checking security for ${contractAddress} on ${network}...`
      );

      let response: any;

      // Solana uses a different API endpoint
      if (chainId === "solana") {
        response = await this.solanaClient.get<TokenSecurityResponse>(
          `/solana/token_security?contract_addresses=${contractAddress}`
        );
      } else {
        // EVM chains use the standard endpoint
        response = await this.client.get<TokenSecurityResponse>(
          `/token_security/${chainId}?contract_addresses=${contractAddress}`
        );
      }

      if (response.data.code !== 1) {
        logger.error(`GoPlus API returned error: ${response.data.message}`);
        return null;
      }

      const securityData =
        response.data.result[contractAddress.toLowerCase()] ||
        response.data.result[contractAddress];
      if (!securityData) {
        logger.warn(
          `No security data found for ${contractAddress} on ${network}`
        );
        return null;
      }

      return this.analyzeSecurityData(securityData);
    } catch (error) {
      logger.error(
        `Failed to check token security for ${contractAddress}:`,
        error
      );
      return null;
    }
  }

  /**
   * Check token security for multiple tokens at once
   */
  public async checkMultipleTokens(
    tokens: Array<{ network: string; address: string }>
  ): Promise<Map<string, SecurityCheckResult | null>> {
    const results = new Map<string, SecurityCheckResult | null>();

    // Group tokens by chain ID
    const tokensByChain = new Map<string, string[]>();
    const tokenKeyMap = new Map<string, string>(); // Maps "chainId:address" to original key

    for (const token of tokens) {
      const chainId = this.getChainId(token.network);
      if (!chainId) {
        results.set(`${token.network}:${token.address}`, null);
        continue;
      }

      if (!tokensByChain.has(chainId)) {
        tokensByChain.set(chainId, []);
      }
      tokensByChain.get(chainId)!.push(token.address.toLowerCase());
      tokenKeyMap.set(
        `${chainId}:${token.address.toLowerCase()}`,
        `${token.network}:${token.address}`
      );
    }

    // Check each chain's tokens (API supports multiple addresses per request)
    for (const [chainId, addresses] of tokensByChain.entries()) {
      try {
        // GoPlus API supports up to 50 addresses per request
        const chunks = this.chunkArray(addresses, 50);

        for (const chunk of chunks) {
          const addressesParam = chunk.join(",");
          logger.info(
            `🔍 Checking ${chunk.length} tokens on ${chainId === "solana" ? "Solana" : `chain ${chainId}`}...`
          );

          let response: any;

          // Solana uses a different API endpoint
          if (chainId === "solana") {
            response = await this.solanaClient.get<TokenSecurityResponse>(
              `/solana/token_security?contract_addresses=${addressesParam}`
            );
          } else {
            // EVM chains use the standard endpoint
            response = await this.client.get<TokenSecurityResponse>(
              `/token_security/${chainId}?contract_addresses=${addressesParam}`
            );
          }

          if (response.data.code === 1) {
            for (const address of chunk) {
              const securityData =
                response.data.result[address] ||
                response.data.result[address.toLowerCase()];
              const originalKey = tokenKeyMap.get(`${chainId}:${address}`);

              if (securityData && originalKey) {
                results.set(
                  originalKey,
                  this.analyzeSecurityData(securityData)
                );
              } else if (originalKey) {
                results.set(originalKey, null);
              }
            }
          }

          // Small delay between chunks to be respectful
          if (chunks.length > 1) {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
        }
      } catch (error) {
        logger.error(
          `Failed to check tokens on ${chainId === "solana" ? "Solana" : `chain ${chainId}`}:`,
          error
        );
        // Mark all tokens in this chain as null
        for (const address of addresses) {
          const originalKey = tokenKeyMap.get(`${chainId}:${address}`);
          if (originalKey) {
            results.set(originalKey, null);
          }
        }
      }
    }

    return results;
  }

  /**
   * Analyze security data and return a risk assessment
   */
  private analyzeSecurityData(data: TokenSecurityData): SecurityCheckResult {
    const warnings: string[] = [];
    let riskScore = 0;

    // Critical flags
    const isHoneypot = data.is_honeypot === "1";
    const cannotBuy = data.cannot_buy === "1";
    const isBlacklisted = data.is_blacklisted === "1";

    if (isHoneypot) {
      warnings.push("🚨 HONEYPOT DETECTED - Cannot sell tokens!");
      riskScore += 100;
    }

    if (cannotBuy) {
      warnings.push("🚨 CANNOT BUY - Trading is disabled!");
      riskScore += 100;
    }

    if (isBlacklisted) {
      warnings.push("🚨 BLACKLISTED - Token flagged as malicious!");
      riskScore += 100;
    }

    // High risk flags
    const buyTax = parseFloat(data.buy_tax || "0") * 100;
    const sellTax = parseFloat(data.sell_tax || "0") * 100;
    const hiddenOwner = data.hidden_owner === "1";
    const canTakeBackOwnership = data.can_take_back_ownership === "1";
    const isMintable = data.is_mintable === "1";
    const hasExternalCall = data.external_call === "1";
    const canSelfDestruct = data.selfdestruct === "1";
    const transferPausable = data.transfer_pausable === "1";

    if (buyTax > 10) {
      warnings.push(`⚠️ High buy tax: ${buyTax.toFixed(1)}%`);
      riskScore += 30;
    }

    if (sellTax > 10) {
      warnings.push(`⚠️ High sell tax: ${sellTax.toFixed(1)}%`);
      riskScore += 30;
    }

    if (hiddenOwner) {
      warnings.push("⚠️ Hidden owner detected");
      riskScore += 40;
    }

    if (canTakeBackOwnership) {
      warnings.push("⚠️ Owner can take back ownership");
      riskScore += 35;
    }

    if (isMintable) {
      warnings.push("⚠️ Token supply can be minted");
      riskScore += 25;
    }

    if (hasExternalCall) {
      warnings.push("⚠️ Contract makes external calls");
      riskScore += 20;
    }

    if (canSelfDestruct) {
      warnings.push("🚨 Contract can self-destruct!");
      riskScore += 50;
    }

    if (transferPausable) {
      warnings.push("⚠️ Transfers can be paused");
      riskScore += 30;
    }

    // Medium risk flags
    const ownerPercent = parseFloat(data.owner_percent || "0") * 100;
    const creatorPercent = parseFloat(data.creator_percent || "0") * 100;
    const antiWhaleModifiable = data.anti_whale_modifiable === "1";
    const slippageModifiable = data.slippage_modifiable === "1";
    const isAntiWhale = data.is_anti_whale === "1";
    const isProxy = data.is_proxy === "1";
    const isOpenSource = data.is_open_source === "1";

    if (ownerPercent > 50) {
      warnings.push(`⚠️ Owner holds ${ownerPercent.toFixed(1)}% of supply`);
      riskScore += 25;
    } else if (ownerPercent > 20) {
      warnings.push(`⚠️ Owner holds ${ownerPercent.toFixed(1)}% of supply`);
      riskScore += 15;
    }

    if (creatorPercent > 50) {
      warnings.push(`⚠️ Creator holds ${creatorPercent.toFixed(1)}% of supply`);
      riskScore += 25;
    }

    if (antiWhaleModifiable) {
      warnings.push("⚠️ Anti-whale protection can be modified");
      riskScore += 15;
    }

    if (slippageModifiable) {
      warnings.push("⚠️ Slippage can be modified");
      riskScore += 20;
    }

    if (isProxy) {
      warnings.push("⚠️ Proxy contract (upgradeable)");
      riskScore += 15;
    }

    if (!isOpenSource) {
      warnings.push("⚠️ Contract not open source");
      riskScore += 20;
    }

    // Liquidity check
    const lpTotalSupply = parseFloat(data.lp_total_supply || "0");
    if (lpTotalSupply === 0) {
      warnings.push("⚠️ No liquidity pool found");
      riskScore += 40;
    } else if (data.lp_holders && data.lp_holders.length > 0) {
      // Check if liquidity is locked
      const lockedLP = data.lp_holders.some((holder) => holder.is_locked === 1);
      if (!lockedLP) {
        warnings.push("⚠️ Liquidity is not locked");
        riskScore += 30;
      }

      // Check LP holder concentration
      const topLpHolderPercent =
        parseFloat(data.lp_holders[0]?.percent || "0") * 100;
      if (topLpHolderPercent > 80) {
        warnings.push(
          `⚠️ ${topLpHolderPercent.toFixed(1)}% LP held by single address`
        );
        riskScore += 20;
      }
    }

    // Honeypot with same creator
    const honeypotCount = parseInt(data.honeypot_with_same_creator || "0");
    if (honeypotCount > 0) {
      warnings.push(`🚨 Creator has ${honeypotCount} other honeypot(s)!`);
      riskScore += 80;
    }

    // Determine overall risk level
    let riskLevel: "low" | "medium" | "high" | "critical";
    let isScam = false;

    if (riskScore >= 100) {
      riskLevel = "critical";
      isScam = true;
    } else if (riskScore >= 60) {
      riskLevel = "high";
      isScam = true; // High risk is considered scam for our purposes
    } else if (riskScore >= 30) {
      riskLevel = "medium";
    } else {
      riskLevel = "low";
    }

    return {
      isScam,
      riskLevel,
      warnings,
      scores: {
        honeypot: isHoneypot ? 100 : 0,
        buyTax: Math.min(buyTax * 5, 100), // Normalize to 0-100
        sellTax: Math.min(sellTax * 5, 100), // Normalize to 0-100
        ownershipRisk: Math.min((ownerPercent + creatorPercent) * 2, 100),
        liquidityRisk:
          lpTotalSupply === 0 ? 100 : Math.min((1 - lpTotalSupply) * 100, 100),
      },
      details: data,
    };
  }

  /**
   * Check if a token passes basic security requirements
   */
  public isTokenSafe(result: SecurityCheckResult | null): boolean {
    if (!result) {
      // If we can't check (e.g., Solana), we'll allow it
      // You can change this to false if you want to be more strict
      return true;
    }

    return !result.isScam && result.riskLevel !== "critical";
  }

  /**
   * Get chain ID for a network
   */
  private getChainId(network: string): string | undefined {
    return this.chainIdMap.get(network.toLowerCase());
  }

  /**
   * Extract network and address from token data
   */
  public extractTokenInfo(
    token: PriceData
  ): { network: string; address: string } | null {
    // Try to extract from token ID (format: network_address)
    if (token.id.includes("_")) {
      const parts = token.id.split("_");
      if (parts.length >= 2 && parts[0] && parts[1]) {
        return {
          network: parts[0],
          address: parts[1],
        };
      }
    }

    // If token has network and address properties (from enhanced data)
    if ((token as any).network && (token as any).address) {
      return {
        network: (token as any).network as string,
        address: (token as any).address as string,
      };
    }

    return null;
  }

  /**
   * Utility function to chunk arrays
   */
  private chunkArray<T>(array: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
      chunks.push(array.slice(i, i + size));
    }
    return chunks;
  }

  /**
   * Log security check results in a readable format
   */
  public logSecurityCheck(
    tokenSymbol: string,
    result: SecurityCheckResult | null
  ): void {
    if (!result) {
      logger.info(
        `🔍 ${tokenSymbol}: Security check skipped (unsupported chain)`
      );
      return;
    }

    const emoji = result.isScam
      ? "🚨"
      : result.riskLevel === "medium"
        ? "⚠️"
        : "✅";
    logger.info(
      `${emoji} ${tokenSymbol}: Risk Level = ${result.riskLevel.toUpperCase()}`
    );

    if (result.warnings.length > 0) {
      result.warnings.forEach((warning) => {
        logger.info(`   ${warning}`);
      });
    } else {
      logger.info(`   ✅ No major security concerns detected`);
    }
  }
}

// Singleton instance
export const tokenSecurityChecker = new TokenSecurityChecker();

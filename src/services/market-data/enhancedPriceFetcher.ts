import { geckoTerminalAPI, EnhancedTokenData } from "./geckoTerminalApi";
import { priceFetcher } from "./priceFetcher";
import { PriceData } from "../../types";
import { logger } from "../../utils/logger";

export interface TokenDiscoveryOptions {
  includeTrending?: boolean;
  includeNew?: boolean;
  includeMemecoins?: boolean;
  includeLowMediumCap?: boolean;
  maxTokensPerNetwork?: number;
  networks?: string[];
  marketCapRange?: {
    min?: number;
    max?: number;
  };
}

export interface TokenSource {
  name: string;
  tokens: number;
  networks?: string[];
}

export class EnhancedPriceFetcher {
  private readonly defaultNetworks = [
    "solana", // Memecoin heaven
    "eth", // Main Ethereum
    "base", // Base chain (trending)
    "arbitrum", // Arbitrum
    "polygon_pos", // Polygon
    "bsc", // Binance Smart Chain
    "avax", // Avalanche
    "optimism", // Optimism
  ];

  /**
   * Get comprehensive token data from multiple sources
   */
  public async getEnhancedTokenData(
    options: TokenDiscoveryOptions = {}
  ): Promise<{
    tokens: PriceData[];
    sources: TokenSource[];
  }> {
    const sources: TokenSource[] = [];
    let allTokens: PriceData[] = [];

    try {
      // 1. Get traditional top coins from CoinGecko (established tokens)
      logger.info("Fetching established tokens from CoinGecko...");
      const topCoins = await priceFetcher.fetchTopCoins(50);
      if (topCoins.length > 0) {
        allTokens.push(...topCoins);
        sources.push({
          name: "CoinGecko Top Coins",
          tokens: topCoins.length,
        });
        logger.info(`✅ Fetched ${topCoins.length} established tokens`);
      }

      // 2. Get trending coins from CoinGecko
      const trendingCoins = await priceFetcher.fetchTrendingCoins();
      if (trendingCoins.length > 0) {
        // Deduplicate with top coins
        const newTrending = trendingCoins.filter(
          (trending) =>
            !allTokens.some((existing) => existing.id === trending.id)
        );
        allTokens.push(...newTrending);
        sources.push({
          name: "CoinGecko Trending",
          tokens: newTrending.length,
        });
        logger.info(
          `✅ Fetched ${newTrending.length} trending tokens from CoinGecko`
        );
      }

      // 3. Get DEX/trending tokens from GeckoTerminal (memecoins, new tokens)
      if (
        options.includeTrending !== false ||
        options.includeNew !== false ||
        options.includeMemecoins !== false
      ) {
        logger.info("Fetching DEX tokens from GeckoTerminal...");

        const networks = options.networks || this.defaultNetworks;
        const maxPerNetwork = options.maxTokensPerNetwork || 15;

        const dexTokens = await geckoTerminalAPI.getMultiChainTrendingTokens(
          networks,
          maxPerNetwork
        );

        if (dexTokens.length > 0) {
          // Convert to PriceData format and deduplicate
          const convertedDexTokens = this.convertEnhancedToPriceData(dexTokens);
          const newDexTokens = convertedDexTokens.filter(
            (dexToken) =>
              !allTokens.some(
                (existing) =>
                  existing.symbol.toLowerCase() ===
                    dexToken.symbol.toLowerCase() || existing.id === dexToken.id
              )
          );

          // Apply filters based on options
          const filteredDexTokens = this.applyTokenFilters(
            newDexTokens,
            dexTokens,
            options
          );

          allTokens.push(...filteredDexTokens);
          sources.push({
            name: "GeckoTerminal DEX Data",
            tokens: filteredDexTokens.length,
            networks: networks,
          });
          logger.info(
            `✅ Fetched ${filteredDexTokens.length} DEX tokens from ${networks.length} networks`
          );
        }
      }

      // 4. Fetch specific memecoin searches if enabled
      if (options.includeMemecoins !== false) {
        const memeTokens = await this.searchMemecoins();
        if (memeTokens.length > 0) {
          const newMemeTokens = memeTokens.filter(
            (meme) =>
              !allTokens.some(
                (existing) =>
                  existing.symbol.toLowerCase() === meme.symbol.toLowerCase()
              )
          );
          allTokens.push(...newMemeTokens);
          sources.push({
            name: "Memecoin Search",
            tokens: newMemeTokens.length,
          });
          logger.info(
            `✅ Fetched ${newMemeTokens.length} additional memecoins`
          );
        }
      }

      // 5. Remove duplicates and sort by priority
      allTokens = this.deduplicateAndPrioritize(allTokens);

      logger.info(`🎯 Total unique tokens: ${allTokens.length}`);
      sources.forEach((source) => {
        logger.info(
          `   📊 ${source.name}: ${source.tokens} tokens${
            source.networks ? ` (${source.networks.join(", ")})` : ""
          }`
        );
      });

      return {
        tokens: allTokens,
        sources,
      };
    } catch (error) {
      logger.error("Error in enhanced token fetching:", error);

      // Fallback to basic CoinGecko data
      const fallbackTokens = await priceFetcher.fetchTopCoins(100);
      return {
        tokens: fallbackTokens,
        sources: [
          { name: "CoinGecko Fallback", tokens: fallbackTokens.length },
        ],
      };
    }
  }

  /**
   * Search for specific memecoins across networks
   */
  private async searchMemecoins(): Promise<PriceData[]> {
    const memeSearchTerms = [
      "pepe",
      "doge",
      "shib",
      "bonk",
      "wif",
      "bome",
      "brett",
      "popcat",
      "mew",
      "book",
      "toshi",
      "myro",
      "slerf",
      "floki",
      "babydoge",
    ];

    const memeTokens: PriceData[] = [];

    for (const term of memeSearchTerms.slice(0, 5)) {
      // Limit to avoid rate limits
      try {
        const searchResults = await geckoTerminalAPI.searchPools(
          term,
          undefined, // Search all networks
          1,
          ["base_token", "quote_token", "dex"]
        );

        for (const pool of searchResults.slice(0, 3)) {
          // Top 3 results per search
          const network = pool.id
            ? pool.id.split("_")[0] || "unknown"
            : "unknown";
          const token = geckoTerminalAPI.poolToEnhancedToken(
            pool,
            network // Extract network from pool ID
          );

          if (token.is_memecoin && token.current_price > 0) {
            const converted = this.convertSingleEnhancedToPriceData(token);
            memeTokens.push(converted);
          }
        }

        // Rate limit respect
        await new Promise((resolve) => setTimeout(resolve, 100));
      } catch (error) {
        logger.warn(`Failed to search for memecoin "${term}":`, error);
      }
    }

    return memeTokens;
  }

  /**
   * Apply filters based on token discovery options
   */
  private applyTokenFilters(
    tokens: PriceData[],
    enhancedTokens: EnhancedTokenData[],
    options: TokenDiscoveryOptions
  ): PriceData[] {
    return tokens.filter((token, index) => {
      const enhanced = enhancedTokens[index];
      if (!enhanced) return true;

      // Filter by memecoin preference
      if (options.includeMemecoins === false && enhanced.is_memecoin) {
        return false;
      }

      // Filter by new token preference
      if (options.includeNew === false && enhanced.is_new) {
        return false;
      }

      // Filter by trending preference
      if (options.includeTrending === false && enhanced.is_trending) {
        return false;
      }

      // Filter by market cap range
      if (options.marketCapRange) {
        const { min, max } = options.marketCapRange;
        if (min && token.market_cap < min) return false;
        if (max && token.market_cap > max) return false;
      }

      // Filter for low-medium cap preference
      if (options.includeLowMediumCap !== false) {
        // Consider tokens under $500M as low-medium cap
        return token.market_cap < 500_000_000;
      }

      return true;
    });
  }

  /**
   * Convert EnhancedTokenData array to PriceData array
   */
  private convertEnhancedToPriceData(
    enhancedTokens: EnhancedTokenData[]
  ): PriceData[] {
    return enhancedTokens.map((token) =>
      this.convertSingleEnhancedToPriceData(token)
    );
  }

  /**
   * Convert single EnhancedTokenData to PriceData
   */
  private convertSingleEnhancedToPriceData(
    token: EnhancedTokenData
  ): PriceData {
    return {
      id: token.id,
      symbol: token.symbol,
      name: token.name,
      current_price: token.current_price,
      price_change_1h: token.price_change_1h,
      price_change_24h: token.price_change_24h,
      volume_24h: token.volume_24h,
      market_cap: token.market_cap,
      last_updated: token.last_updated,
      // Preserve enhanced metadata for downstream consumers
      ...(token.price_change_5m !== undefined && { price_change_5m: token.price_change_5m }),
      ...(token.price_change_6h !== undefined && { price_change_6h: token.price_change_6h }),
      ...(token.pool_created_at && { pool_created_at: token.pool_created_at }),
      ...(token.network && { network: token.network }),
    };
  }

  /**
   * Remove duplicates and prioritize tokens
   */
  private deduplicateAndPrioritize(tokens: PriceData[]): PriceData[] {
    // Create a map to track unique tokens by symbol and ID
    const uniqueTokens = new Map<string, PriceData>();

    for (const token of tokens) {
      const key = `${token.symbol.toLowerCase()}_${token.id}`;

      // If we haven't seen this token, add it
      if (!uniqueTokens.has(key)) {
        uniqueTokens.set(key, token);
      } else {
        // If we have seen it, keep the one with higher volume
        const existing = uniqueTokens.get(key)!;
        if (token.volume_24h > existing.volume_24h) {
          uniqueTokens.set(key, token);
        }
      }
    }

    // Convert back to array and sort by priority
    const deduplicatedTokens = Array.from(uniqueTokens.values());

    return deduplicatedTokens.sort((a, b) => {
      // Priority factors:
      // 1. Higher price change (absolute value)
      const priceChangeA = Math.abs(a.price_change_24h);
      const priceChangeB = Math.abs(b.price_change_24h);

      // 2. Higher volume
      const volumeScoreA = Math.log10(a.volume_24h + 1);
      const volumeScoreB = Math.log10(b.volume_24h + 1);

      // 3. Market cap preference (medium caps get slight boost)
      const mcapScoreA = this.getMarketCapScore(a.market_cap);
      const mcapScoreB = this.getMarketCapScore(b.market_cap);

      const scoreA = priceChangeA * 2 + volumeScoreA + mcapScoreA;
      const scoreB = priceChangeB * 2 + volumeScoreB + mcapScoreB;

      return scoreB - scoreA;
    });
  }

  /**
   * Get market cap score for prioritization
   */
  private getMarketCapScore(marketCap: number): number {
    if (marketCap < 1_000_000) return 1; // Very small cap
    if (marketCap < 10_000_000) return 3; // Small cap (good for surges)
    if (marketCap < 100_000_000) return 5; // Medium cap (great for surges)
    if (marketCap < 1_000_000_000) return 4; // Large cap
    return 2; // Very large cap
  }

  /**
   * Get trending tokens specifically
   */
  public async getTrendingTokens(
    networks?: string[],
    maxPerNetwork = 10
  ): Promise<PriceData[]> {
    const options: TokenDiscoveryOptions = {
      includeTrending: true,
      includeNew: false,
      includeMemecoins: true,
      networks: networks || this.defaultNetworks.slice(0, 4), // Focus on top networks
      maxTokensPerNetwork: maxPerNetwork,
    };

    const result = await this.getEnhancedTokenData(options);
    return result.tokens;
  }

  /**
   * Get new tokens specifically
   */
  public async getNewTokens(
    networks?: string[],
    maxPerNetwork = 8
  ): Promise<PriceData[]> {
    const options: TokenDiscoveryOptions = {
      includeTrending: false,
      includeNew: true,
      includeMemecoins: true,
      networks: networks || this.defaultNetworks.slice(0, 3),
      maxTokensPerNetwork: maxPerNetwork,
    };

    const result = await this.getEnhancedTokenData(options);
    return result.tokens;
  }

  /**
   * Get memecoin tokens specifically
   */
  public async getMemecoins(
    networks?: string[],
    maxPerNetwork = 12
  ): Promise<PriceData[]> {
    const options: TokenDiscoveryOptions = {
      includeTrending: true,
      includeNew: true,
      includeMemecoins: true,
      networks: networks || ["solana", "base", "eth", "bsc"], // Best memecoin networks
      maxTokensPerNetwork: maxPerNetwork,
    };

    const result = await this.getEnhancedTokenData(options);

    // Filter to only actual memecoins if we can detect them
    return result.tokens.filter((token) => {
      const symbol = token.symbol.toLowerCase();
      const name = token.name.toLowerCase();

      // Simple memecoin detection
      const memeIndicators = [
        "doge",
        "shib",
        "pepe",
        "inu",
        "moon",
        "safe",
        "baby",
        "elon",
        "floki",
        "bonk",
        "wif",
        "bome",
        "meme",
        "frog",
      ];

      return memeIndicators.some(
        (indicator) => symbol.includes(indicator) || name.includes(indicator)
      );
    });
  }

  /**
   * Get low to medium market cap tokens
   */
  public async getLowMediumCapTokens(
    maxMarketCap = 100_000_000
  ): Promise<PriceData[]> {
    const options: TokenDiscoveryOptions = {
      includeTrending: true,
      includeNew: true,
      includeMemecoins: true,
      includeLowMediumCap: true,
      marketCapRange: {
        min: 1_000_000, // Min $1M market cap
        max: maxMarketCap, // Max $100M market cap
      },
      networks: this.defaultNetworks,
      maxTokensPerNetwork: 8,
    };

    const result = await this.getEnhancedTokenData(options);
    return result.tokens.filter((token) => token.market_cap <= maxMarketCap);
  }

  /**
   * Get comprehensive data for surge detection
   */
  public async getComprehensiveTokenData(): Promise<{
    tokens: PriceData[];
    sources: TokenSource[];
    stats: {
      total: number;
      established: number;
      trending: number;
      new: number;
      memecoins: number;
      lowMediumCap: number;
    };
  }> {
    const result = await this.getEnhancedTokenData({
      includeTrending: true,
      includeNew: true,
      includeMemecoins: true,
      includeLowMediumCap: true,
      networks: this.defaultNetworks,
      maxTokensPerNetwork: 12,
    });

    // Calculate stats
    const stats = {
      total: result.tokens.length,
      established: result.tokens.filter((t) => t.market_cap > 1_000_000_000)
        .length,
      trending: result.tokens.filter((t) => Math.abs(t.price_change_24h) > 5)
        .length,
      new: result.tokens.filter(
        (t) => t.volume_24h > 0 && t.market_cap < 50_000_000
      ).length,
      memecoins: result.tokens.filter((t) => {
        const symbol = t.symbol.toLowerCase();
        return ["doge", "shib", "pepe", "bonk", "wif", "bome"].some((meme) =>
          symbol.includes(meme)
        );
      }).length,
      lowMediumCap: result.tokens.filter(
        (t) => t.market_cap > 1_000_000 && t.market_cap < 100_000_000
      ).length,
    };

    return {
      ...result,
      stats,
    };
  }
}

// Singleton instance
export const enhancedPriceFetcher = new EnhancedPriceFetcher();

import axios, { AxiosInstance } from "axios";
import { logger } from "../../utils/logger";
import { isLikelyWrappedToken, isLikelyStablecoin } from "../../utils/tokenUtils";

// GeckoTerminal API interfaces
export interface GeckoTerminalNetwork {
  id: string;
  type: string;
  attributes: {
    name: string;
    coingecko_asset_platform_id: string;
    chain_identifier: string;
  };
}

export interface GeckoTerminalPool {
  id: string;
  type: string;
  attributes: {
    base_token_price_usd: string;
    quote_token_price_usd: string;
    base_token_price_native_currency: string;
    quote_token_price_native_currency: string;
    address: string;
    name: string;
    pool_created_at?: string;
    fdv_usd: string;
    market_cap_usd?: string;
    price_change_percentage: {
      m5?: string;
      h1?: string;
      h6?: string;
      h24?: string;
    };
    transactions: {
      m5?: { buys: number; sells: number; buyers: number; sellers: number };
      h1?: { buys: number; sells: number; buyers: number; sellers: number };
      h6?: { buys: number; sells: number; buyers: number; sellers: number };
      h24?: { buys: number; sells: number; buyers: number; sellers: number };
    };
    volume_usd: {
      m5?: string;
      h1?: string;
      h6?: string;
      h24?: string;
    };
    reserve_in_usd: string;
  };
  relationships: {
    base_token: { data: { id: string; type: string } };
    quote_token: { data: { id: string; type: string } };
    dex: { data: { id: string; type: string } };
    network?: { data: { id: string; type: string } };
  };
}

export interface GeckoTerminalToken {
  id: string;
  type: string;
  attributes: {
    address: string;
    name: string;
    symbol: string;
    image_url?: string;
    coingecko_coin_id?: string;
    decimals: number;
    total_supply?: string;
    price_usd?: string;
    fdv_usd?: string;
    market_cap_usd?: string;
    total_reserve_in_usd?: string;
    volume_usd?: {
      h24?: string;
    };
  };
}

export interface GeckoTerminalOHLCV {
  data: {
    id: string;
    type: string;
    attributes: {
      ohlcv_list: Array<[number, number, number, number, number, number]>; // [timestamp, o, h, l, c, v]
    };
  };
}

export interface GeckoTerminalTrade {
  id: string;
  type: string;
  attributes: {
    block_number: number;
    block_timestamp: string;
    tx_hash: string;
    tx_from_address: string;
    from_token_amount: string;
    to_token_amount: string;
    price_from_in_currency_token: string;
    price_to_in_currency_token: string;
    price_from_in_usd: string;
    price_to_in_usd: string;
    kind: string; // 'buy' | 'sell'
    volume_in_usd: string;
    from_token_address: string;
    to_token_address: string;
  };
}

export interface EnhancedTokenData {
  // Standard fields
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  price_change_1h: number;
  price_change_24h: number;
  volume_24h: number;
  market_cap: number;
  last_updated: Date;

  // Enhanced GeckoTerminal fields
  network: string;
  address: string;
  fdv_usd?: number;
  decimals?: number;
  pool_address?: string;
  dex_id?: string;
  price_change_5m?: number;
  price_change_6h?: number;
  transactions_24h?:
    | {
        buys: number;
        sells: number;
        buyers: number;
        sellers: number;
      }
    | undefined;
  reserve_in_usd?: number;
  is_trending?: boolean;
  is_new?: boolean;
  is_memecoin?: boolean;
  pool_created_at?: Date;
  image_url?: string;
  total_supply?: number;
}

export class GeckoTerminalAPI {
  private readonly baseURL = "https://api.geckoterminal.com/api/v2";
  private readonly client: AxiosInstance;
  private readonly rateLimit = 30; // 30 calls per minute
  private readonly rateLimitWindow = 60 * 1000; // 1 minute in ms
  private lastRequestTime = 0;
  private requestCount = 0;

  constructor() {
    this.client = axios.create({
      baseURL: this.baseURL,
      timeout: 10000,
      headers: {
        Accept: "application/json",
        "User-Agent": "crypto-surge-bot/1.0",
      },
    });

    // Add request interceptor for rate limiting
    this.client.interceptors.request.use(async (config) => {
      await this.handleRateLimit();
      return config;
    });

    // Add response interceptor for error handling
    this.client.interceptors.response.use(
      (response) => response,
      async (error) => {
        // Free tier limit is lower than `rateLimit` above and varies; back off and retry on 429.
        const cfg = error.config;
        const tries = (cfg?.__retries ?? 0) + 1;
        if (error.response?.status === 429 && cfg && tries <= 4) {
          cfg.__retries = tries;
          logger.warn(`🦎 GeckoTerminal 429, retry ${tries}/4 in ${tries * 15}s`);
          await new Promise((resolve) => setTimeout(resolve, tries * 15000));
          return this.client(cfg);
        }
        logger.error(
          "GeckoTerminal API error:",
          error.response?.data || error.message
        );
        throw error;
      }
    );
  }

  private async handleRateLimit(): Promise<void> {
    const now = Date.now();

    // Reset counter if window has passed
    if (now - this.lastRequestTime > this.rateLimitWindow) {
      this.requestCount = 0;
      this.lastRequestTime = now;
    }

    // If we've hit the rate limit, wait
    if (this.requestCount >= this.rateLimit) {
      const waitTime = this.rateLimitWindow - (now - this.lastRequestTime);
      if (waitTime > 0) {
        logger.info(
          `🦎 GeckoTerminal rate limit reached (${this.requestCount}/${
            this.rateLimit
          } calls/min), waiting ${Math.round(waitTime / 1000)}s`
        );
        await new Promise((resolve) => setTimeout(resolve, waitTime));
        this.requestCount = 0;
        this.lastRequestTime = Date.now();
      }
    }

    this.requestCount++;
  }

  /**
   * Get supported networks
   */
  public async getNetworks(page = 1): Promise<GeckoTerminalNetwork[]> {
    try {
      const response = await this.client.get(`/networks?page=${page}`);
      return response.data.data || [];
    } catch (error) {
      logger.error("Failed to fetch networks:", error);
      return [];
    }
  }

  /**
   * Get trending pools on a specific network
   */
  public async getTrendingPools(
    network: string,
    page = 1,
    include?: string[]
  ): Promise<GeckoTerminalPool[]> {
    try {
      let url = `/networks/${network}/trending_pools?page=${page}`;
      if (include && include.length > 0) {
        url += `&include=${include.join(",")}`;
      }

      const response = await this.client.get(url);
      return response.data.data || [];
    } catch (error) {
      logger.error(`Failed to fetch trending pools for ${network}:`, error);
      return [];
    }
  }

  /**
   * Trending pools on one network, or across ALL networks when network is null.
   * duration: 5m | 1h | 6h | 24h
   */
  public async getTrending(
    network: string | null,
    page = 1,
    duration = "1h"
  ): Promise<GeckoTerminalPool[]> {
    const path = network ? `/networks/${network}/trending_pools` : "/networks/trending_pools";
    try {
      const response = await this.client.get(path, { params: { page, duration } });
      return response.data.data || [];
    } catch (error) {
      logger.error(`Failed to fetch trending pools (${network ?? "all networks"}): ${(error as Error).message}`);
      return [];
    }
  }

  /**
   * Get new pools on a specific network or all networks
   */
  public async getNewPools(
    network?: string,
    page = 1,
    include?: string[]
  ): Promise<GeckoTerminalPool[]> {
    try {
      let url = network
        ? `/networks/${network}/new_pools?page=${page}`
        : `/networks/new_pools?page=${page}`;

      if (include && include.length > 0) {
        url += `&include=${include.join(",")}`;
      }

      const response = await this.client.get(url);
      return response.data.data || [];
    } catch (error) {
      logger.error(`Failed to fetch new pools:`, error);
      return [];
    }
  }

  /**
   * Search pools by query
   */
  public async searchPools(
    query: string,
    network?: string,
    page = 1,
    include?: string[]
  ): Promise<GeckoTerminalPool[]> {
    try {
      let url = `/search/pools?query=${encodeURIComponent(query)}&page=${page}`;
      if (network) {
        url += `&network=${network}`;
      }
      if (include && include.length > 0) {
        url += `&include=${include.join(",")}`;
      }

      const response = await this.client.get(url);
      return response.data.data || [];
    } catch (error) {
      logger.error(`Failed to search pools for "${query}":`, error);
      return [];
    }
  }

  /**
   * Get token information
   */
  public async getToken(
    network: string,
    tokenAddress: string,
    include?: string[]
  ): Promise<GeckoTerminalToken | null> {
    try {
      let url = `/networks/${network}/tokens/${tokenAddress}`;
      if (include && include.length > 0) {
        url += `?include=${include.join(",")}`;
      }

      const response = await this.client.get(url);
      return response.data.data || null;
    } catch (error) {
      logger.error(
        `Failed to fetch token ${tokenAddress} on ${network}:`,
        error
      );
      return null;
    }
  }

  /**
   * Get multiple token prices
   */
  public async getTokenPrices(
    network: string,
    tokenAddresses: string[]
  ): Promise<{ [address: string]: { usd: number; usd_24h_change?: number } }> {
    try {
      // GeckoTerminal supports up to 30 addresses per request
      const chunks = this.chunkArray(tokenAddresses, 30);
      const allPrices: {
        [address: string]: { usd: number; usd_24h_change?: number };
      } = {};

      for (const chunk of chunks) {
        const addresses = chunk.join(",");
        const response = await this.client.get(
          `/simple/networks/${network}/token_price/${addresses}`
        );

        Object.assign(
          allPrices,
          response.data.data.attributes.token_prices || {}
        );

        // Small delay between chunks to respect rate limits
        if (chunks.length > 1) {
          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }

      return allPrices;
    } catch (error) {
      logger.error(`Failed to fetch token prices for ${network}:`, error);
      return {};
    }
  }

  /**
   * Get OHLCV data for a pool
   */
  public async getPoolOHLCV(
    network: string,
    poolAddress: string,
    timeframe: "minute" | "hour" | "day" = "hour",
    aggregate = 1,
    beforeTimestamp?: number,
    limit = 100,
    currency = "usd",
    token = "base"
  ): Promise<number[][] | null> {
    try {
      let url = `/networks/${network}/pools/${poolAddress}/ohlcv/${timeframe}`;
      const params = new URLSearchParams({
        aggregate: aggregate.toString(),
        limit: limit.toString(),
        currency,
        token,
      });

      if (beforeTimestamp) {
        params.append("before_timestamp", beforeTimestamp.toString());
      }

      const response = await this.client.get(`${url}?${params}`);
      return response.data.data?.attributes?.ohlcv_list || null;
    } catch (error) {
      logger.error(`Failed to fetch OHLCV for pool ${poolAddress}:`, error);
      return null;
    }
  }

  /**
   * Get recent trades for a pool
   */
  public async getPoolTrades(
    network: string,
    poolAddress: string,
    tradeVolumeInUsdGreaterThan?: number
  ): Promise<GeckoTerminalTrade[]> {
    try {
      let url = `/networks/${network}/pools/${poolAddress}/trades`;
      if (tradeVolumeInUsdGreaterThan) {
        url += `?trade_volume_in_usd_greater_than=${tradeVolumeInUsdGreaterThan}`;
      }

      const response = await this.client.get(url);
      return response.data.data || [];
    } catch (error) {
      logger.error(`Failed to fetch trades for pool ${poolAddress}:`, error);
      return [];
    }
  }

  /**
   * Get pools for a specific token
   */
  public async getTokenPools(
    network: string,
    tokenAddress: string,
    page = 1,
    include?: string[]
  ): Promise<GeckoTerminalPool[]> {
    try {
      let url = `/networks/${network}/tokens/${tokenAddress}/pools?page=${page}`;
      if (include && include.length > 0) {
        url += `&include=${include.join(",")}`;
      }

      const response = await this.client.get(url);
      return response.data.data || [];
    } catch (error) {
      logger.error(`Failed to fetch pools for token ${tokenAddress}:`, error);
      return [];
    }
  }

  /**
   * Convert GeckoTerminal pool data to our enhanced token format
   */
  public poolToEnhancedToken(
    pool: GeckoTerminalPool,
    network: string,
    includedData?: any
  ): EnhancedTokenData {
    const attrs = pool.attributes;
    const basePrice = parseFloat(attrs.base_token_price_usd) || 0;
    const change1h = parseFloat(attrs.price_change_percentage.h1 || "0");
    const change24h = parseFloat(attrs.price_change_percentage.h24 || "0");
    const volume24h = parseFloat(attrs.volume_usd.h24 || "0");
    const marketCap = parseFloat(attrs.market_cap_usd || attrs.fdv_usd || "0");

    // Extract token info from included data if available
    let tokenName = "";
    let tokenSymbol = "";
    // base_token id is "<network>_<address>"; usable even without `included` data
    const baseId = pool.relationships.base_token.data.id;
    let tokenAddress = baseId.startsWith(`${network}_`)
      ? baseId.slice(network.length + 1)
      : "";
    let imageUrl = "";
    let decimals = 18;
    let totalSupply = 0;

    if (includedData && includedData.included) {
      const baseTokenData = includedData.included.find(
        (item: any) => item.id === pool.relationships.base_token.data.id
      );
      if (baseTokenData) {
        tokenName = baseTokenData.attributes.name || "";
        tokenSymbol = baseTokenData.attributes.symbol || "";
        tokenAddress = baseTokenData.attributes.address || "";
        imageUrl = baseTokenData.attributes.image_url || "";
        decimals = baseTokenData.attributes.decimals || 18;
        totalSupply = parseFloat(baseTokenData.attributes.total_supply || "0");
      }
    }

    // If we don't have token data from included, extract from pool name
    if (!tokenSymbol && attrs.name) {
      const parts = attrs.name.split(" / ");
      if (parts.length >= 2 && parts[0]) {
        tokenSymbol = parts[0].replace("$", "");
        tokenName = tokenSymbol;
      }
    }

    // Detect if it's likely a memecoin
    const isMemelike = this.detectMemecoin(tokenSymbol, tokenName, attrs.name);

    return {
      id: `${network}_${tokenAddress || attrs.address}`,
      symbol: tokenSymbol || "UNKNOWN",
      name: tokenName || attrs.name || "Unknown Token",
      current_price: basePrice,
      price_change_1h: change1h,
      price_change_24h: change24h,
      volume_24h: volume24h,
      market_cap: marketCap,
      last_updated: new Date(),

      // Enhanced fields
      network,
      address: tokenAddress || attrs.address,
      fdv_usd: parseFloat(attrs.fdv_usd || "0"),
      decimals,
      pool_address: attrs.address,
      dex_id: pool.relationships.dex.data.id,
      price_change_5m: parseFloat(attrs.price_change_percentage.m5 || "0"),
      price_change_6h: parseFloat(attrs.price_change_percentage.h6 || "0"),
      transactions_24h: attrs.transactions.h24 || undefined,
      reserve_in_usd: parseFloat(attrs.reserve_in_usd || "0"),
      is_trending: true, // Assume trending if from trending endpoint
      is_new: !!attrs.pool_created_at,
      is_memecoin: isMemelike,
      ...(attrs.pool_created_at && {
        pool_created_at: new Date(attrs.pool_created_at),
      }),
      image_url: imageUrl,
      total_supply: totalSupply,
    };
  }

  /**
   * Detect if a token is likely a memecoin based on name patterns
   */
  private detectMemecoin(
    symbol: string,
    name: string,
    poolName: string
  ): boolean {
    const memePatterns = [
      // Common memecoin indicators
      /\b(doge|shib|pepe|wojak|chad|based|moon|rocket|diamond|hodl|ape|monkey|frog)\b/i,
      /\b(meme|coin|token|inu|elon|tesla|mars|safe|baby|mini|micro|nano)\b/i,
      /\$([\w]+)/i, // Dollar sign prefix
      /\b(bonk|bome|wif|brett|book|toshi|popcat|mew|banana|ken|hippo)\b/i,
      /\b(floki|kishu|hokk|leash|bone|treat|akita|samo|cheems)\b/i,
      // Specific meme tokens
      /\b(milady|remilio|pepe|smiley|landwolf|ponke|myro|slerf)\b/i,
    ];

    const textToCheck = `${symbol} ${name} ${poolName}`.toLowerCase();
    return memePatterns.some((pattern) => pattern.test(textToCheck));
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
   * Get comprehensive trending and new tokens across multiple networks
   */
  public async getMultiChainTrendingTokens(
    networks: string[] = [
      "eth",
      "solana",
      "arbitrum",
      "base",
      "polygon_pos",
      "bsc",
    ],
    maxPerNetwork = 10
  ): Promise<EnhancedTokenData[]> {
    const allTokens: EnhancedTokenData[] = [];

    for (const network of networks) {
      try {
        logger.info(`Fetching trending tokens from ${network}...`);

        // Get trending pools
        const trendingPools = await this.getTrendingPools(network, 1, [
          "base_token",
          "quote_token",
          "dex",
        ]);

        // Get new pools
        const newPools = await this.getNewPools(network, 1, [
          "base_token",
          "quote_token",
          "dex",
        ]);

        // Combine and process pools
        const allPools = [
          ...trendingPools.slice(0, maxPerNetwork),
          ...newPools.slice(0, 5),
        ];

        for (const pool of allPools) {
          const token = this.poolToEnhancedToken(pool, network);

          // Filter for interesting tokens (avoid stablecoins, etc.)
          if (this.isInterestingToken(token)) {
            allTokens.push(token);
          }
        }

        // Small delay between networks
        await new Promise((resolve) => setTimeout(resolve, 200));
      } catch (error) {
        logger.error(`Error fetching data from ${network}:`, error);
        continue;
      }
    }

    // Sort by various factors for better targeting
    return this.prioritizeTokens(allTokens);
  }

  /**
   * Filter for interesting tokens (avoid stablecoins, wrapped tokens, etc.)
   */
  private isInterestingToken(token: EnhancedTokenData): boolean {
    // Skip stablecoins (using shared detection)
    if (isLikelyStablecoin(token.symbol, token.name)) {
      return false;
    }

    // Skip wrapped tokens (using shared detection)
    if (isLikelyWrappedToken(token.symbol, token.name) && !token.is_memecoin) {
      return false;
    }

    // Skip if price is too low (likely spam)
    if (token.current_price < 0.000000001) {
      return false;
    }

    // Skip if volume is too low
    if (token.volume_24h < 1000) {
      return false;
    }

    return true;
  }

  /**
   * Prioritize tokens based on various factors
   */
  private prioritizeTokens(tokens: EnhancedTokenData[]): EnhancedTokenData[] {
    return tokens.sort((a, b) => {
      // Priority factors
      let scoreA = 0;
      let scoreB = 0;

      // Memecoins get higher priority
      if (a.is_memecoin) scoreA += 30;
      if (b.is_memecoin) scoreB += 30;

      // New tokens get priority
      if (a.is_new) scoreA += 20;
      if (b.is_new) scoreB += 20;

      // Higher price change gets priority
      scoreA += Math.abs(a.price_change_24h) * 2;
      scoreB += Math.abs(b.price_change_24h) * 2;

      // Higher volume gets priority (normalized)
      scoreA += Math.log10(a.volume_24h + 1) * 5;
      scoreB += Math.log10(b.volume_24h + 1) * 5;

      // Transaction activity
      if (a.transactions_24h) {
        scoreA += (a.transactions_24h.buys + a.transactions_24h.sells) * 0.1;
      }
      if (b.transactions_24h) {
        scoreB += (b.transactions_24h.buys + b.transactions_24h.sells) * 0.1;
      }

          return scoreB - scoreA;
  });
}

/**
 * Get detailed information about a specific pool
 */
public async getPoolInfo(
  network: string,
  poolAddress: string,
  include?: string[]
): Promise<any> {
  try {
    let url = `/networks/${network}/pools/${poolAddress}`;
    if (include && include.length > 0) {
      url += `?include=${include.join(",")}`;
    }

    const response = await this.client.get(url);
    return response.data;
  } catch (error) {
    logger.error(`Failed to fetch pool info for ${network}/${poolAddress}:`, error);
    return null;
  }
}
}

// Singleton instance
export const geckoTerminalAPI = new GeckoTerminalAPI();

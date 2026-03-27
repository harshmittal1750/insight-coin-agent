/**
 * Shared utilities for token-related operations
 * Consolidates network detection, price formatting, and other common token utilities
 */

import { PriceData } from "../types";

/**
 * Network information and display utilities
 */
export const NETWORK_INFO = {
  eth: { name: "Ethereum", emoji: "🟦", displayName: "Ethereum" },
  ethereum: { name: "Ethereum", emoji: "🟦", displayName: "Ethereum" },
  solana: { name: "Solana", emoji: "🟣", displayName: "Solana" },
  sol: { name: "Solana", emoji: "🟣", displayName: "Solana" },
  base: { name: "Base", emoji: "🔵", displayName: "Base" },
  arbitrum: { name: "Arbitrum", emoji: "🔷", displayName: "Arbitrum" },
  polygon_pos: { name: "Polygon", emoji: "🟪", displayName: "Polygon" },
  polygon: { name: "Polygon", emoji: "🟪", displayName: "Polygon" },
  bsc: { name: "BSC", emoji: "🟨", displayName: "BSC" },
  avax: { name: "Avalanche", emoji: "❄️", displayName: "Avalanche" },
  optimism: { name: "Optimism", emoji: "🔴", displayName: "Optimism" },
} as const;

/**
 * Trading platforms and their information
 */
export const TRADING_PLATFORMS = {
  eth: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
  ethereum: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
  solana: { url: "https://jup.ag/", tag: "@JupiterExchange" },
  sol: { url: "https://jup.ag/", tag: "@JupiterExchange" },
  base: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
  arbitrum: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
  polygon_pos: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
  polygon: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
  bsc: { url: "https://pancakeswap.finance/", tag: "@PancakeSwap" },
  avax: { url: "https://app.pangolin.exchange/", tag: "@pangolindex" },
  optimism: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
} as const;

/**
 * Enhanced token data interface for network detection
 */
export interface EnhancedTokenInfo {
  network?: string | undefined;
  address?: string | undefined; // Token contract address (what users need)
  pool_address?: string | undefined; // DEX pool address (for charts/trading)
  dex_id?: string | undefined;
  token_contract?: string | undefined; // Explicit token contract for EVM chains
}

/**
 * Detect network from token ID patterns
 */
export function detectNetworkFromTokenId(tokenId: string): string | null {
  const lowerTokenId = tokenId.toLowerCase();

  if (lowerTokenId.includes("solana_") || lowerTokenId.includes("sol_"))
    return "solana";
  if (lowerTokenId.includes("eth_") || lowerTokenId.includes("ethereum_"))
    return "eth";
  if (lowerTokenId.includes("base_")) return "base";
  if (lowerTokenId.includes("arbitrum_")) return "arbitrum";
  if (lowerTokenId.includes("polygon_")) return "polygon_pos";
  if (lowerTokenId.includes("bsc_")) return "bsc";
  if (lowerTokenId.includes("avax_")) return "avax";
  if (lowerTokenId.includes("optimism_")) return "optimism";

  return null;
}

/**
 * Detect network from token symbol or name patterns
 */
export function detectNetworkFromNameSymbol(
  symbol: string,
  name: string
): string | null {
  const symbolLower = symbol.toLowerCase();
  const nameLower = name.toLowerCase();

  if (symbolLower.includes("sol") || nameLower.includes("solana"))
    return "solana";
  if (symbolLower.includes("eth") || nameLower.includes("ethereum"))
    return "eth";
  if (symbolLower.includes("base") || nameLower.includes("base")) return "base";
  if (symbolLower.includes("arb") || nameLower.includes("arbitrum"))
    return "arbitrum";
  if (symbolLower.includes("matic") || nameLower.includes("polygon"))
    return "polygon_pos";
  if (
    symbolLower.includes("bnb") ||
    nameLower.includes("bsc") ||
    nameLower.includes("binance")
  )
    return "bsc";

  return null;
}

/**
 * Extract contract address from token ID
 */
export function extractContractFromTokenId(tokenId: string): string | null {
  if (tokenId.includes("_")) {
    const parts = tokenId.split("_");
    if (parts.length >= 2 && parts[1]) {
      return parts[1];
    }
  }
  return null;
}

/**
 * Extract token contract address from enhanced token data
 * This tries to get the actual token contract, not the pool address
 */
export async function getTokenContractAddress(
  enhancedInfo: EnhancedTokenInfo,
  tokenSymbol: string
): Promise<string | null> {
  if (!enhancedInfo.network || !enhancedInfo.address) {
    return null;
  }

  const network = enhancedInfo.network.toLowerCase();

  // For EVM chains, we need to get the actual token contract from the pool
  if (isEvmNetwork(network) && enhancedInfo.pool_address) {
    try {
      // Import geckoTerminalAPI to get pool info
      const { geckoTerminalAPI } = await import("../services/market-data");
      const poolInfo = await geckoTerminalAPI.getPoolInfo(
        network,
        enhancedInfo.pool_address
      );

      if (
        poolInfo?.data?.attributes?.base_token_price_usd &&
        poolInfo.data.relationships?.base_token?.data?.id
      ) {
        // Extract token contract from base_token ID
        const baseTokenId = poolInfo.data.relationships.base_token.data.id;
        const tokenContract = extractContractFromTokenId(baseTokenId);
        if (tokenContract) {
          return tokenContract;
        }
      }

      // Fallback: try quote token if base token doesn't match
      if (poolInfo?.data?.relationships?.quote_token?.data?.id) {
        const quoteTokenId = poolInfo.data.relationships.quote_token.data.id;
        const tokenContract = extractContractFromTokenId(quoteTokenId);
        if (tokenContract) {
          return tokenContract;
        }
      }
    } catch (error) {
      console.warn(`Failed to get token contract for ${tokenSymbol}:`, error);
    }
  }

  // For Solana or if we can't get pool info, return the address as-is
  return enhancedInfo.address;
}

/**
 * Check if network is EVM-based
 */
export function isEvmNetwork(network: string): boolean {
  const evmNetworks = [
    "eth",
    "ethereum",
    "base",
    "arbitrum",
    "polygon_pos",
    "polygon",
    "bsc",
    "avax",
    "optimism",
  ];
  return evmNetworks.includes(network.toLowerCase());
}

/**
 * Get comprehensive enhanced token data
 */
export function getEnhancedTokenInfo(
  token: PriceData
): EnhancedTokenInfo | null {
  // First try to extract from token ID
  if (token.id.includes("_")) {
    const parts = token.id.split("_");
    if (parts.length >= 2) {
      const network = parts[0];
      const address = parts[1];

      return {
        network,
        address,
        pool_address: address, // This might be pool address for DEX tokens
        token_contract: undefined, // Will be resolved later for EVM chains
      };
    }
  }

  // Try network detection from name/symbol
  const detectedNetwork = detectNetworkFromNameSymbol(
    token.symbol || "",
    token.name || ""
  );
  if (detectedNetwork) {
    return { network: detectedNetwork };
  }

  // Try network detection from token ID patterns
  const networkFromId = detectNetworkFromTokenId(token.id);
  if (networkFromId) {
    return {
      network: networkFromId,
      address: extractContractFromTokenId(token.id) || undefined,
    };
  }

  return null;
}

/**
 * Get network emoji
 */
export function getNetworkEmoji(network: string): string {
  const networkKey = network.toLowerCase() as keyof typeof NETWORK_INFO;
  return NETWORK_INFO[networkKey]?.emoji || "⚪";
}

/**
 * Get network display name
 */
export function getNetworkDisplayName(network: string): string {
  const networkKey = network.toLowerCase() as keyof typeof NETWORK_INFO;
  return NETWORK_INFO[networkKey]?.displayName || network.toUpperCase();
}

/**
 * Get trading platform info for network
 */
export function getTradingPlatformInfo(
  network: string
): { url: string; tag: string } | null {
  const networkKey = network.toLowerCase() as keyof typeof TRADING_PLATFORMS;
  const platform = TRADING_PLATFORMS[networkKey];
  return platform ? { url: platform.url, tag: platform.tag } : null;
}

/**
 * Format price with appropriate decimal places without scientific notation
 */
export function formatPrice(price: number): string {
  if (price >= 1000) {
    return price.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  } else if (price >= 1) {
    return price.toFixed(4);
  } else if (price >= 0.01) {
    return price.toFixed(6);
  } else if (price >= 0.001) {
    return price.toFixed(8);
  } else if (price >= 0.0001) {
    return price.toFixed(10);
  } else if (price >= 0.00001) {
    return price.toFixed(12);
  } else {
    // For extremely small prices, show more decimal places
    const str = price.toFixed(15);
    // Remove trailing zeros
    return parseFloat(str).toString();
  }
}

/**
 * Format market cap in readable format
 */
export function formatMarketCap(marketCap: number): string {
  if (marketCap >= 1_000_000_000) {
    return `$${(marketCap / 1_000_000_000).toFixed(1)}B`;
  } else if (marketCap >= 1_000_000) {
    return `$${(marketCap / 1_000_000).toFixed(1)}M`;
  } else if (marketCap >= 1_000) {
    return `$${(marketCap / 1_000).toFixed(1)}K`;
  } else {
    return `$${marketCap.toFixed(0)}`;
  }
}

/**
 * Shorten address for display
 */
export function shortenAddress(
  address: string,
  useFullAddress: boolean = false
): string {
  if (useFullAddress || address.length <= 12) return address;
  return `${address.slice(0, 7)}...${address.slice(-5)}`;
}

/**
 * Check if token is likely a memecoin based on name patterns
 */
export function isLikelyMemecoin(symbol: string, name: string): boolean {
  const memePatterns = [
    /\b(doge|shib|pepe|wojak|chad|based|moon|rocket|diamond|hodl|ape|monkey|frog)\b/i,
    /\b(meme|coin|token|inu|elon|tesla|mars|safe|baby|mini|micro|nano)\b/i,
    /\$([\w]+)/i, // Dollar sign prefix
    /\b(bonk|bome|wif|brett|book|toshi|popcat|mew|banana|ken|hippo)\b/i,
    /\b(floki|kishu|hokk|leash|bone|treat|akita|samo|cheems)\b/i,
    /\b(milady|remilio|smiley|landwolf|ponke|myro|slerf)\b/i,
  ];

  const textToCheck = `${symbol} ${name}`.toLowerCase();
  return memePatterns.some((pattern) => pattern.test(textToCheck));
}

/**
 * Known stablecoin symbols for detection
 */
const STABLECOIN_SYMBOLS = new Set([
  "USDT", "USDC", "DAI", "FDUSD", "BUSD", "TUSD", "USDP", "GUSD",
  "FRAX", "LUSD", "SUSD", "MIM", "USDD", "CRVUSD", "GHO", "PYUSD",
  "EURC", "EURT", "EURS", "XSGD", "BIDR", "IDRT", "BRZ", "TRYB",
  "UST", "USTC", "USDN", "FEI", "TRIBE", "IRON", "FLEXUSD",
  "USDX", "CUSD", "MUSD", "DOLA", "ALUSD", "OUSD", "ZUSD",
  "HUSD", "USDK", "USDJ", "RSV", "PAX", "USR", "USD0",
  "USDS", "USDE", "USDZ", "XUSD", "RUSD", "DUSD",
]);

/**
 * Check if token is likely a stablecoin based on symbol and name patterns
 */
export function isLikelyStablecoin(symbol: string, name: string): boolean {
  const upperSymbol = symbol.toUpperCase();

  // Check known stablecoin symbols
  if (STABLECOIN_SYMBOLS.has(upperSymbol)) return true;

  // Check name patterns
  const stablePatterns = [
    /\bstable\s*coin\b/i,
    /\busd\b/i,
    /\bdollar\b/i,
    /\bpeg(ged)?\b/i,
    /\bstable\s*(asset|token|currency)\b/i,
    /\b(tether|circle)\b/i,
  ];

  // Check symbol patterns (starts with USD, ends with USD, etc.)
  const symbolPatterns = [
    /^USD/i,  // USDT, USDC, USDD, etc.
    /USD$/i,  // BUSD, TUSD, GUSD, etc.
    /^EUR/i,  // EURC, EURT, etc.
  ];

  if (symbolPatterns.some((p) => p.test(upperSymbol))) return true;
  if (stablePatterns.some((p) => p.test(name))) return true;

  return false;
}

/**
 * Known wrapped token symbols
 */
const WRAPPED_TOKEN_SYMBOLS = new Set([
  "WETH", "WBTC", "WBNB", "WSOL", "WAVAX", "WMATIC", "WFTM",
  "WONE", "WCELO", "WKLAY", "WGLMR", "WMOVR", "WROSE", "WXDAI",
  "WFIL", "WHBAR", "WCRO", "WTRX",
]);

/**
 * Check if token is likely a wrapped version of another asset
 */
export function isLikelyWrappedToken(symbol: string, name: string): boolean {
  const upperSymbol = symbol.toUpperCase();

  if (WRAPPED_TOKEN_SYMBOLS.has(upperSymbol)) return true;

  // Check symbol pattern: starts with W followed by known base asset
  const wrappedPattern = /^W(ETH|BTC|BNB|SOL|AVAX|MATIC|FTM|ONE|CELO|KLAY|GLMR|MOVR|ROSE|XDA|FIL|HBAR|CRO|TRX)$/i;
  if (wrappedPattern.test(upperSymbol)) return true;

  // Check name for "Wrapped"
  if (/\bwrapped\b/i.test(name)) return true;

  return false;
}

/**
 * Known liquid staking token symbols
 */
const LST_SYMBOLS = new Set([
  // Ethereum LSTs
  "STETH", "RETH", "CBETH", "WSTETH", "METH", "SWETH", "FRXETH",
  "SFRXETH", "ANKRETH", "OSETH", "OETH", "ETHX", "INST",
  // Solana LSTs
  "MSOL", "JITOSOL", "BSOL", "STSOL", "SCNSOL", "JUPSOL", "VSOL",
  "LAINE", "DAOSOL", "HUBSOL",
  // Other chain LSTs
  "SMATIC", "STMATIC", "SBNB", "ANKRBNB", "SAVAX", "STKSOL",
]);

/**
 * Check if token is a liquid staking token (LST)
 */
export function isLikelyLST(symbol: string, name: string): boolean {
  const upperSymbol = symbol.toUpperCase();

  if (LST_SYMBOLS.has(upperSymbol)) return true;

  // Check name patterns
  const lstPatterns = [
    /\bliquid\s*stak/i,
    /\bstaked\s*(eth|sol|bnb|avax|matic|atom)/i,
  ];

  if (lstPatterns.some((p) => p.test(name))) return true;

  return false;
}

/**
 * Get the token age in days from pool_created_at, or null if unknown
 */
export function getTokenAgeDays(poolCreatedAt?: Date): number | null {
  if (!poolCreatedAt) return null;
  const ageMs = Date.now() - new Date(poolCreatedAt).getTime();
  return ageMs / (1000 * 60 * 60 * 24);
}

/**
 * Get quality score for token based on various factors
 */
export function getTokenQualityScore(
  token: PriceData,
  enhancedInfo?: EnhancedTokenInfo
): number {
  let score = 0;

  // Market cap scoring (higher is better but not too high)
  if (token.market_cap > 1_000_000 && token.market_cap < 100_000_000) {
    score += 30; // Sweet spot for potential gems
  } else if (
    token.market_cap >= 100_000_000 &&
    token.market_cap < 1_000_000_000
  ) {
    score += 20; // Established but room to grow
  } else if (token.market_cap >= 1_000_000_000) {
    score += 10; // Large cap, less explosive potential
  }

  // Volume scoring
  const volumeToMarketCapRatio = token.volume_24h / token.market_cap;
  if (volumeToMarketCapRatio > 0.1) {
    score += 20; // High activity
  } else if (volumeToMarketCapRatio > 0.05) {
    score += 15; // Good activity
  } else if (volumeToMarketCapRatio > 0.01) {
    score += 10; // Moderate activity
  }

  // Price change scoring (absolute value for movement)
  const absChange = Math.abs(token.price_change_24h);
  if (absChange > 20) {
    score += 25; // High volatility
  } else if (absChange > 10) {
    score += 20; // Good movement
  } else if (absChange > 5) {
    score += 15; // Moderate movement
  }

  // Network bonus (some networks are more interesting)
  if (enhancedInfo?.network) {
    const network = enhancedInfo.network.toLowerCase();
    if (network === "solana" || network === "base") {
      score += 15; // Hot networks
    } else if (network === "eth" || network === "arbitrum") {
      score += 10; // Established networks
    }
  }

  // Memecoin bonus (users love memecoins)
  if (isLikelyMemecoin(token.symbol, token.name)) {
    score += 20;
  }

  return score;
}

/**
 * Filter and prioritize tokens for quality tweets
 */
export function prioritizeTokensForTweets(tokens: PriceData[]): PriceData[] {
  return tokens
    .map((token) => ({
      token,
      enhancedInfo: getEnhancedTokenInfo(token),
      qualityScore: 0,
    }))
    .map((item) => ({
      ...item,
      qualityScore: getTokenQualityScore(
        item.token,
        item.enhancedInfo || undefined
      ),
    }))
    .sort((a, b) => b.qualityScore - a.qualityScore)
    .map((item) => item.token);
}

/**
 * Surge type thresholds for classification
 */
const SURGE_THRESHOLDS = {
  down: {
    sharp: 10, // >= 10% drop
    moderate: 4, // > 4% drop
  },
  up: {
    extreme: 30, // > 30% pump
    high: 10, // >= 10% pump
  },
} as const;

/**
 * Surge alert messages
 */
const SURGE_ALERTS = {
  down: {
    sharp: "SHARP DROP ALERT!",
    moderate: "DROP ALERT",
    default: "DROP ALERT",
  },
  up: {
    extreme: "GREAT SURGE DETECTED",
    high: "SURGE DETECTED!",
    default: "SURGE DETECTED",
  },
  stablecoin_down: {
    sharp: "STABLECOIN DEPEG ALERT!!",
    moderate: "STABLECOIN DEPEG ALERT",
    default: "STABLECOIN DEPEG",
  },
} as const;

/**
 * Get detailed surge type description based on percentage and direction
 * Provides contextual alert messages based on the magnitude of price movement
 *
 * @param percent - Percentage change as string or number
 * @param direction - Direction of surge ("up" or "down")
 * @returns Descriptive alert type string
 *
 * @example
 * getSurgeTypeDetailed("15.5", "up") // Returns "SURGE DETECTED!"
 * getSurgeTypeDetailed("35", "up")   // Returns "GREAT SURGE DETECTED"
 * getSurgeTypeDetailed("12", "down") // Returns "SHARP DROP ALERT!"
 */
export function getSurgeTypeDetailed(
  percent: string | number,
  direction: "up" | "down",
  isStablecoin: boolean = false
): string {
  const percentValue = Math.abs(
    typeof percent === "string" ? parseFloat(percent) : percent
  );

  // Handle invalid input
  if (isNaN(percentValue)) {
    return direction === "down"
      ? SURGE_ALERTS.down.default
      : SURGE_ALERTS.up.default;
  }

  // Stablecoin drops get special depeg alerts
  if (isStablecoin && direction === "down") {
    if (percentValue >= SURGE_THRESHOLDS.down.sharp) {
      return SURGE_ALERTS.stablecoin_down.sharp;
    } else if (percentValue > SURGE_THRESHOLDS.down.moderate) {
      return SURGE_ALERTS.stablecoin_down.moderate;
    }
    return SURGE_ALERTS.stablecoin_down.default;
  }

  if (direction === "down") {
    if (percentValue >= SURGE_THRESHOLDS.down.sharp) {
      return SURGE_ALERTS.down.sharp;
    } else if (percentValue > SURGE_THRESHOLDS.down.moderate) {
      return SURGE_ALERTS.down.moderate;
    }
    return SURGE_ALERTS.down.default;
  } else {
    if (percentValue > SURGE_THRESHOLDS.up.extreme) {
      return SURGE_ALERTS.up.extreme;
    } else if (percentValue >= SURGE_THRESHOLDS.up.high) {
      return SURGE_ALERTS.up.high;
    }
    return SURGE_ALERTS.up.default;
  }
}

// ─── Phase 3: Dynamic Hashtags & Engagement ───

/**
 * Token category mapping for hashtags
 */
const TOKEN_CATEGORIES: Record<string, string> = {
  // DeFi
  UNI: "#DeFi", AAVE: "#DeFi", MKR: "#DeFi", CRV: "#DeFi", COMP: "#DeFi",
  SNX: "#DeFi", SUSHI: "#DeFi", YFI: "#DeFi", "1INCH": "#DeFi", BAL: "#DeFi",
  DYDX: "#DeFi", GMX: "#DeFi", PENDLE: "#DeFi", CAKE: "#DeFi", JUP: "#DeFi",
  RAY: "#DeFi", ORCA: "#DeFi",
  // Gaming
  AXS: "#GameFi", SAND: "#GameFi", MANA: "#GameFi", GALA: "#GameFi",
  ILV: "#GameFi", IMX: "#GameFi", RONIN: "#GameFi", BEAM: "#GameFi",
  PRIME: "#GameFi", PIXEL: "#GameFi",
  // AI
  FET: "#AI", AGIX: "#AI", OCEAN: "#AI", RNDR: "#AI", TAO: "#AI",
  ARKM: "#AI", WLD: "#AI", AKT: "#AI", AIOZ: "#AI", NEAR: "#AI",
  // L1
  SOL: "#L1", AVAX: "#L1", ADA: "#L1", DOT: "#L1", ATOM: "#L1",
  SUI: "#L1", APT: "#L1", SEI: "#L1", TIA: "#L1", INJ: "#L1",
  HBAR: "#L1", ALGO: "#L1", FTM: "#L1", EGLD: "#L1",
  // L2
  ARB: "#L2", OP: "#L2", MATIC: "#L2", STRK: "#L2", ZK: "#L2",
  SCROLL: "#L2", MANTA: "#L2", METIS: "#L2", BOBA: "#L2",
  // RWA
  ONDO: "#RWA", CPOOL: "#RWA", TRU: "#RWA", MAPLE: "#RWA",
  // Infrastructure
  LINK: "#Infra", GRT: "#Infra", FIL: "#Infra", AR: "#Infra",
  PYTH: "#Infra", API3: "#Infra", BAND: "#Infra",
};

/**
 * Movement context hashtags with rotation
 */
const MOVEMENT_HASHTAGS = {
  up_extreme: ["#Moonshot", "#Parabolic", "#ToTheMoon"],
  up_high: ["#Rally", "#Breakout", "#Bullish"],
  up_moderate: ["#Pump", "#GreenCandle", "#Bullish"],
  down_extreme: ["#Crash", "#Capitulation", "#MassiveDrop"],
  down_high: ["#Selloff", "#BearishDrop", "#RedAlert"],
  down_moderate: ["#Dip", "#BuyTheDip", "#Correction"],
};

// Module-level counter for hashtag rotation
let hashtagRotationCounter = 0;

/**
 * Get a category hashtag for a token
 */
export function getTokenCategoryHashtag(symbol: string): string {
  return TOKEN_CATEGORIES[symbol.toUpperCase()] || "#Crypto";
}

/**
 * Generate dynamic, varied hashtags for a surge alert
 */
export function generateDynamicHashtags(
  token: PriceData,
  direction: "up" | "down",
  percentage: number,
  significance: "low" | "medium" | "high",
  isStablecoin: boolean,
  isMemecoin: boolean,
  network?: string
): string[] {
  hashtagRotationCounter++;
  const absPercent = Math.abs(percentage);

  const hashtags: string[] = [];

  // 1. Always include token symbol
  hashtags.push("#" + token.symbol);

  // 2. Category hashtag
  if (isStablecoin) {
    hashtags.push("#Stablecoin");
  } else if (isMemecoin) {
    hashtags.push("#Memecoin");
  } else {
    hashtags.push(getTokenCategoryHashtag(token.symbol));
  }

  // 3. Movement context (rotated)
  if (isStablecoin && direction === "down") {
    hashtags.push("#Depeg");
  } else {
    let movementKey: keyof typeof MOVEMENT_HASHTAGS;
    if (direction === "up") {
      movementKey = absPercent > 30 ? "up_extreme" : absPercent > 10 ? "up_high" : "up_moderate";
    } else {
      movementKey = absPercent > 30 ? "down_extreme" : absPercent > 10 ? "down_high" : "down_moderate";
    }
    const options = MOVEMENT_HASHTAGS[movementKey];
    hashtags.push(options[hashtagRotationCounter % options.length]!);
  }

  // 4. Network hashtag (on alternating cycles for variety)
  if (network && hashtagRotationCounter % 2 === 0) {
    const networkName = getNetworkDisplayName(network);
    if (networkName) {
      hashtags.push("#" + networkName);
    }
  }

  // 5. Significance bonus
  if (significance === "high") {
    hashtags.push("#RareGem");
  }

  // Max 5 hashtags for Twitter
  return hashtags.slice(0, 5);
}

/**
 * Engagement hooks — rotate through CTAs every few tweets
 */
const ENGAGEMENT_HOOKS = [
  "\nWhat's your target?",
  "\nBullish or bearish?",
  "\nAre you in?",
  "\nReply with your PT",
];

let engagementCounter = 0;

/**
 * Get an engagement hook (returns one every 3rd call, empty otherwise)
 */
export function getEngagementHook(): string {
  engagementCounter++;
  if (engagementCounter % 3 === 0) {
    const idx = Math.floor(engagementCounter / 3) % ENGAGEMENT_HOOKS.length;
    return ENGAGEMENT_HOOKS[idx] ?? "";
  }
  return "";
}

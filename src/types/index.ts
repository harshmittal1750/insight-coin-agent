// Core data types for the crypto surge detection bot

export interface PriceData {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  price_change_1h: number;
  price_change_24h: number;
  price_change_7d?: number; // Optional 7-day change for weekly analysis
  price_change_5m?: number; // 5-minute change from GeckoTerminal
  price_change_6h?: number; // 6-hour change from GeckoTerminal
  volume_24h: number;
  market_cap: number;
  last_updated: Date;
  pool_created_at?: Date; // Pool/token creation date for age filtering
  network?: string; // Network/chain the token is on
}

// Nansen smart money flow data from flow-intelligence endpoint
export interface NansenFlowIntelligence {
  smartTraderNetFlowUsd: number;
  whaleNetFlowUsd: number;
  fundNetFlowUsd: number;
  freshWalletsNetFlowUsd: number;
  totalSmartMoneyNetFlowUsd: number;
}

// Enriched smart money data attached to a surge
export interface NansenSmartMoneyData {
  flowIntelligence: NansenFlowIntelligence | null;
  signal: "accumulating" | "distributing" | "neutral";
  signalConfidence: number;
  summary: string;
  fetchedAt: Date;
}

export interface SurgeDetection {
  token: PriceData;
  surgePercentage: number;
  timeframe: "5min" | "1hour" | "6hour";
  volumeIncrease: number;
  timestamp: Date;
  significance: "low" | "medium" | "high";
  direction: "up" | "down"; // New field to indicate price direction
  smartMoney?: NansenSmartMoneyData; // Nansen smart money enrichment
}

// Base interface for all features
export interface BaseFeature {
  id: string;
  name: string;
  type: FeatureType;
  timestamp: Date;
  significance: "low" | "medium" | "high";
  token?: PriceData; // Optional, some features might not be token-specific
}

// Feature types
export type FeatureType =
  | "price_surge"
  | "volume_spike"
  | "market_trend"
  | "whale_alert"
  | "social_sentiment"
  | "technical_pattern"
  | "news_impact";

// Specific feature interfaces extending BaseFeature
export interface PriceSurgeFeature extends BaseFeature {
  type: "price_surge";
  token: PriceData;
  surgePercentage: number;
  direction: "up" | "down";
  timeframe: "5min" | "1hour" | "6hour";
  volumeIncrease: number;
}

export interface VolumeSpikeFeature extends BaseFeature {
  type: "volume_spike";
  token: PriceData;
  volumeIncreasePercentage: number;
  averageVolume: number;
  currentVolume: number;
}

export interface MarketTrendFeature extends BaseFeature {
  type: "market_trend";
  trendType: "bull_run" | "bear_market" | "sideways" | "volatility_spike";
  affectedTokens: PriceData[];
  marketCapChange: number;
  duration: string;
}

export interface WhaleAlertFeature extends BaseFeature {
  type: "whale_alert";
  token: PriceData;
  transactionAmount: number;
  transactionType: "buy" | "sell" | "transfer";
  walletAddress?: string;
}

export interface SocialSentimentFeature extends BaseFeature {
  type: "social_sentiment";
  token: PriceData;
  sentimentScore: number; // -1 to 1
  mentionsIncrease: number;
  platforms: string[];
}

export interface TechnicalPatternFeature extends BaseFeature {
  type: "technical_pattern";
  token: PriceData;
  patternType: "breakout" | "support_bounce" | "resistance_break" | "reversal";
  confidence: number;
}

export interface NewsImpactFeature extends BaseFeature {
  type: "news_impact";
  token?: PriceData;
  newsType:
    | "partnership"
    | "regulation"
    | "adoption"
    | "controversy"
    | "upgrade";
  impact: "positive" | "negative" | "neutral";
  relatedTokens: PriceData[];
}

// Airdrop news types (Tree of Alpha API)
export interface AirdropNewsItem {
  title: string;
  source: string;
  url: string;
  time: number;
  symbols?: string[];
  en?: string;
  _id: string;
  suggestions: AirdropNewsSuggestion[];
  icon?: string;
  image?: string;
}

export interface AirdropNewsSuggestion {
  found: string[];
  coin: string;
  symbols: { exchange: string; symbol: string }[];
}

// Union type for all features
export type Feature =
  | PriceSurgeFeature
  | VolumeSpikeFeature
  | MarketTrendFeature
  | WhaleAlertFeature
  | SocialSentimentFeature
  | TechnicalPatternFeature
  | NewsImpactFeature;

export interface AIAnalysis {
  summary: string;
  potentialReasons: string[];
  sentiment: "bullish" | "bearish" | "neutral";
  riskLevel: "low" | "medium" | "high";
  keyTakeaways: string[];
  confidence: number; // 0-1
}

export interface TweetData {
  content: string;
  hashtags: string[];
  characterCount: number;
  surge: SurgeDetection;
  analysis: AIAnalysis;
}

export interface TweetPreview {
  content: string;
  surge: SurgeDetection;
  analysis: AIAnalysis;
  statCardPath?: string;
  characterCount: number;
  timestamp: Date;
}

export interface ProcessedSurge {
  tokenSymbol: string;
  timestamp: Date;
  surgePercentage: number;
  tweetId: string | undefined;
  direction?: "up" | "down" | undefined;
  uniqueId?: string | undefined; // For preventing exact duplicates
  network?: string; // Chain/network for cascade prevention
  tokenType?: "memecoin" | "stablecoin" | "lst" | "regular"; // Token category for cascade prevention
}

// Feature scheduling configuration
export interface FeatureSchedule {
  enabled: boolean;
  hours: number[]; // Hours of the day to run this feature (0-23)
  maxPerDay: number;
  priority: number; // 1-10, higher = more priority
}

export interface FeatureConfig {
  price_surge: FeatureSchedule & {
    positiveThreshold5Min: number;
    positiveThreshold1Hour: number;
    positiveThreshold6Hour: number;
    negativeThreshold5Min: number;
    negativeThreshold1Hour: number;
    negativeThreshold6Hour: number;
    volumeThresholdMultiplier: number;
  };
  volume_spike: FeatureSchedule & {
    threshold: number; // e.g., 300% increase
    minimumVolume: number;
  };
  market_trend: FeatureSchedule & {
    marketCapThreshold: number;
    minimumTokens: number;
  };
  whale_alert: FeatureSchedule & {
    minimumAmount: number; // USD
    trackedTokens: string[];
  };
  social_sentiment: FeatureSchedule & {
    sentimentThreshold: number;
    mentionsThreshold: number;
  };
  technical_pattern: FeatureSchedule & {
    confidenceThreshold: number;
  };
  news_impact: FeatureSchedule & {
    impactThreshold: string;
  };
}

export interface Config {
  crypto: {
    apiUrl: string;
    apiKey: string | undefined;
  };
  etherscan: {
    apiKey: string | undefined;
  };
  openai: {
    apiKey: string;
    model: string;
  };
  twitter: {
    consumerKey: string;
    consumerSecret: string;
    accessToken: string;
    accessSecret: string;
  };
  telegram: {
    botToken: string;
    channelId: string;
    enabled: boolean;
  };
  mongodb: {
    uri: string;
    enabled: boolean;
  };
  referral: {
    enabled: boolean;
    platform: string;
    username: string;
    link: string;
  };
  surgeDetection: {
    duplicatePreventionHours: number;
  };
  bot: {
    checkIntervalMinutes: number;
    maxTweetsPerHour: number;
    logLevel: string;
    airdropNewsEnabled: boolean;
  };
  nansen: {
    enabled: boolean;
    cliPath: string;
    timeoutMs: number;
    enrichHighSignificanceOnly: boolean;
  };
  features: FeatureConfig;
}

// Feature analysis interface
export interface FeatureAnalysis {
  summary: string;
  potentialReasons: string[];
  sentiment: "bullish" | "bearish" | "neutral";
  riskLevel: "low" | "medium" | "high";
  keyTakeaways: string[];
  confidence: number; // 0-1
  featureSpecific?: any; // Additional feature-specific analysis data
}

// Processed feature tracking
export interface ProcessedFeature {
  featureId: string;
  featureType: FeatureType;
  tokenSymbol: string | undefined;
  timestamp: Date;
  tweetId: string | undefined;
  significance: "low" | "medium" | "high";
}

export interface BotState {
  processedSurges: ProcessedSurge[];
  processedFeatures: ProcessedFeature[]; // New field for tracking all features
  lastRunTimestamp: Date;
  tweetsToday: number; // Renamed for clarity - tracks daily tweets
  dailyResetTimestamp: Date; // Single daily reset timestamp
  featureCountsToday: Record<FeatureType, number>; // Track daily feature counts
  tweetsThisHour: number; // Track hourly tweets
  hourlyResetTimestamp: Date; // Hourly reset timestamp
  postedAirdropIds: string[]; // Track posted airdrop news IDs to prevent duplicates
  lastDepegAlerts: Record<string, number>; // stablecoin id -> last alert timestamp (ms)
  depegAlertCounts: Record<string, number>; // stablecoin id -> consecutive alert count
  volumeHistory: Record<string, number[]>; // token id -> rolling volume readings
  lastVolumeSpikeAlerts: Record<string, number>; // token id -> last alert timestamp (ms)
  recentMarketMoves: Array<{ // Track correlated market-wide moves
    timestamp: number;
    direction: "up" | "down";
    leaderSymbol: string;
    correlatedSymbols: string[];
  }>;
}

// Stablecoin depeg alert data
export interface DepegAlert {
  symbol: string;
  name: string;
  coinId: string;
  currentPrice: number;
  deviationPercent: number; // e.g., -0.7 means 0.7% below peg
  direction: "above" | "below";
}

// Volume spike alert data
export interface VolumeSpikeAlert {
  token: PriceData;
  currentVolume: number;
  averageVolume: number;
  spikeMultiplier: number; // e.g., 3.5 means 3.5x average
  priceChange24h: number;
}

// API Response types
export interface CoinGeckoResponse {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  price_change_percentage_1h_in_currency: number;
  price_change_percentage_24h_in_currency: number;
  price_change_percentage_7d_in_currency?: number;
  total_volume: number;
  market_cap: number;
  last_updated: string;
}

export interface OpenAIPromptData {
  tokenSymbol: string;
  currentPrice: number;
  surgePercentage: number;
  timeframe: string;
  volumeIncrease: number;
  marketCap: number;
}

// Error types
export class CryptoAPIError extends Error {
  constructor(
    message: string,
    public statusCode?: number
  ) {
    super(message);
    this.name = "CryptoAPIError";
  }
}

export class TwitterAPIError extends Error {
  constructor(
    message: string,
    public statusCode?: number
  ) {
    super(message);
    this.name = "TwitterAPIError";
  }
}

export class TelegramAPIError extends Error {
  constructor(
    message: string,
    public statusCode?: number
  ) {
    super(message);
    this.name = "TelegramAPIError";
  }
}

export class OpenAIAPIError extends Error {
  constructor(
    message: string,
    public statusCode?: number
  ) {
    super(message);
    this.name = "OpenAIAPIError";
  }
}

export class NansenCLIError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NansenCLIError";
  }
}

// MongoDB Database Types
export interface PostRecord {
  _id?: string;
  postType: "surge" | "feature" | "weekly_hot" | "volatile_tokens" | "manual";
  platform: "twitter" | "telegram" | "both";
  
  // Post identifiers
  twitterId?: string;
  telegramMessageId?: number;
  
  // Token information
  tokenSymbol: string;
  tokenName: string;
  tokenId?: string;
  
  // Market data at time of post
  price: number;
  marketCap: number;
  volume24h: number;
  priceChange1h?: number;
  priceChange24h?: number;
  priceChange7d?: number;
  
  // Surge/Feature specific data
  surgePercentage?: number;
  surgeDirection?: "up" | "down";
  timeframe?: string;
  significance: "low" | "medium" | "high";
  featureType?: FeatureType;
  
  // Network and contract info
  network?: string;
  contractAddress?: string;
  
  // Content
  content: string;
  analysis?: {
    summary: string;
    keyPoints: string[];
    riskLevel?: string;
    sentiment?: string;
  };
  
  // Media
  hasImage: boolean;
  imagePath?: string;
  
  // Metadata
  timestamp: Date;
  postedAt: Date;
  
  // Engagement tracking (can be updated later)
  engagement?: {
    twitterLikes?: number;
    twitterRetweets?: number;
    twitterReplies?: number;
    telegramViews?: number;
    lastUpdated?: Date;
  };
  
  // Status
  status: "posted" | "failed" | "deleted";
  error?: string;
}

export interface AnalyticsRecord {
  _id?: string;
  date: Date;
  
  // Daily stats
  totalPosts: number;
  surgesPosts: number;
  featurePosts: number;
  weeklyHotPosts: number;
  
  // Platform breakdown
  twitterPosts: number;
  telegramPosts: number;
  bothPlatforms: number;
  
  // Performance
  avgSurgePercentage: number;
  topPerformingToken?: {
    symbol: string;
    surgePercentage: number;
  };
  
  // Token diversity
  uniqueTokens: number;
  topNetworks: Array<{
    network: string;
    count: number;
  }>;
  
  // Engagement (if available)
  totalEngagement?: {
    likes: number;
    retweets: number;
    replies: number;
  };
}

export interface TokenHistoryRecord {
  _id?: string;
  tokenSymbol: string;
  tokenName: string;
  tokenId: string;
  
  // Historical posts
  posts: Array<{
    postId: string;
    timestamp: Date;
    surgePercentage?: number;
    price: number;
    marketCap: number;
  }>;
  
  // Aggregated stats
  totalPosts: number;
  firstPosted: Date;
  lastPosted: Date;
  avgSurgePercentage: number;
  maxSurgePercentage: number;
  
  // Performance tracking
  priceAtFirstPost?: number;
  priceAtLastPost?: number;
  priceChangeOverall?: number;
}

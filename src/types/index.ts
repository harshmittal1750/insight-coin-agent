// Core data types for the crypto surge detection bot

export interface CryptoPrice {
  symbol: string;
  name: string;
  current_price: number;
  price_change_percentage_1h_in_currency?: number;
  price_change_percentage_24h_in_currency?: number;
  total_volume: number;
  market_cap: number;
  last_updated: string;
}

export interface PriceData {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  price_change_1h: number;
  price_change_24h: number;
  volume_24h: number;
  market_cap: number;
  last_updated: Date;
}

export interface SurgeDetection {
  token: PriceData;
  surgePercentage: number;
  timeframe: "10min" | "30min" | "1hour";
  volumeIncrease: number;
  timestamp: Date;
  significance: "low" | "medium" | "high";
}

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

export interface ProcessedSurge {
  tokenSymbol: string;
  timestamp: Date;
  surgePercentage: number;
  tweetId: string | undefined;
}

export interface Config {
  crypto: {
    apiUrl: string;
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
  surgeDetection: {
    threshold10Min: number;
    threshold30Min: number;
    threshold1Hour: number;
    volumeThresholdMultiplier: number;
    duplicatePreventionHours: number;
  };
  bot: {
    checkIntervalMinutes: number;
    maxTweetsPerHour: number;
    logLevel: string;
  };
}

export interface BotState {
  processedSurges: ProcessedSurge[];
  lastRunTimestamp: Date;
  tweetsThisHour: number;
  hourlyResetTimestamp: Date;
}

// API Response types
export interface CoinGeckoResponse {
  id: string;
  symbol: string;
  name: string;
  current_price: number;
  price_change_percentage_1h_in_currency: number;
  price_change_percentage_24h_in_currency: number;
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
  constructor(message: string, public statusCode?: number) {
    super(message);
    this.name = "CryptoAPIError";
  }
}

export class TwitterAPIError extends Error {
  constructor(message: string, public statusCode?: number) {
    super(message);
    this.name = "TwitterAPIError";
  }
}

export class OpenAIAPIError extends Error {
  constructor(message: string, public statusCode?: number) {
    super(message);
    this.name = "OpenAIAPIError";
  }
}

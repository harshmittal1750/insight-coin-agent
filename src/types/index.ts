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

export interface AIAnalysis {
  summary: string;
  potentialReasons: string[];
  sentiment: "bullish" | "bearish" | "neutral";
  riskLevel: "low" | "medium" | "high";
  keyTakeaways: string[];
  confidence: number; // 0-1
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

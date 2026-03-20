import * as dotenv from "dotenv";
import { Config, FeatureConfig, FeatureType } from "../types";

// Load environment variables
dotenv.config();

export class ConfigManager {
  private static instance: ConfigManager;
  private config: Config;

  private constructor() {
    this.config = this.loadConfig();
    this.validateConfig();
  }

  public static getInstance(): ConfigManager {
    if (!ConfigManager.instance) {
      ConfigManager.instance = new ConfigManager();
    }
    return ConfigManager.instance;
  }

  public getConfig(): Config {
    return this.config;
  }

  private loadConfig(): Config {
    return {
      crypto: {
        apiUrl:
          process.env.CRYPTO_API_URL || "https://api.coingecko.com/api/v3",
        apiKey: process.env.CRYPTO_API_KEY,
      },
      etherscan: {
        apiKey: process.env.ETHERSCAN_API_KEY,
      },
      openai: {
        apiKey: process.env.OPENAI_API_KEY || "",
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      },
      twitter: {
        consumerKey: process.env.TWITTER_CONSUMER_KEY || "",
        consumerSecret: process.env.TWITTER_CONSUMER_SECRET || "",
        accessToken: process.env.TWITTER_ACCESS_TOKEN || "",
        accessSecret: process.env.TWITTER_ACCESS_SECRET || "",
      },
      telegram: {
        botToken: process.env.TELEGRAM_BOT_TOKEN || "",
        channelId: process.env.TELEGRAM_CHANNEL_ID || "",
        enabled: process.env.TELEGRAM_ENABLED === "true",
      },
      mongodb: {
        uri: process.env.MONGODB_URI || "",
        enabled: process.env.MONGODB_ENABLED === "true",
      },
      referral: {
        enabled: process.env.REFERRAL_ENABLED === "true",
        platform: process.env.REFERRAL_PLATFORM || "Lighter",
        username: process.env.REFERRAL_USERNAME || "@Lighter_xyz",
        link:
          process.env.REFERRAL_LINK ||
          "http://app.lighter.xyz/?referral=52369DSE",
      },
      surgeDetection: {
        duplicatePreventionHours: parseInt(
          process.env.DUPLICATE_PREVENTION_HOURS || "2",
        ),
      },
      bot: {
        checkIntervalMinutes: parseInt(
          process.env.CHECK_INTERVAL_MINUTES || "10",
        ),
        maxTweetsPerHour: parseInt(process.env.MAX_TWEETS_PER_HOUR || "1"),
        logLevel: process.env.LOG_LEVEL || "info",
        airdropNewsEnabled: process.env.AIRDROP_NEWS_ENABLED !== "false",
      },
      nansen: {
        enabled: process.env.NANSEN_ENRICHMENT_ENABLED === "true",
        cliPath: process.env.NANSEN_CLI_PATH || "nansen",
        timeoutMs: parseInt(process.env.NANSEN_TIMEOUT_MS || "15000"),
        enrichHighSignificanceOnly:
          process.env.NANSEN_HIGH_SIGNIFICANCE_ONLY !== "false",
      },
      features: this.loadFeatureConfig(),
    };
  }

  private loadFeatureConfig(): FeatureConfig {
    return {
      price_surge: {
        enabled: process.env.FEATURE_PRICE_SURGE_ENABLED !== "false",
        hours: this.parseHours(
          process.env.FEATURE_PRICE_SURGE_HOURS ||
            "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23",
        ),
        maxPerDay: parseInt(process.env.FEATURE_PRICE_SURGE_MAX_PER_DAY || "8"),
        priority: parseInt(process.env.FEATURE_PRICE_SURGE_PRIORITY || "8"),
        positiveThreshold10Min: parseInt(
          process.env.SURGE_POSITIVE_THRESHOLD_10MIN || "5",
        ),
        positiveThreshold30Min: parseInt(
          process.env.SURGE_POSITIVE_THRESHOLD_30MIN || "10",
        ),
        positiveThreshold1Hour: parseInt(
          process.env.SURGE_POSITIVE_THRESHOLD_1HOUR || "15",
        ),
        negativeThreshold10Min: parseInt(
          process.env.SURGE_NEGATIVE_THRESHOLD_10MIN || "-5",
        ),
        negativeThreshold30Min: parseInt(
          process.env.SURGE_NEGATIVE_THRESHOLD_30MIN || "-10",
        ),
        negativeThreshold1Hour: parseInt(
          process.env.SURGE_NEGATIVE_THRESHOLD_1HOUR || "-15",
        ),
        volumeThresholdMultiplier: parseFloat(
          process.env.SURGE_VOLUME_THRESHOLD_MULTIPLIER || "2",
        ),
      },
      volume_spike: {
        enabled: process.env.FEATURE_VOLUME_SPIKE_ENABLED === "true",
        hours: this.parseHours(
          process.env.FEATURE_VOLUME_SPIKE_HOURS ||
            "9,10,11,12,13,14,15,16,17,18,19,20",
        ),
        maxPerDay: parseInt(
          process.env.FEATURE_VOLUME_SPIKE_MAX_PER_DAY || "4",
        ),
        priority: parseInt(process.env.FEATURE_VOLUME_SPIKE_PRIORITY || "6"),
        threshold: parseInt(process.env.VOLUME_SPIKE_THRESHOLD || "300"),
        minimumVolume: parseInt(
          process.env.VOLUME_SPIKE_MIN_VOLUME || "1000000",
        ),
      },
      market_trend: {
        enabled: process.env.FEATURE_MARKET_TREND_ENABLED === "true",
        hours: this.parseHours(
          process.env.FEATURE_MARKET_TREND_HOURS || "8,12,16,20",
        ),
        maxPerDay: parseInt(
          process.env.FEATURE_MARKET_TREND_MAX_PER_DAY || "2",
        ),
        priority: parseInt(process.env.FEATURE_MARKET_TREND_PRIORITY || "7"),
        marketCapThreshold: parseInt(
          process.env.MARKET_TREND_MARKET_CAP_THRESHOLD || "50000000000",
        ),
        minimumTokens: parseInt(process.env.MARKET_TREND_MIN_TOKENS || "5"),
      },
      whale_alert: {
        enabled: process.env.FEATURE_WHALE_ALERT_ENABLED === "true",
        hours: this.parseHours(
          process.env.FEATURE_WHALE_ALERT_HOURS ||
            "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23",
        ),
        maxPerDay: parseInt(process.env.FEATURE_WHALE_ALERT_MAX_PER_DAY || "6"),
        priority: parseInt(process.env.FEATURE_WHALE_ALERT_PRIORITY || "9"),
        minimumAmount: parseInt(
          process.env.WHALE_ALERT_MIN_AMOUNT || "10000000",
        ),
        trackedTokens: (
          process.env.WHALE_ALERT_TRACKED_TOKENS || "BTC,ETH,USDT,BNB,SOL"
        ).split(","),
      },
      social_sentiment: {
        enabled: process.env.FEATURE_SOCIAL_SENTIMENT_ENABLED === "true",
        hours: this.parseHours(
          process.env.FEATURE_SOCIAL_SENTIMENT_HOURS || "9,12,15,18,21",
        ),
        maxPerDay: parseInt(
          process.env.FEATURE_SOCIAL_SENTIMENT_MAX_PER_DAY || "3",
        ),
        priority: parseInt(
          process.env.FEATURE_SOCIAL_SENTIMENT_PRIORITY || "5",
        ),
        sentimentThreshold: parseFloat(
          process.env.SOCIAL_SENTIMENT_THRESHOLD || "0.6",
        ),
        mentionsThreshold: parseInt(
          process.env.SOCIAL_MENTIONS_THRESHOLD || "1000",
        ),
      },
      technical_pattern: {
        enabled: process.env.FEATURE_TECHNICAL_PATTERN_ENABLED === "true",
        hours: this.parseHours(
          process.env.FEATURE_TECHNICAL_PATTERN_HOURS || "10,14,18,22",
        ),
        maxPerDay: parseInt(
          process.env.FEATURE_TECHNICAL_PATTERN_MAX_PER_DAY || "3",
        ),
        priority: parseInt(
          process.env.FEATURE_TECHNICAL_PATTERN_PRIORITY || "4",
        ),
        confidenceThreshold: parseFloat(
          process.env.TECHNICAL_PATTERN_CONFIDENCE_THRESHOLD || "0.8",
        ),
      },
      news_impact: {
        enabled: process.env.FEATURE_NEWS_IMPACT_ENABLED === "true",
        hours: this.parseHours(
          process.env.FEATURE_NEWS_IMPACT_HOURS || "8,10,12,14,16,18,20",
        ),
        maxPerDay: parseInt(process.env.FEATURE_NEWS_IMPACT_MAX_PER_DAY || "4"),
        priority: parseInt(process.env.FEATURE_NEWS_IMPACT_PRIORITY || "7"),
        impactThreshold: process.env.NEWS_IMPACT_THRESHOLD || "medium",
      },
    };
  }

  private parseHours(hoursString: string): number[] {
    return hoursString
      .split(",")
      .map((h) => parseInt(h.trim()))
      .filter((h) => h >= 0 && h <= 23);
  }

  private validateConfig(): void {
    const errors: string[] = [];

    // Check required API keys
    if (!this.config.openai.apiKey) {
      errors.push("OPENAI_API_KEY is required");
    }

    if (!this.config.twitter.consumerKey) {
      errors.push("TWITTER_CONSUMER_KEY is required");
    }

    if (!this.config.twitter.consumerSecret) {
      errors.push("TWITTER_CONSUMER_SECRET is required");
    }

    if (!this.config.twitter.accessToken) {
      errors.push("TWITTER_ACCESS_TOKEN is required");
    }

    if (!this.config.twitter.accessSecret) {
      errors.push("TWITTER_ACCESS_SECRET is required");
    }

    // Validate feature surge thresholds
    const priceFeature = this.config.features.price_surge;
    if (
      priceFeature.positiveThreshold10Min < 1 ||
      priceFeature.positiveThreshold10Min > 100
    ) {
      errors.push(
        "FEATURE_PRICE_SURGE positive thresholds must be between 1 and 100",
      );
    }

    if (
      this.config.bot.maxTweetsPerHour < 1 ||
      this.config.bot.maxTweetsPerHour > 20
    ) {
      errors.push("MAX_TWEETS_PER_HOUR must be between 1 and 20");
    }

    if (errors.length > 0) {
      throw new Error(`Configuration validation failed:\n${errors.join("\n")}`);
    }
  }

  public updateConfig(partialConfig: Partial<Config>): void {
    this.config = { ...this.config, ...partialConfig };
    this.validateConfig();
  }
}

export const config = ConfigManager.getInstance().getConfig();

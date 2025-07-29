import * as dotenv from "dotenv";
import { Config } from "../types";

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
      surgeDetection: {
        threshold10Min: parseInt(process.env.SURGE_THRESHOLD_10MIN || "5"),
        threshold30Min: parseInt(process.env.SURGE_THRESHOLD_30MIN || "10"),
        threshold1Hour: parseInt(process.env.SURGE_THRESHOLD_1HOUR || "15"),
        volumeThresholdMultiplier: parseFloat(
          process.env.VOLUME_THRESHOLD_MULTIPLIER || "2"
        ),
        duplicatePreventionHours: parseInt(
          process.env.DUPLICATE_PREVENTION_HOURS || "4"
        ),
      },
      bot: {
        checkIntervalMinutes: parseInt(
          process.env.CHECK_INTERVAL_MINUTES || "10"
        ),
        maxTweetsPerHour: parseInt(process.env.MAX_TWEETS_PER_HOUR || "6"),
        logLevel: process.env.LOG_LEVEL || "info",
      },
    };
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

    // Validate thresholds
    if (
      this.config.surgeDetection.threshold10Min < 1 ||
      this.config.surgeDetection.threshold10Min > 100
    ) {
      errors.push("SURGE_THRESHOLD_10MIN must be between 1 and 100");
    }

    if (
      this.config.surgeDetection.threshold30Min < 1 ||
      this.config.surgeDetection.threshold30Min > 100
    ) {
      errors.push("SURGE_THRESHOLD_30MIN must be between 1 and 100");
    }

    if (
      this.config.surgeDetection.threshold1Hour < 1 ||
      this.config.surgeDetection.threshold1Hour > 100
    ) {
      errors.push("SURGE_THRESHOLD_1HOUR must be between 1 and 100");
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

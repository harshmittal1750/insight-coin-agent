import { promises as fs } from "fs";
import { join } from "path";
import {
  BotState,
  ProcessedSurge,
  ProcessedFeature,
  FeatureType,
} from "../types";
import { config } from "../config";
import { logger } from "../utils/logger";
import { subHours, isAfter, startOfDay } from "date-fns";

export class StateManager {
  private readonly stateFilePath: string;
  private state: BotState;
  private readonly duplicatePreventionHours: number;

  constructor() {
    this.stateFilePath = join(process.cwd(), "state", "bot-state.json");
    this.duplicatePreventionHours =
      config.surgeDetection.duplicatePreventionHours;
    this.state = this.createInitialState();
  }

  /**
   * Initialize the state manager and load existing state
   */
  public async initialize(): Promise<void> {
    try {
      await this.ensureStateDirectory();
      await this.loadState();
      logger.info("State manager initialized successfully");
    } catch (error) {
      logger.error("Failed to initialize state manager:", error);
      throw error;
    }
  }

  /**
   * Check if a surge has been processed recently to prevent duplicates
   * @param tokenSymbol Token symbol to check
   * @param surgePercentage Current surge percentage
   * @param direction Direction of the surge (up/down)
   * @returns True if this is a duplicate that should be skipped
   */
  public isDuplicateSurge(
    tokenSymbol: string,
    surgePercentage: number,
    direction?: "up" | "down"
  ): boolean {
    const cutoffTime = subHours(new Date(), this.duplicatePreventionHours);

    // Enhanced duplicate detection with multiple criteria
    const recentSurge = this.state.processedSurges.find((surge) => {
      if (surge.tokenSymbol !== tokenSymbol) return false;
      if (!isAfter(surge.timestamp, cutoffTime)) return false;

      // If we have direction info, use smarter duplicate detection
      if (direction && surge.surgePercentage !== undefined) {
        const surgeDirection = surge.surgePercentage >= 0 ? "up" : "down";
        const currentDirection = direction;

        // Same token, same direction within time window = duplicate
        if (surgeDirection === currentDirection) {
          // For same direction, check if magnitudes are similar (within 15% difference)
          const magnitudeDiff = Math.abs(
            Math.abs(surgePercentage) - Math.abs(surge.surgePercentage)
          );
          if (magnitudeDiff < 15) {
            // Within 15% magnitude difference = duplicate
            return true;
          }
          // If magnitude is very different, allow it (e.g., -10% then -50% crash)
          return false;
        }

        // Different directions: use shorter time window (2 hours instead of 4)
        const shorterCutoff = subHours(
          new Date(),
          Math.max(2, this.duplicatePreventionHours / 2)
        );
        if (isAfter(surge.timestamp, shorterCutoff)) {
          // Recent opposite direction - allow but log it
          logger.info(
            `🔄 Allowing opposite direction for ${tokenSymbol}: ` +
              `Previous ${surgeDirection} (${surge.surgePercentage.toFixed(2)}%) -> ` +
              `Current ${currentDirection} (${surgePercentage.toFixed(2)}%)`
          );
          return false; // Allow opposite direction
        }

        return false; // Different directions after time window = allow
      }

      // Fallback: check if surge magnitude is similar (within 10% difference)
      if (surge.surgePercentage !== undefined) {
        const magnitudeDiff = Math.abs(
          Math.abs(surgePercentage) - Math.abs(surge.surgePercentage)
        );
        if (magnitudeDiff < 10) {
          // Within 10% magnitude difference
          return true;
        }
      }

      // Default: same token within time window (conservative approach)
      return true;
    });

    if (recentSurge) {
      const recentDirection =
        recentSurge.surgePercentage >= 0 ? "surge" : "crash";
      const currentDirectionText =
        direction === "up"
          ? "surge"
          : direction === "down"
            ? "crash"
            : "movement";

      logger.info(
        `Duplicate ${currentDirectionText} detected for ${tokenSymbol}. ` +
          `Last ${recentDirection}: ${recentSurge.timestamp.toISOString()} ` +
          `(${recentSurge.surgePercentage?.toFixed(2)}% vs current ${surgePercentage.toFixed(2)}%)`
      );
      return true;
    }

    return false;
  }

  /**
   * Record a processed surge to prevent future duplicates
   * @param tokenSymbol Token symbol
   * @param surgePercentage Surge percentage
   * @param tweetId Optional tweet ID if posted
   * @param direction Direction of the surge
   */
  public async recordProcessedSurge(
    tokenSymbol: string,
    surgePercentage: number,
    tweetId?: string,
    direction?: "up" | "down"
  ): Promise<void> {
    const uniqueId = `${tokenSymbol}_${direction || "unknown"}_${Math.abs(surgePercentage).toFixed(1)}_${Date.now()}`;

    const processedSurge: ProcessedSurge = {
      tokenSymbol,
      timestamp: new Date(),
      surgePercentage,
      tweetId,
      direction,
      uniqueId,
    };

    this.state.processedSurges.push(processedSurge);
    this.cleanupOldSurges();

    await this.saveState();

    const directionText =
      direction === "up"
        ? "surge"
        : direction === "down"
          ? "crash"
          : "movement";
    logger.info(
      `📝 Recorded processed ${directionText} for ${tokenSymbol} (${surgePercentage.toFixed(2)}%)`
    );
  }

  /**
   * Check if we can post more tweets today
   * @returns True if we can post another tweet
   */
  public canPostTweet(): boolean {
    const now = new Date();

    // Reset daily counter if needed (check if it's a new day)
    const lastTweetDay = new Date(this.state.dailyResetTimestamp).getDate();
    const currentDay = now.getDate();

    if (
      currentDay !== lastTweetDay ||
      isAfter(now, this.state.dailyResetTimestamp)
    ) {
      this.state.tweetsToday = 0; // Reset daily tweet count
      // Set next reset to tomorrow at midnight
      this.state.dailyResetTimestamp = startOfDay(
        new Date(now.getTime() + 24 * 60 * 60 * 1000)
      );
    }

    const maxDailyTweets = parseInt(process.env.MAX_TWEETS_PER_DAY || "17");
    return this.state.tweetsToday < maxDailyTweets;
  }

  /**
   * Increment the tweet counter for today
   */
  public async incrementTweetCount(): Promise<void> {
    this.state.tweetsToday++;
    await this.saveState();
    const maxDailyTweets = parseInt(process.env.MAX_TWEETS_PER_DAY || "17");
    logger.info(
      `📱 Twitter: Posted tweet ${this.state.tweetsToday}/${maxDailyTweets} for today`
    );
  }

  /**
   * Get current Twitter rate limit status
   */
  public getTwitterRateLimitStatus(): {
    current: number;
    max: number;
    resetTime: Date;
  } {
    const maxDailyTweets = parseInt(process.env.MAX_TWEETS_PER_DAY || "17");
    return {
      current: this.state.tweetsToday,
      max: maxDailyTweets,
      resetTime: new Date(this.state.dailyResetTimestamp),
    };
  }

  /**
   * Update the last run timestamp
   */
  public async updateLastRunTimestamp(): Promise<void> {
    this.state.lastRunTimestamp = new Date();
    await this.saveState();
  }

  /**
   * Get the current state
   * @returns Current bot state
   */
  public getState(): BotState {
    return { ...this.state }; // Return a copy to prevent external modification
  }

  /**
   * Get processed surges from the last N hours
   * @param hours Number of hours to look back
   * @returns Array of recent processed surges
   */
  public getRecentProcessedSurges(hours: number = 24): ProcessedSurge[] {
    const cutoffTime = subHours(new Date(), hours);

    return this.state.processedSurges.filter((surge) =>
      isAfter(surge.timestamp, cutoffTime)
    );
  }

  /**
   * Record a processed feature to prevent future duplicates
   * @param featureId Unique feature identifier
   * @param featureType Type of feature
   * @param tokenSymbol Optional token symbol
   * @param significance Feature significance level
   * @param tweetId Optional tweet ID if posted
   */
  public async recordProcessedFeature(
    featureId: string,
    featureType: FeatureType,
    tokenSymbol: string | undefined,
    significance: "low" | "medium" | "high",
    tweetId?: string
  ): Promise<void> {
    const processedFeature: ProcessedFeature = {
      featureId,
      featureType,
      tokenSymbol,
      timestamp: new Date(),
      significance,
      tweetId,
    };

    this.state.processedFeatures.push(processedFeature);
    this.incrementFeatureCount(featureType);
    this.cleanupOldFeatures();

    await this.saveState();
    logger.info(`Recorded processed feature: ${featureType} (${featureId})`);
  }

  /**
   * Check if a feature has been processed recently
   * @param featureType Type of feature
   * @param tokenSymbol Optional token symbol to check
   * @param hours Hours to look back (default: 4)
   * @returns True if feature was recently processed
   */
  public isDuplicateFeature(
    featureType: FeatureType,
    tokenSymbol?: string,
    hours: number = 4
  ): boolean {
    const cutoffTime = subHours(new Date(), hours);

    const recentFeature = this.state.processedFeatures.find(
      (feature) =>
        feature.featureType === featureType &&
        (!tokenSymbol || feature.tokenSymbol === tokenSymbol) &&
        isAfter(feature.timestamp, cutoffTime)
    );

    if (recentFeature) {
      logger.info(
        `Duplicate feature detected: ${featureType} ${
          tokenSymbol || "general"
        }. Last processed: ${recentFeature.timestamp.toISOString()}`
      );
      return true;
    }

    return false;
  }

  /**
   * Get feature count for today
   * @param featureType Type of feature
   * @returns Number of features posted today
   */
  public getFeatureCountToday(featureType: FeatureType): number {
    this.resetDailyCountsIfNeeded();
    return this.state.featureCountsToday[featureType];
  }

  /**
   * Increment feature count for today
   * @param featureType Type of feature
   */
  private incrementFeatureCount(featureType: FeatureType): void {
    this.resetDailyCountsIfNeeded();
    this.state.featureCountsToday[featureType]++;
  }

  /**
   * Reset daily feature counts if it's a new day
   */
  private resetDailyCountsIfNeeded(): void {
    const now = new Date();

    if (isAfter(now, this.state.dailyResetTimestamp)) {
      this.state.featureCountsToday = {
        price_surge: 0,
        volume_spike: 0,
        market_trend: 0,
        whale_alert: 0,
        social_sentiment: 0,
        technical_pattern: 0,
        news_impact: 0,
      };

      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(0, 0, 0, 0);
      this.state.dailyResetTimestamp = tomorrow;

      logger.info("Daily feature counts reset");
    }
  }

  /**
   * Get recent processed features
   * @param hours Number of hours to look back
   * @param featureType Optional feature type filter
   * @returns Array of recent processed features
   */
  public getRecentProcessedFeatures(
    hours: number = 24,
    featureType?: FeatureType
  ): ProcessedFeature[] {
    const cutoffTime = subHours(new Date(), hours);

    return this.state.processedFeatures.filter(
      (feature) =>
        isAfter(feature.timestamp, cutoffTime) &&
        (!featureType || feature.featureType === featureType)
    );
  }

  /**
   * Clear old processed surges to prevent memory bloat
   */
  private cleanupOldSurges(): void {
    const cutoffTime = subHours(new Date(), this.duplicatePreventionHours * 2); // Keep twice the prevention period

    const initialCount = this.state.processedSurges.length;
    this.state.processedSurges = this.state.processedSurges.filter((surge) =>
      isAfter(surge.timestamp, cutoffTime)
    );

    const removedCount = initialCount - this.state.processedSurges.length;
    if (removedCount > 0) {
      logger.info(`Cleaned up ${removedCount} old processed surges`);
    }
  }

  /**
   * Clear old processed features to prevent memory bloat
   */
  private cleanupOldFeatures(): void {
    const cutoffTime = subHours(new Date(), 48); // Keep features for 48 hours

    const initialCount = this.state.processedFeatures.length;
    this.state.processedFeatures = this.state.processedFeatures.filter(
      (feature) => isAfter(feature.timestamp, cutoffTime)
    );

    const removedCount = initialCount - this.state.processedFeatures.length;
    if (removedCount > 0) {
      logger.info(`Cleaned up ${removedCount} old processed features`);
    }
  }

  /**
   * Load state from file
   */
  private async loadState(): Promise<void> {
    try {
      const data = await fs.readFile(this.stateFilePath, "utf-8");
      const parsedState = JSON.parse(data);

      // Convert date strings back to Date objects and ensure all fields exist
      this.state = {
        ...this.createInitialState(), // Start with initial state as base
        ...parsedState, // Override with loaded values
        lastRunTimestamp: new Date(parsedState.lastRunTimestamp),
        hourlyResetTimestamp: new Date(parsedState.hourlyResetTimestamp),
        dailyResetTimestamp: parsedState.dailyResetTimestamp
          ? new Date(parsedState.dailyResetTimestamp)
          : this.createInitialState().dailyResetTimestamp,
        processedSurges: (parsedState.processedSurges || []).map(
          (surge: any) => ({
            ...surge,
            timestamp: new Date(surge.timestamp),
          })
        ),
        processedFeatures: (parsedState.processedFeatures || []).map(
          (feature: any) => ({
            ...feature,
            timestamp: new Date(feature.timestamp),
          })
        ),
        featureCountsToday: {
          ...this.createInitialState().featureCountsToday,
          ...(parsedState.featureCountsToday || {}),
        },
      };

      logger.info(
        `Loaded state with ${this.state.processedSurges.length} processed surges and ${this.state.processedFeatures.length} processed features`
      );
    } catch (error) {
      if ((error as any).code === "ENOENT") {
        logger.info(
          "No existing state file found, starting with initial state"
        );
        await this.saveState();
      } else {
        logger.warn("Failed to load state file, using initial state:", error);
      }
    }
  }

  /**
   * Save current state to file
   */
  private async saveState(): Promise<void> {
    try {
      const data = JSON.stringify(this.state, null, 2);
      await fs.writeFile(this.stateFilePath, data, "utf-8");
    } catch (error) {
      logger.error("Failed to save state:", error);
      throw error;
    }
  }

  /**
   * Ensure the state directory exists
   */
  private async ensureStateDirectory(): Promise<void> {
    const stateDir = join(process.cwd(), "state");
    try {
      await fs.mkdir(stateDir, { recursive: true });
    } catch (error) {
      if ((error as any).code !== "EEXIST") {
        throw error;
      }
    }
  }

  /**
   * Create initial state structure
   */
  private createInitialState(): BotState {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);

    return {
      processedSurges: [],
      processedFeatures: [],
      lastRunTimestamp: now,
      tweetsToday: 0,
      dailyResetTimestamp: startOfDay(
        new Date(now.getTime() + 24 * 60 * 60 * 1000)
      ), // Tomorrow
      featureCountsToday: {
        price_surge: 0,
        volume_spike: 0,
        market_trend: 0,
        whale_alert: 0,
        social_sentiment: 0,
        technical_pattern: 0,
        news_impact: 0,
      },
    };
  }

  /**
   * Reset state (for testing or maintenance)
   */
  public async resetState(): Promise<void> {
    this.state = this.createInitialState();
    await this.saveState();
    logger.info("State has been reset");
  }

  /**
   * Export state for backup
   * @returns Serialized state data
   */
  public exportState(): string {
    return JSON.stringify(this.state, null, 2);
  }

  /**
   * Import state from backup
   * @param stateData Serialized state data
   */
  public async importState(stateData: string): Promise<void> {
    try {
      const parsedState = JSON.parse(stateData);

      // Validate the imported state structure
      if (!this.isValidStateStructure(parsedState)) {
        throw new Error("Invalid state structure");
      }

      // Convert date strings back to Date objects and ensure all fields exist
      this.state = {
        ...this.createInitialState(), // Start with initial state as base
        ...parsedState, // Override with imported values
        lastRunTimestamp: new Date(parsedState.lastRunTimestamp),
        hourlyResetTimestamp: new Date(parsedState.hourlyResetTimestamp),
        dailyResetTimestamp: parsedState.dailyResetTimestamp
          ? new Date(parsedState.dailyResetTimestamp)
          : this.createInitialState().dailyResetTimestamp,
        processedSurges: (parsedState.processedSurges || []).map(
          (surge: any) => ({
            ...surge,
            timestamp: new Date(surge.timestamp),
          })
        ),
        processedFeatures: (parsedState.processedFeatures || []).map(
          (feature: any) => ({
            ...feature,
            timestamp: new Date(feature.timestamp),
          })
        ),
        featureCountsToday: {
          ...this.createInitialState().featureCountsToday,
          ...(parsedState.featureCountsToday || {}),
        },
      };

      await this.saveState();
      logger.info("State imported successfully");
    } catch (error) {
      logger.error("Failed to import state:", error);
      throw error;
    }
  }

  /**
   * Validate state structure
   * @param state State object to validate
   * @returns True if structure is valid
   */
  private isValidStateStructure(state: any): boolean {
    return (
      state &&
      Array.isArray(state.processedSurges) &&
      typeof state.lastRunTimestamp === "string" &&
      typeof state.tweetsToday === "number" &&
      typeof state.dailyResetTimestamp === "string"
      // processedFeatures, featureCountsToday, and dailyResetTimestamp are optional for backward compatibility
    );
  }
}

// Singleton instance
export const stateManager = new StateManager();

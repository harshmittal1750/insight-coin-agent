import { promises as fs } from "fs";
import { join } from "path";
import { BotState, ProcessedSurge } from "../types";
import { config } from "../config";
import { logger } from "../utils/logger";
import { subHours, isAfter } from "date-fns";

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
   * @returns True if this is a duplicate that should be skipped
   */
  public isDuplicateSurge(
    tokenSymbol: string,
    surgePercentage: number
  ): boolean {
    const cutoffTime = subHours(new Date(), this.duplicatePreventionHours);

    const recentSurge = this.state.processedSurges.find(
      (surge) =>
        surge.tokenSymbol === tokenSymbol &&
        isAfter(surge.timestamp, cutoffTime)
    );

    if (recentSurge) {
      logger.info(
        `Duplicate surge detected for ${tokenSymbol}. Last processed: ${recentSurge.timestamp.toISOString()}`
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
   */
  public async recordProcessedSurge(
    tokenSymbol: string,
    surgePercentage: number,
    tweetId?: string
  ): Promise<void> {
    const processedSurge: ProcessedSurge = {
      tokenSymbol,
      timestamp: new Date(),
      surgePercentage,
      tweetId,
    };

    this.state.processedSurges.push(processedSurge);
    this.cleanupOldSurges();

    await this.saveState();
    logger.info(`Recorded processed surge for ${tokenSymbol}`);
  }

  /**
   * Check if we can post more tweets this hour
   * @returns True if we can post another tweet
   */
  public canPostTweet(): boolean {
    const now = new Date();

    // Reset hourly counter if needed
    if (isAfter(now, this.state.hourlyResetTimestamp)) {
      this.state.tweetsThisHour = 0;
      this.state.hourlyResetTimestamp = new Date(
        now.getTime() + 60 * 60 * 1000
      ); // Next hour
    }

    return this.state.tweetsThisHour < config.bot.maxTweetsPerHour;
  }

  /**
   * Increment the tweet counter for this hour
   */
  public async incrementTweetCount(): Promise<void> {
    this.state.tweetsThisHour++;
    await this.saveState();
    logger.info(
      `Tweet count for this hour: ${this.state.tweetsThisHour}/${config.bot.maxTweetsPerHour}`
    );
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
   * Load state from file
   */
  private async loadState(): Promise<void> {
    try {
      const data = await fs.readFile(this.stateFilePath, "utf-8");
      const parsedState = JSON.parse(data);

      // Convert date strings back to Date objects
      this.state = {
        ...parsedState,
        lastRunTimestamp: new Date(parsedState.lastRunTimestamp),
        hourlyResetTimestamp: new Date(parsedState.hourlyResetTimestamp),
        processedSurges: parsedState.processedSurges.map((surge: any) => ({
          ...surge,
          timestamp: new Date(surge.timestamp),
        })),
      };

      logger.info(
        `Loaded state with ${this.state.processedSurges.length} processed surges`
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
    return {
      processedSurges: [],
      lastRunTimestamp: now,
      tweetsThisHour: 0,
      hourlyResetTimestamp: new Date(now.getTime() + 60 * 60 * 1000), // Next hour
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

      // Convert date strings back to Date objects
      this.state = {
        ...parsedState,
        lastRunTimestamp: new Date(parsedState.lastRunTimestamp),
        hourlyResetTimestamp: new Date(parsedState.hourlyResetTimestamp),
        processedSurges: parsedState.processedSurges.map((surge: any) => ({
          ...surge,
          timestamp: new Date(surge.timestamp),
        })),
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
      typeof state.tweetsThisHour === "number" &&
      typeof state.hourlyResetTimestamp === "string"
    );
  }
}

// Singleton instance
export const stateManager = new StateManager();

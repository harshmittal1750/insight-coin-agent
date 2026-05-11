import { promises as fs } from "fs";
import { join } from "path";
import {
  BotState,
  ProcessedSurge,
  ProcessedFeature,
  FeatureType,
} from "../../types";
import { config } from "../../config";
import { logger } from "../../utils/logger";
import { getStateDir } from "../../utils/paths";
import { subHours, isAfter, startOfDay } from "date-fns";

export class StateManager {
  private readonly stateFilePath: string;
  private state: BotState;
  private readonly duplicatePreventionHours: number;

  constructor() {
    this.stateFilePath = join(getStateDir(), "bot-state.json");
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
    const now = new Date();
    const cutoffTime = subHours(now, this.duplicatePreventionHours);

    // Simplified logging for production
    const previousSurgesCount = this.state.processedSurges.filter(
      (s) => s.tokenSymbol === tokenSymbol
    ).length;
    if (previousSurgesCount > 0) {
      logger.info(
        `🔍 Checking ${previousSurgesCount} previous ${tokenSymbol} surges for duplicates`
      );
    }

    // Enhanced duplicate detection with multiple criteria
    const recentSurge = this.state.processedSurges.find((surge) => {
      if (surge.tokenSymbol !== tokenSymbol) return false;

      if (!isAfter(surge.timestamp, cutoffTime)) {
        return false; // Skip old surges, continue searching
      }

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
        `⏭️ Duplicate ${currentDirectionText} detected for ${tokenSymbol}: ` +
          `${recentSurge.surgePercentage?.toFixed(2)}% vs current ${surgePercentage.toFixed(2)}%`
      );
      return true;
    }

    return false;
  }

  /**
   * Per-asset cadence gate: enforces a cooldown window and a daily cap on
   * posts per asset, with two escalation overrides. Stricter than the
   * `isDuplicateSurge` heuristic — designed to stop the bot from posting
   * about the same parabolic-running token 5× in 5 hours.
   *
   * Rules:
   *   1. DAILY CAP — if we've already posted PER_ASSET_DAILY_CAP times about
   *      this asset in the last 24h, block. No overrides.
   *   2. COOLDOWN — within PER_ASSET_COOLDOWN_HOURS of the last post about
   *      this asset, block UNLESS one of:
   *        a. ESCALATION: new magnitude ≥ ESCALATION_MULTIPLIER × prior
   *           (default 2.0×). A token going +10% then +30% is a real new
   *           story; +10% then +12% is not.
   *        b. DIRECTION FLIP: prior post was opposite direction. A pump
   *           that turns into a dump (or vice versa) IS the new story.
   *           Still requires |new| ≥ 0.5 × |prior| to filter out tiny noise.
   *   3. Outside the cooldown window → allowed.
   *
   * Env tunables:
   *   PER_ASSET_COOLDOWN_HOURS (default 6)
   *   PER_ASSET_DAILY_CAP      (default 2)
   *   ESCALATION_MULTIPLIER    (default 2.0)
   */
  public canPostAboutAsset(
    tokenSymbol: string,
    surgePercentage: number,
    direction: "up" | "down"
  ): { allowed: boolean; reason?: string } {
    const cooldownHours = parseFloat(
      process.env.PER_ASSET_COOLDOWN_HOURS || "6"
    );
    const dailyCap = parseInt(process.env.PER_ASSET_DAILY_CAP || "2", 10);
    const escalationMultiplier = parseFloat(
      process.env.ESCALATION_MULTIPLIER || "2.0"
    );

    const now = new Date();
    const priorPosts = this.state.processedSurges
      .filter((s) => s.tokenSymbol === tokenSymbol && s.surgePercentage !== undefined)
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    if (priorPosts.length === 0) {
      return { allowed: true };
    }

    // Rule 1: daily cap (no overrides)
    const oneDayAgo = subHours(now, 24);
    const last24h = priorPosts.filter((p) => isAfter(p.timestamp, oneDayAgo));
    if (Number.isFinite(dailyCap) && dailyCap > 0 && last24h.length >= dailyCap) {
      return {
        allowed: false,
        reason: `daily cap reached (${last24h.length}/${dailyCap} posts in 24h)`,
      };
    }

    // Rule 2: cooldown with escalation / direction-flip overrides
    const cooldownCutoff = subHours(now, cooldownHours);
    const lastPost = priorPosts[0]!;
    if (isAfter(lastPost.timestamp, cooldownCutoff)) {
      const lastMag = Math.abs(lastPost.surgePercentage!);
      const newMag = Math.abs(surgePercentage);
      const ratio = lastMag > 0 ? newMag / lastMag : Number.POSITIVE_INFINITY;
      const lastDirection: "up" | "down" = lastPost.surgePercentage! >= 0 ? "up" : "down";
      const minutesAgo = Math.round(
        (now.getTime() - lastPost.timestamp.getTime()) / 60_000
      );

      // 2b: direction flip — allow if new magnitude is at least half the prior
      if (lastDirection !== direction && ratio >= 0.5) {
        return {
          allowed: true,
          reason: `direction flip (${lastDirection}→${direction}, ${minutesAgo}m ago)`,
        };
      }

      // 2a: escalation — allow if new is dramatically bigger
      if (ratio >= escalationMultiplier) {
        return {
          allowed: true,
          reason: `escalation (${newMag.toFixed(1)}% is ${ratio.toFixed(1)}× the ${lastMag.toFixed(1)}% posted ${minutesAgo}m ago)`,
        };
      }

      return {
        allowed: false,
        reason: `cooldown ${cooldownHours}h (last post ${minutesAgo}m ago at ${lastMag.toFixed(1)}%, new ${newMag.toFixed(1)}% is only ${ratio.toFixed(1)}× — needs ≥${escalationMultiplier}× to override)`,
      };
    }

    return { allowed: true };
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
    direction?: "up" | "down",
    network?: string,
    tokenType?: "memecoin" | "stablecoin" | "lst" | "regular"
  ): Promise<void> {
    const uniqueId = `${tokenSymbol}_${direction || "unknown"}_${Math.abs(surgePercentage).toFixed(1)}_${Date.now()}`;

    const processedSurge: ProcessedSurge = {
      tokenSymbol,
      timestamp: new Date(),
      surgePercentage,
      tweetId,
      direction,
      uniqueId,
      ...(network !== undefined && { network }),
      ...(tokenType !== undefined && { tokenType }),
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
   * Check if posting this surge would violate cascade prevention rules:
   * - Max 2 consecutive same-direction posts
   * - Max 2 same-network posts in 4 hours
   * - Max 2 same-type (memecoin) posts in 4 hours
   */
  public wouldViolateCascadeRules(
    direction: "up" | "down",
    network?: string,
    tokenType?: string
  ): boolean {
    const cutoff = subHours(new Date(), 4);
    const recentSurges = this.state.processedSurges
      .filter(
        (s) =>
          isAfter(s.timestamp, cutoff) &&
          s.tokenSymbol !== "WEEKLY_HOT_PROJECTS"
      )
      .sort(
        (a, b) =>
          new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );

    if (recentSurges.length < 2) return false;

    // Rule 1: Max 2 consecutive same-direction posts
    const last2 = recentSurges.slice(0, 2);
    if (last2.every((s) => s.direction === direction)) {
      logger.info(
        `🚫 Cascade rule: 3rd consecutive ${direction} post blocked`
      );
      return true;
    }

    // Rule 2: Max 2 same-network posts in 4 hours
    if (network) {
      const sameNetworkCount = recentSurges.filter(
        (s) => s.network === network
      ).length;
      if (sameNetworkCount >= 2) {
        logger.info(
          `🚫 Cascade rule: 3rd ${network} post in 4h blocked`
        );
        return true;
      }
    }

    // Rule 3: Max 2 same token type (memecoin, stablecoin) in 4 hours
    if (tokenType && tokenType !== "regular") {
      const sameTypeCount = recentSurges.filter(
        (s) => s.tokenType === tokenType
      ).length;
      if (sameTypeCount >= 2) {
        logger.info(
          `🚫 Cascade rule: 3rd ${tokenType} post in 4h blocked`
        );
        return true;
      }
    }

    return false;
  }

  /**
   * Record a market-wide move to prevent correlated assets from posting later
   */
  public async recordMarketWideMove(
    direction: "up" | "down",
    leaderSymbol: string,
    correlatedSymbols: string[]
  ): Promise<void> {
    if (!this.state.recentMarketMoves) {
      this.state.recentMarketMoves = [];
    }

    this.state.recentMarketMoves.push({
      timestamp: Date.now(),
      direction,
      leaderSymbol,
      correlatedSymbols,
    });

    // Cleanup moves older than 8 hours
    const cutoff = Date.now() - 8 * 60 * 60 * 1000;
    this.state.recentMarketMoves = this.state.recentMarketMoves.filter(
      (m) => m.timestamp > cutoff
    );

    await this.saveState();
  }

  /**
   * Check if a token was part of a recent market-wide move
   */
  public isPartOfRecentMarketMove(tokenSymbol: string): boolean {
    if (!this.state.recentMarketMoves) return false;

    const cutoff = Date.now() - 4 * 60 * 60 * 1000; // 4 hours
    return this.state.recentMarketMoves.some(
      (m) =>
        m.timestamp > cutoff &&
        m.correlatedSymbols.includes(tokenSymbol)
    );
  }

  /**
   * Record a weekly hot projects post to prevent duplicates
   * @param tweetId Tweet ID of the weekly post
   */
  public async recordWeeklyHotProjectsPost(tweetId?: string): Promise<void> {
    const weeklyPostRecord: ProcessedSurge = {
      tokenSymbol: "WEEKLY_HOT_PROJECTS",
      timestamp: new Date(),
      surgePercentage: 0,
      tweetId,
      direction: "up",
      uniqueId: `weekly_hot_projects_${Date.now()}`,
    };

    this.state.processedSurges.push(weeklyPostRecord);
    this.cleanupOldSurges();

    await this.saveState();
    logger.info(
      `📝 Recorded weekly hot projects post${tweetId ? ` (Tweet ID: ${tweetId})` : ""}`
    );
  }

  /**
   * Check if weekly hot projects were posted today
   * @returns True if already posted today
   */
  public hasWeeklyHotProjectsToday(): boolean {
    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);

    const weeklyPost = this.state.processedSurges.find(
      (surge) =>
        surge.tokenSymbol === "WEEKLY_HOT_PROJECTS" &&
        surge.timestamp >= todayStart
    );

    return !!weeklyPost;
  }

  /**
   * Check if we can post more tweets (both daily and hourly limits)
   * @returns True if we can post another tweet
   */
  public canPostTweet(): boolean {
    const now = new Date();

    // Reset daily counter if needed (check if it's a new day)
    if (isAfter(now, this.state.dailyResetTimestamp)) {
      logger.info(
        `🔄 Daily reset triggered: ${this.state.dailyResetTimestamp.toISOString()} -> ${now.toISOString()}`
      );
      logger.info(
        `📊 Resetting daily tweet count from ${this.state.tweetsToday} to 0`
      );

      this.state.tweetsToday = 0; // Reset daily tweet count

      // Set next reset to tomorrow at midnight
      const tomorrow = startOfDay(
        new Date(now.getTime() + 24 * 60 * 60 * 1000)
      );
      this.state.dailyResetTimestamp = tomorrow;

      logger.info(
        `⏰ Next daily reset scheduled for: ${tomorrow.toISOString()}`
      );

      // Save the state immediately after reset
      this.saveState().catch((error) => {
        logger.error("Failed to save state after daily reset:", error);
      });
    }

    // Reset hourly counter if needed (check if it's a new hour)
    if (isAfter(now, this.state.hourlyResetTimestamp)) {
      logger.info(
        `🕐 Hourly reset triggered: ${this.state.hourlyResetTimestamp.toISOString()} -> ${now.toISOString()}`
      );
      logger.info(
        `📊 Resetting hourly tweet count from ${this.state.tweetsThisHour} to 0`
      );

      this.state.tweetsThisHour = 0; // Reset hourly tweet count

      // Set next reset to next hour
      const nextHour = new Date(now);
      nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0); // Next hour at :00 minutes
      this.state.hourlyResetTimestamp = nextHour;

      logger.info(
        `⏰ Next hourly reset scheduled for: ${nextHour.toISOString()}`
      );

      // Save the state immediately after reset
      this.saveState().catch((error) => {
        logger.error("Failed to save state after hourly reset:", error);
      });
    }

    // Check daily limit
    const maxDailyTweets = parseInt(process.env.MAX_TWEETS_PER_DAY || "17");
    const canPostDaily = this.state.tweetsToday < maxDailyTweets;

    // Check hourly limit (1 tweet per hour)
    const maxHourlyTweets = parseInt(process.env.MAX_TWEETS_PER_HOUR || "1");
    const canPostHourly = this.state.tweetsThisHour < maxHourlyTweets;

    if (!canPostDaily) {
      logger.info(
        `📱 Daily tweet limit reached: ${this.state.tweetsToday}/${maxDailyTweets}`
      );
    }

    if (!canPostHourly) {
      logger.info(
        `🕐 Hourly tweet limit reached: ${this.state.tweetsThisHour}/${maxHourlyTweets} (resets at ${this.state.hourlyResetTimestamp.toISOString()})`
      );
    }

    return canPostDaily && canPostHourly;
  }

  /**
   * Increment the tweet counters (both daily and hourly)
   */
  public async incrementTweetCount(): Promise<void> {
    this.state.tweetsToday++;
    this.state.tweetsThisHour++;
    await this.saveState();

    const maxDailyTweets = parseInt(process.env.MAX_TWEETS_PER_DAY || "17");
    const maxHourlyTweets = parseInt(process.env.MAX_TWEETS_PER_HOUR || "1");

    logger.info(
      `📱 Twitter: Posted tweet ${this.state.tweetsToday}/${maxDailyTweets} for today, ${this.state.tweetsThisHour}/${maxHourlyTweets} this hour`
    );
  }

  /**
   * Get current Twitter rate limit status
   */
  public getTwitterRateLimitStatus(): {
    current: number;
    max: number;
    resetTime: Date;
    hourly: {
      current: number;
      max: number;
      resetTime: Date;
    };
  } {
    const maxDailyTweets = parseInt(process.env.MAX_TWEETS_PER_DAY || "17");
    const maxHourlyTweets = parseInt(process.env.MAX_TWEETS_PER_HOUR || "1");

    return {
      current: this.state.tweetsToday,
      max: maxDailyTweets,
      resetTime: new Date(this.state.dailyResetTimestamp),
      hourly: {
        current: this.state.tweetsThisHour,
        max: maxHourlyTweets,
        resetTime: new Date(this.state.hourlyResetTimestamp),
      },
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
   * Check if an airdrop news item has already been posted
   * @param newsId The news item _id from Tree of Alpha API
   * @returns True if already posted
   */
  public isAirdropDuplicate(newsId: string): boolean {
    return this.state.postedAirdropIds.includes(newsId);
  }

  /**
   * Record a posted airdrop news item
   * @param newsId The news item _id
   */
  public async recordPostedAirdrop(newsId: string): Promise<void> {
    this.state.postedAirdropIds.push(newsId);

    // Keep only last 500 IDs to prevent memory growth
    if (this.state.postedAirdropIds.length > 500) {
      this.state.postedAirdropIds = this.state.postedAirdropIds.slice(-500);
    }

    await this.saveState();
    logger.info(`📝 Recorded posted airdrop news: ${newsId}`);
  }

  // --- Depeg alert state ---

  public getLastDepegAlerts(): Record<string, number> {
    return this.state.lastDepegAlerts;
  }

  public getDepegAlertCounts(): Record<string, number> {
    return this.state.depegAlertCounts;
  }

  public async recordDepegAlert(coinId: string): Promise<void> {
    this.state.lastDepegAlerts[coinId] = Date.now();
    this.state.depegAlertCounts[coinId] = (this.state.depegAlertCounts[coinId] || 0) + 1;
    await this.saveState();
  }

  public async resetDepegAlertCount(coinId: string): Promise<void> {
    if (this.state.depegAlertCounts[coinId]) {
      this.state.depegAlertCounts[coinId] = 0;
      delete this.state.lastDepegAlerts[coinId];
      await this.saveState();
      logger.info(`Reset depeg alert state for ${coinId} (coin re-pegged)`);
    }
  }

  // --- Volume spike state ---

  public getVolumeHistory(): Record<string, number[]> {
    return this.state.volumeHistory;
  }

  public getLastVolumeSpikeAlerts(): Record<string, number> {
    return this.state.lastVolumeSpikeAlerts;
  }

  public async updateVolumeHistory(
    history: Record<string, number[]>
  ): Promise<void> {
    this.state.volumeHistory = history;
    await this.saveState();
  }

  public async recordVolumeSpikeAlert(tokenId: string): Promise<void> {
    this.state.lastVolumeSpikeAlerts[tokenId] = Date.now();
    await this.saveState();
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
        dailyResetTimestamp: parsedState.dailyResetTimestamp
          ? new Date(parsedState.dailyResetTimestamp)
          : this.createInitialState().dailyResetTimestamp,
        hourlyResetTimestamp: parsedState.hourlyResetTimestamp
          ? new Date(parsedState.hourlyResetTimestamp)
          : this.createInitialState().hourlyResetTimestamp,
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
        tweetsThisHour: parsedState.tweetsThisHour || 0,
        postedAirdropIds: parsedState.postedAirdropIds || [],
        lastDepegAlerts: parsedState.lastDepegAlerts || {},
        depegAlertCounts: parsedState.depegAlertCounts || {},
        volumeHistory: parsedState.volumeHistory || {},
        lastVolumeSpikeAlerts: parsedState.lastVolumeSpikeAlerts || {},
        recentMarketMoves: parsedState.recentMarketMoves || [],
      };

      logger.info(
        `Loaded state with ${this.state.processedSurges.length} processed surges, ${this.state.processedFeatures.length} processed features, ${this.state.postedAirdropIds.length} posted airdrops`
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
    const stateDir = getStateDir();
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

    const nextHour = new Date(now);
    nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);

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
      tweetsThisHour: 0,
      hourlyResetTimestamp: nextHour,
      postedAirdropIds: [],
      lastDepegAlerts: {},
      depegAlertCounts: {},
      volumeHistory: {},
      lastVolumeSpikeAlerts: {},
      recentMarketMoves: [],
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
   * Force daily reset (for debugging)
   */
  public async forceDailyReset(): Promise<void> {
    const now = new Date();
    logger.info(`🔄 Forcing daily reset...`);
    logger.info(`📊 Current daily tweet count: ${this.state.tweetsToday}`);

    this.state.tweetsToday = 0;
    const tomorrow = startOfDay(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    this.state.dailyResetTimestamp = tomorrow;

    await this.saveState();
    logger.info(
      `✅ Daily reset completed. Next reset: ${tomorrow.toISOString()}`
    );
  }

  /**
   * Force hourly reset (for debugging)
   */
  public async forceHourlyReset(): Promise<void> {
    const now = new Date();
    logger.info(`🕐 Forcing hourly reset...`);
    logger.info(`📊 Current hourly tweet count: ${this.state.tweetsThisHour}`);

    this.state.tweetsThisHour = 0;
    const nextHour = new Date(now);
    nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
    this.state.hourlyResetTimestamp = nextHour;

    await this.saveState();
    logger.info(
      `✅ Hourly reset completed. Next reset: ${nextHour.toISOString()}`
    );
  }

  /**
   * Force cleanup of old processed surges (for startup cleanup)
   */
  public async forceCleanupOldSurges(): Promise<void> {
    const now = new Date();
    const cutoffTime = new Date(
      now.getTime() - this.duplicatePreventionHours * 2 * 60 * 60 * 1000
    ); // 2x prevention window

    const initialCount = this.state.processedSurges.length;
    this.state.processedSurges = this.state.processedSurges.filter(
      (surge) => surge.timestamp > cutoffTime
    );

    const removedCount = initialCount - this.state.processedSurges.length;
    if (removedCount > 0) {
      await this.saveState();
      logger.info(`🗑️ Force cleaned up ${removedCount} old processed surges`);
    }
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

import { priceFetcher } from "../services/priceFetcher";
import { surgeDetector } from "../services/surgeDetector";
import { aiAnalyzer } from "../services/aiAnalyzer";
import { twitterBot } from "../services/twitterBot";
import { stateManager } from "../services/stateManager";
import { config } from "../config";
import {
  logger,
  logBotStarted,
  logBotStopped,
  logCronExecution,
  logDuplicateSkipped,
  logAPIError,
} from "../utils/logger";
import { SurgeDetection, AIAnalysis } from "../types";

export class BotOrchestrator {
  private isRunning: boolean = false;
  private cronInterval: NodeJS.Timeout | null = null;

  /**
   * Initialize the bot and all its services
   */
  public async initialize(): Promise<void> {
    try {
      logger.info("Initializing Crypto Surge Detection Bot...");

      // Initialize state manager
      await stateManager.initialize();

      // Test API connections
      await this.testConnections();

      logger.info("Bot initialization completed successfully");
    } catch (error) {
      logger.error("Failed to initialize bot:", error);
      throw error;
    }
  }

  /**
   * Start the bot with cron scheduling
   */
  public async start(): Promise<void> {
    if (this.isRunning) {
      logger.warn("Bot is already running");
      return;
    }

    this.isRunning = true;
    logBotStarted();

    // Run immediately on start
    await this.executeDetectionCycle();

    // Schedule recurring execution
    const intervalMs = config.bot.checkIntervalMinutes * 60 * 1000;
    this.cronInterval = setInterval(async () => {
      await this.executeDetectionCycle();
    }, intervalMs);

    logger.info(
      `Bot started with ${config.bot.checkIntervalMinutes}-minute intervals`
    );
  }

  /**
   * Stop the bot and cleanup
   */
  public async stop(): Promise<void> {
    if (!this.isRunning) {
      logger.warn("Bot is not running");
      return;
    }

    this.isRunning = false;

    if (this.cronInterval) {
      clearInterval(this.cronInterval);
      this.cronInterval = null;
    }

    logBotStopped();
    logger.info("Bot stopped successfully");
  }

  /**
   * Execute a complete detection cycle
   */
  public async executeDetectionCycle(): Promise<void> {
    const startTime = Date.now();
    let surgesFound = 0;
    let tweetsPosted = 0;

    try {
      logger.info("Starting surge detection cycle...");

      // Update last run timestamp
      await stateManager.updateLastRunTimestamp();

      // Step 1: Fetch current price data
      const priceData = await this.fetchPriceData();
      if (priceData.length === 0) {
        logger.warn("No price data available, skipping cycle");
        return;
      }

      // Step 2: Detect surges
      const rawSurges = surgeDetector.detectSurges(priceData);
      surgesFound = rawSurges.length;

      if (rawSurges.length === 0) {
        logger.info("No surges detected in this cycle");
        return;
      }

      // Step 3: Filter and prioritize surges
      const filteredSurges = surgeDetector.filterByMarketCap(rawSurges);
      const prioritizedSurges = surgeDetector.prioritizeSurges(filteredSurges);

      // Step 4: Check for duplicates and rate limits
      const validSurges = this.filterValidSurges(prioritizedSurges);

      if (validSurges.length === 0) {
        logger.info("No valid surges to process after filtering");
        return;
      }

      // Step 5: Analyze and tweet valid surges
      tweetsPosted = await this.processValidSurges(validSurges);
    } catch (error) {
      logger.error("Error in detection cycle:", error);
    } finally {
      const duration = Date.now() - startTime;
      logCronExecution(duration, surgesFound, tweetsPosted);
    }
  }

  /**
   * Fetch price data from multiple sources
   */
  private async fetchPriceData() {
    try {
      // Fetch top coins by market cap
      const topCoins = await priceFetcher.fetchTopCoins(100);

      // Also fetch trending coins for more opportunities
      const trendingCoins = await priceFetcher.fetchTrendingCoins();

      // Combine and deduplicate
      const allCoins = [...topCoins];
      const seenIds = new Set(topCoins.map((coin) => coin.id));

      for (const coin of trendingCoins) {
        if (!seenIds.has(coin.id)) {
          allCoins.push(coin);
          seenIds.add(coin.id);
        }
      }

      logger.info(`Fetched price data for ${allCoins.length} cryptocurrencies`);
      return allCoins;
    } catch (error) {
      logAPIError("Price Fetching", error as Error);
      return [];
    }
  }

  /**
   * Filter surges to remove duplicates and check rate limits
   */
  private filterValidSurges(surges: SurgeDetection[]): SurgeDetection[] {
    const validSurges: SurgeDetection[] = [];

    for (const surge of surges) {
      // Check for duplicates
      if (
        stateManager.isDuplicateSurge(surge.token.symbol, surge.surgePercentage)
      ) {
        logDuplicateSkipped(surge.token.symbol, new Date());
        continue;
      }

      // Check rate limits
      if (!stateManager.canPostTweet()) {
        logger.info(
          `Rate limit reached (${config.bot.maxTweetsPerHour}/hour), skipping remaining surges`
        );
        break;
      }

      validSurges.push(surge);
    }

    return validSurges;
  }

  /**
   * Process valid surges with AI analysis and tweet posting
   */
  private async processValidSurges(surges: SurgeDetection[]): Promise<number> {
    let tweetsPosted = 0;

    for (const surge of surges) {
      try {
        // Check rate limit again (in case it changed during processing)
        if (!stateManager.canPostTweet()) {
          logger.info("Rate limit reached during processing, stopping");
          break;
        }

        // AI analysis
        let analysis: AIAnalysis;
        try {
          analysis = await aiAnalyzer.analyzeSurge(surge);
        } catch (error) {
          logger.warn(
            `AI analysis failed for ${surge.token.symbol}, using fallback`
          );
          analysis = aiAnalyzer.generateFallbackAnalysis(surge);
        }

        // Post tweet
        try {
          const tweetId = await twitterBot.postSurgeTweet(surge, analysis);

          // Record the surge as processed
          await stateManager.recordProcessedSurge(
            surge.token.symbol,
            surge.surgePercentage,
            tweetId
          );

          // Increment tweet counter
          await stateManager.incrementTweetCount();

          tweetsPosted++;

          // Add delay between tweets to avoid rate limits
          if (tweetsPosted < surges.length) {
            logger.info("Waiting 30 seconds before next tweet...");
            await this.delay(30000);
          }
        } catch (error) {
          logAPIError("Tweet Posting", error as Error);

          // Still record as processed to avoid retry loops
          await stateManager.recordProcessedSurge(
            surge.token.symbol,
            surge.surgePercentage
          );
        }
      } catch (error) {
        logger.error(
          `Failed to process surge for ${surge.token.symbol}:`,
          error
        );
      }
    }

    return tweetsPosted;
  }

  /**
   * Test all API connections
   */
  private async testConnections(): Promise<void> {
    logger.info("Testing API connections...");

    // Test Twitter connection
    const twitterOk = await twitterBot.testConnection();
    if (!twitterOk) {
      throw new Error("Twitter API connection failed");
    }

    // Test crypto API by fetching a small amount of data
    try {
      await priceFetcher.fetchTopCoins(5);
      logger.info("Crypto API connection successful");
    } catch (error) {
      throw new Error(`Crypto API connection failed: ${error}`);
    }

    // Test OpenAI by analyzing a dummy surge
    try {
      const dummySurge: SurgeDetection = {
        token: {
          id: "bitcoin",
          symbol: "BTC",
          name: "Bitcoin",
          current_price: 50000,
          price_change_1h: 5,
          price_change_24h: 10,
          volume_24h: 1000000000,
          market_cap: 1000000000000,
          last_updated: new Date(),
        },
        surgePercentage: 5,
        timeframe: "1hour",
        volumeIncrease: 1.5,
        timestamp: new Date(),
        significance: "medium",
      };

      await aiAnalyzer.analyzeSurge(dummySurge);
      logger.info("OpenAI API connection successful");
    } catch (error) {
      logger.warn("OpenAI API test failed, will use fallback analysis");
    }

    logger.info("API connection tests completed");
  }

  /**
   * Get bot status information
   */
  public getStatus(): {
    isRunning: boolean;
    state: any;
    config: any;
  } {
    return {
      isRunning: this.isRunning,
      state: stateManager.getState(),
      config: {
        checkIntervalMinutes: config.bot.checkIntervalMinutes,
        maxTweetsPerHour: config.bot.maxTweetsPerHour,
        surgeThresholds: {
          "10min": config.surgeDetection.threshold10Min,
          "30min": config.surgeDetection.threshold30Min,
          "1hour": config.surgeDetection.threshold1Hour,
        },
      },
    };
  }

  /**
   * Manual trigger for testing purposes
   */
  public async manualTrigger(): Promise<void> {
    if (!this.isRunning) {
      logger.warn("Bot is not running, but executing manual trigger anyway");
    }

    logger.info("Manual detection cycle triggered");
    await this.executeDetectionCycle();
  }

  /**
   * Utility delay function
   */
  private async delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

// Singleton instance
export const botOrchestrator = new BotOrchestrator();

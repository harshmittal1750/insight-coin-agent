import { priceFetcher } from "../services/priceFetcher";
import { surgeDetector } from "../services/surgeDetector";
import { aiAnalyzer } from "../services/aiAnalyzer";
import { twitterBot } from "../services/twitterBot";
import { stateManager } from "../services/stateManager";
import { enhancedAnalyzer } from "../services/enhancedAnalyzer";
import { threadPublisher } from "../services/threadPublisher";
import { premiumFeatures } from "../services/premiumFeatures";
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
   * Manual posting command with enhanced features
   */
  public async manualPost(
    options: {
      tier?: "basic" | "pro" | "vip" | "alpha";
      token?: string;
      forcePost?: boolean;
      testMode?: boolean;
    } = {}
  ): Promise<void> {
    const startTime = Date.now();

    try {
      logger.info("🎯 Manual posting command initiated");
      logger.info(`Options: ${JSON.stringify(options)}`);

      // Ensure state manager is initialized
      if (!this.isRunning) {
        await stateManager.initialize();
      }

      // Step 1: Get current price data
      const priceData = await this.fetchPriceData();
      if (priceData.length === 0) {
        logger.warn("No price data available for manual posting");
        return;
      }

      // Step 2: Find surges or use specific token
      let targetSurge: SurgeDetection | null = null;

      if (options.token) {
        // Look for specific token
        const tokenData = priceData.find(
          (p) =>
            p.symbol.toLowerCase() === options.token!.toLowerCase() ||
            p.id.toLowerCase() === options.token!.toLowerCase()
        );

        if (tokenData) {
          // Create a surge detection for the specific token (even if no surge)
          targetSurge = {
            token: tokenData,
            surgePercentage: Math.abs(tokenData.price_change_1h) || 2.5, // Use actual or minimum 2.5%
            timeframe: "1hour",
            volumeIncrease: 1.5,
            timestamp: new Date(),
            significance: "medium",
          };
          logger.info(`📌 Targeting specific token: ${tokenData.symbol}`);
        } else {
          logger.error(
            `❌ Token ${options.token} not found in current price data`
          );
          return;
        }
      } else {
        // Find current surges
        const rawSurges = surgeDetector.detectSurges(priceData);

        if (rawSurges.length === 0) {
          // No surges found, find the best available token that hasn't been posted recently
          const sortedTokens = priceData
            .sort(
              (a, b) =>
                Math.abs(b.price_change_1h) - Math.abs(a.price_change_1h)
            )
            .slice(0, 10); // Check top 10 performers

          let selectedToken = null;

          for (const token of sortedTokens) {
            const testSurgePercentage = Math.abs(token.price_change_1h);

            // Skip if this token was recently posted (unless forced)
            if (
              !options.forcePost &&
              stateManager.isDuplicateSurge(token.symbol, testSurgePercentage)
            ) {
              logger.info(
                `⏭️ Skipping ${token.symbol} (${token.price_change_1h.toFixed(
                  2
                )}%) - recently posted`
              );
              continue;
            }

            selectedToken = token;
            break;
          }

          if (selectedToken) {
            targetSurge = {
              token: selectedToken,
              surgePercentage: Math.abs(selectedToken.price_change_1h),
              timeframe: "1hour",
              volumeIncrease: 1.5,
              timestamp: new Date(),
              significance: "medium",
            };

            logger.info(
              `📊 No active surges, using available performer: ${
                selectedToken.symbol
              } (${selectedToken.price_change_1h.toFixed(2)}%)`
            );
          } else {
            logger.warn(
              "❌ No available tokens found (all recent performers already posted). Use --force to override."
            );
            return;
          }
        } else {
          // Use the most significant surge
          const prioritizedSurges = surgeDetector.prioritizeSurges(rawSurges);
          targetSurge = prioritizedSurges[0] || null;
          if (targetSurge) {
            logger.info(
              `🚀 Found ${rawSurges.length} surges, using: ${targetSurge.token.symbol}`
            );
          }
        }
      }

      if (!targetSurge) {
        logger.error("❌ No suitable token found for posting");
        return;
      }

      // Step 3: Check for duplicates and rate limits (unless forced or test mode)
      if (!options.forcePost && !options.testMode) {
        // For specific tokens, still check duplicates here as a final check
        if (
          options.token &&
          stateManager.isDuplicateSurge(
            targetSurge.token.symbol,
            targetSurge.surgePercentage
          )
        ) {
          logDuplicateSkipped(targetSurge.token.symbol, new Date());
          logger.warn(
            `⏭️ Skipping duplicate post for ${targetSurge.token.symbol}. Use --force to override.`
          );
          return;
        }

        if (!stateManager.canPostTweet()) {
          logger.warn(
            `⏳ Rate limit reached. Wait until next hour or use --testMode.`
          );
          return;
        }
      }

      // Step 4: Generate content based on tier
      const tier = options.tier || "pro"; // Default to pro tier

      if (tier === "basic") {
        // Basic single tweet
        const analysis = await aiAnalyzer.analyzeSurge(targetSurge);

        if (options.testMode) {
          this.logTestTweet(targetSurge, analysis);
        } else {
          const tweetId = await twitterBot.postSurgeTweet(
            targetSurge,
            analysis
          );
          await stateManager.recordProcessedSurge(
            targetSurge.token.symbol,
            targetSurge.surgePercentage,
            tweetId
          );
          await stateManager.incrementTweetCount();
        }
      } else {
        // Enhanced thread posting
        const enhancedAnalysis =
          await enhancedAnalyzer.generateEnhancedAnalysis(targetSurge);

        const threadOptions = {
          includeCharts: tier === "vip" || tier === "alpha",
          addPolls: tier === "pro" || tier === "vip" || tier === "alpha",
          tagInfluencers: tier === "alpha",
          includeDisclaimer: true,
        };

        if (options.testMode) {
          this.logTestThread(targetSurge, enhancedAnalysis, tier);
        } else {
          const tweetIds = await threadPublisher.postEnhancedThread(
            targetSurge,
            enhancedAnalysis,
            threadOptions
          );

          const mainTweetId = tweetIds[0];
          await stateManager.recordProcessedSurge(
            targetSurge.token.symbol,
            targetSurge.surgePercentage,
            mainTweetId
          );
          await stateManager.incrementTweetCount();

          logger.info(
            `✅ Posted ${tier.toUpperCase()} thread with ${
              tweetIds.length
            } tweets`
          );

          // Post premium teasers for lower tiers
          if (tier !== "alpha") {
            const teasers = premiumFeatures.generatePremiumTeasers(targetSurge);
            logger.info(`💎 Premium teasers available: ${teasers.length}`);
          }
        }
      }

      const duration = Date.now() - startTime;
      logger.info(`✅ Manual post completed in ${duration}ms`);
    } catch (error) {
      logger.error("❌ Manual posting failed:", error);
      throw error;
    }
  }

  /**
   * Test mode - log what would be posted without actually posting
   */
  private logTestTweet(surge: SurgeDetection, analysis: AIAnalysis): void {
    logger.info("\n🧪 TEST MODE - Would post this tweet:");
    logger.info("─".repeat(50));

    const content =
      `🚀 $${surge.token.symbol} SURGE ALERT!\n\n` +
      `📈 +${surge.surgePercentage.toFixed(2)}% in ${surge.timeframe}\n` +
      `💰 Current Price: $${surge.token.current_price.toLocaleString()}\n` +
      `🔍 ${analysis.summary}\n\n` +
      `#Crypto #PriceSurge #${surge.token.symbol}`;

    console.log(content);
    logger.info("─".repeat(50));
    logger.info(`📊 Analysis: ${JSON.stringify(analysis, null, 2)}`);
  }

  /**
   * Test mode - log what thread would be posted
   */
  private logTestThread(
    surge: SurgeDetection,
    analysis: any,
    tier: string
  ): void {
    logger.info(
      `\n🧪 TEST MODE - Would post this ${tier.toUpperCase()} thread:`
    );
    logger.info("─".repeat(50));

    analysis.threadContent.forEach((tweet: string, index: number) => {
      console.log(`🧵 ${index + 1}/${analysis.threadContent.length} ${tweet}`);
      console.log("");
    });

    logger.info("─".repeat(50));
    logger.info(`📊 Technical Analysis:`);
    console.log(JSON.stringify(analysis.technicalAnalysis, null, 2));

    logger.info(`🔗 On-Chain Metrics:`);
    console.log(JSON.stringify(analysis.onChainMetrics, null, 2));
  }

  /**
   * List available tokens for manual posting
   */
  public async listAvailableTokens(): Promise<void> {
    try {
      logger.info("📋 Fetching available tokens...");

      const priceData = await this.fetchPriceData();
      const topPerformers = priceData
        .sort(
          (a, b) => Math.abs(b.price_change_1h) - Math.abs(a.price_change_1h)
        )
        .slice(0, 20);

      logger.info("\n🎯 Top 20 tokens by recent price movement:");
      logger.info("─".repeat(60));

      topPerformers.forEach((token, index) => {
        const change = token.price_change_1h;
        const emoji = change > 0 ? "🟢" : "🔴";
        const symbol = token.symbol.padEnd(8);
        const price = `$${token.current_price.toLocaleString()}`.padEnd(12);
        const changeStr = `${change > 0 ? "+" : ""}${change.toFixed(2)}%`;

        console.log(
          `${(index + 1)
            .toString()
            .padStart(2)}. ${emoji} ${symbol} ${price} ${changeStr}`
        );
      });

      logger.info("─".repeat(60));
      logger.info(
        "💡 Use: npm run start post -- --token=<SYMBOL> to post about a specific token"
      );
    } catch (error) {
      logger.error("❌ Failed to list tokens:", error);
    }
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

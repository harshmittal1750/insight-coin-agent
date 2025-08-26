import { enhancedPriceFetcher } from "../services/enhancedPriceFetcher";
import { surgeDetector } from "../services/surgeDetector";
import { aiAnalyzer } from "../services/aiAnalyzer";
import { twitterBot } from "../services/twitterBot";
import { stateManager } from "../services/stateManager";
// Thread functionality removed as not currently needed
// import { threadPublisher } from "../services/threadPublisher";
import { premiumFeatures } from "../services/premiumFeatures";
import { plotlyChartGenerator } from "../services/plotlyChartGenerator";
import { featureManager } from "../services/featureManager";
import { config } from "../config";
import {
  logger,
  logBotStarted,
  logBotStopped,
  logCronExecution,
  logDuplicateSkipped,
  logAPIError,
} from "../utils/logger";
import { SurgeDetection, AIAnalysis, FeatureType, PriceData } from "../types";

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

      // Step 3: Filter and prioritize surges (use lower threshold for gem hunting)
      const minMarketCap = parseInt(
        process.env.SURGE_MIN_MARKET_CAP || "250000"
      ); // $250K for aggressive gem hunting
      const filteredSurges = surgeDetector.filterByMarketCap(
        rawSurges,
        minMarketCap
      );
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
   * Fetch enhanced price data from multiple sources including DEX data
   */
  private async fetchPriceData(): Promise<PriceData[]> {
    try {
      logger.info("🔍 Fetching enhanced price data from multiple sources...");

      // Use enhanced price fetcher for comprehensive data
      const result = await enhancedPriceFetcher.getComprehensiveTokenData();

      // Log detailed information about data sources
      logger.info(`📊 Enhanced price data summary:`);
      logger.info(`   🎯 Total tokens: ${result.stats.total}`);
      logger.info(`   🏛️ Established (>$1B): ${result.stats.established}`);
      logger.info(`   📈 Trending (>5% change): ${result.stats.trending}`);
      logger.info(`   🆕 New tokens: ${result.stats.new}`);
      logger.info(`   🐸 Memecoins: ${result.stats.memecoins}`);
      logger.info(`   💎 Low-medium cap: ${result.stats.lowMediumCap}`);

      result.sources.forEach((source) => {
        logger.info(
          `   📡 ${source.name}: ${source.tokens} tokens${
            source.networks ? ` (${source.networks.join(", ")})` : ""
          }`
        );
      });

      // Clean up old charts while we're at it
      plotlyChartGenerator.cleanupOldCharts(24);

      return result.tokens;
    } catch (error) {
      logAPIError("Enhanced Price Fetching", error as Error);

      // Fallback to basic mode of enhanced fetcher
      logger.warn("Falling back to basic enhanced fetching...");
      try {
        const fallbackResult = await enhancedPriceFetcher.getEnhancedTokenData({
          includeTrending: true,
          includeNew: true,
          includeMemecoins: true,
          networks: [
            "solana",
            "eth",
            "base",
            "arbitrum",
            "polygon_pos",
            "bsc",
            "avax",
            "optimism",
          ],
          maxTokensPerNetwork: 50,
          marketCapRange: {
            min: 10_000_000, // Minimum $10M market cap
          },
        });
        logger.info(
          `💾 Fallback: Fetched ${fallbackResult.tokens.length} tokens`
        );
        return fallbackResult.tokens;
      } catch (fallbackError) {
        logAPIError("Fallback Enhanced Price Fetching", fallbackError as Error);
        return [];
      }
    }
  }

  /**
   * Try to get enhanced token data for chart generation and tweet enhancement
   */
  private tryGetEnhancedTokenData(token: PriceData): any {
    console.log(
      `🔍 Extracting enhanced data for token: ${token.symbol} (ID: ${token.id})`
    );

    // If the token ID contains network info (common in enhanced tokens), extract it
    if (token.id.includes("_")) {
      const parts = token.id.split("_");
      if (parts.length >= 2) {
        const network = parts[0];
        let address = parts[1];

        console.log(
          `   📡 Extracted from ID - Network: ${network}, Address: ${address}`
        );

        return {
          network: network,
          address: address,
          pool_address: address, // Might be pool address for DEX tokens
        };
      }
    }

    // Try to extract from token symbol or name if it has network indicators
    const symbolLower = token.symbol?.toLowerCase() || "";
    const nameLower = token.name?.toLowerCase() || "";

    console.log(
      `   🔍 Checking symbol/name patterns: ${symbolLower} / ${nameLower}`
    );

    // Common network patterns in token names/symbols
    if (symbolLower.includes("sol") || nameLower.includes("solana")) {
      console.log(`   🟣 Detected Solana from name/symbol`);
      return { network: "solana" };
    } else if (symbolLower.includes("eth") || nameLower.includes("ethereum")) {
      console.log(`   🟦 Detected Ethereum from name/symbol`);
      return { network: "eth" };
    } else if (symbolLower.includes("base") || nameLower.includes("base")) {
      console.log(`   🔵 Detected Base from name/symbol`);
      return { network: "base" };
    } else if (symbolLower.includes("arb") || nameLower.includes("arbitrum")) {
      console.log(`   🔷 Detected Arbitrum from name/symbol`);
      return { network: "arbitrum" };
    } else if (symbolLower.includes("matic") || nameLower.includes("polygon")) {
      console.log(`   🟪 Detected Polygon from name/symbol`);
      return { network: "polygon_pos" };
    } else if (
      symbolLower.includes("bnb") ||
      nameLower.includes("bsc") ||
      nameLower.includes("binance")
    ) {
      console.log(`   🟨 Detected BSC from name/symbol`);
      return { network: "bsc" };
    }

    // Check if it's from our enhanced price fetcher results
    // These tokens should have proper network info in their metadata
    if (token.id.startsWith("solana_") || token.id.startsWith("sol_")) {
      console.log(`   🟣 Detected Solana from token ID prefix`);
      return { network: "solana", address: token.id.split("_")[1] || null };
    }
    if (token.id.startsWith("eth_") || token.id.startsWith("ethereum_")) {
      console.log(`   🟦 Detected Ethereum from token ID prefix`);
      return { network: "eth", address: token.id.split("_")[1] || null };
    }
    if (token.id.startsWith("base_")) {
      console.log(`   🔵 Detected Base from token ID prefix`);
      return { network: "base", address: token.id.split("_")[1] || null };
    }

    console.log(`   ❌ No network detected for ${token.symbol}`);
    // Default to null if we can't determine network
    return null;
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
        const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
        logger.info(
          `📱 Twitter daily limit reached (${rateLimitStatus.current}/${rateLimitStatus.max}), skipping remaining surges`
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
          const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
          logger.info(
            `📱 Twitter daily limit reached during processing (${rateLimitStatus.current}/${rateLimitStatus.max}), stopping`
          );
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

        // Try to generate chart if this is a DEX token with pool data
        let chartResult = null;
        try {
          const enhancedToken = this.tryGetEnhancedTokenData(surge.token);
          if (enhancedToken?.network && enhancedToken?.pool_address) {
            logger.info(`📊 Generating chart for ${surge.token.symbol}...`);

            // Generate awesome Plotly chart first
            try {
              chartResult = await plotlyChartGenerator.generateSurgeChart(
                enhancedToken.network,
                enhancedToken.pool_address,
                surge.token.symbol,
                {
                  startTime: new Date(Date.now() - 24 * 60 * 60 * 1000), // 24 hours ago
                  endTime: new Date(),
                  startPrice:
                    surge.token.current_price *
                    (1 - surge.surgePercentage / 100),
                  currentPrice: surge.token.current_price,
                  percentChange: surge.surgePercentage,
                }
              );
            } catch (plotlyChartError) {
              logger.warn("Plotly chart generator failed, trying fallbacks...");
              // Fallback to improved chart generator
              try {
                const { improvedChartGenerator } = await import(
                  "../services/improvedChartGenerator"
                );
                chartResult = await improvedChartGenerator.generateSurgeChart(
                  enhancedToken.network,
                  enhancedToken.pool_address,
                  surge.token.symbol,
                  {
                    startTime: new Date(Date.now() - 24 * 60 * 60 * 1000),
                    endTime: new Date(),
                    startPrice:
                      surge.token.current_price *
                      (1 - surge.surgePercentage / 100),
                    currentPrice: surge.token.current_price,
                    percentChange: surge.surgePercentage,
                  }
                );
                logger.info("✅ Improved chart generator fallback succeeded");
              } catch (improvedError) {
                // Final fallback to original chart generator
                try {
                  const { chartGenerator } = await import(
                    "../services/chartGenerator"
                  );
                  chartResult = await chartGenerator.generateSurgeChart(
                    enhancedToken.network,
                    enhancedToken.pool_address,
                    surge.token.symbol,
                    {
                      startTime: new Date(Date.now() - 24 * 60 * 60 * 1000),
                      endTime: new Date(),
                      startPrice:
                        surge.token.current_price *
                        (1 - surge.surgePercentage / 100),
                      currentPrice: surge.token.current_price,
                      percentChange: surge.surgePercentage,
                    }
                  );
                  logger.info("✅ Original chart generator fallback succeeded");
                } catch (finalError) {
                  logger.warn("All chart generators failed:", finalError);
                }
              }
            }

            if (chartResult) {
              logger.info(`✅ Chart generated: ${chartResult.filename}`);
            } else {
              logger.info("📊 No chart generated, continuing without image");
            }
          }
        } catch (chartError) {
          logger.warn(
            `Failed to generate chart for ${surge.token.symbol}:`,
            chartError
          );
          // Continue without chart - this is not critical
        }

        // Post tweet (with chart if available)
        try {
          const enhancedToken = this.tryGetEnhancedTokenData(surge.token);
          const tweetId = await twitterBot.postSurgeTweet(
            surge,
            analysis,
            chartResult?.imagePath,
            enhancedToken
          );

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
            direction: tokenData.price_change_1h >= 0 ? "up" : "down",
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
              direction: selectedToken.price_change_1h >= 0 ? "up" : "down",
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
          const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
          logger.warn(
            `⏳ Twitter rate limit reached: ${rateLimitStatus.current}/${rateLimitStatus.max} daily tweets used. ` +
              `Resets at ${rateLimitStatus.resetTime.toLocaleTimeString()}. Use --testMode to override.`
          );
          return;
        }
      }

      // Step 4: Generate content based on tier
      const tier = options.tier || "pro"; // Default to pro tier

      if (tier === "basic") {
        // Basic single tweet
        const analysis = await aiAnalyzer.analyzeSurge(targetSurge, "enhanced");

        if (options.testMode) {
          this.logTestTweet(targetSurge, analysis);
        } else {
          const enhancedToken = this.tryGetEnhancedTokenData(targetSurge.token);
          const tweetId = await twitterBot.postSurgeTweet(
            targetSurge,
            analysis,
            undefined,
            enhancedToken
          );
          await stateManager.recordProcessedSurge(
            targetSurge.token.symbol,
            targetSurge.surgePercentage,
            tweetId
          );
          await stateManager.incrementTweetCount();
        }
      } else {
        // Enhanced analysis for thread posting
        const enhancedAnalysis = await aiAnalyzer.analyzeSurge(
          targetSurge,
          "enhanced"
        );

        const threadOptions = {
          includeCharts: tier === "vip" || tier === "alpha",
          addPolls: tier === "pro" || tier === "vip" || tier === "alpha",
          tagInfluencers: tier === "alpha",
          includeDisclaimer: true,
        };

        if (options.testMode) {
          this.logTestTweet(targetSurge, enhancedAnalysis);
        } else {
          // Post enhanced single tweet instead of thread (threads disabled for now)
          const enhancedToken = this.tryGetEnhancedTokenData(targetSurge.token);
          const tweetId = await twitterBot.postSurgeTweet(
            targetSurge,
            enhancedAnalysis,
            undefined, // No image for now
            enhancedToken
          );

          await stateManager.recordProcessedSurge(
            targetSurge.token.symbol,
            targetSurge.surgePercentage,
            tweetId
          );
          await stateManager.incrementTweetCount();

          logger.info(
            `✅ Posted enhanced ${tier.toUpperCase()} tweet for ${targetSurge.token.symbol}`
          );

          // Premium teasers can still be posted as separate tweets if needed
          if (tier !== "alpha" && Math.random() < 0.3) {
            // 30% chance for variety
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
  // Thread functionality disabled - using single tweets only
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
      const testResult = await enhancedPriceFetcher.getEnhancedTokenData({
        networks: ["eth"],
        maxTokensPerNetwork: 5,
      });
      if (testResult.tokens.length > 0) {
        logger.info("Enhanced Crypto API connection successful");
      } else {
        throw new Error("No tokens returned from API test");
      }
    } catch (error) {
      throw new Error(`Enhanced Crypto API connection failed: ${error}`);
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
        direction: "up",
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
          "10min": config.features.price_surge.positiveThreshold10Min,
          "30min": config.features.price_surge.positiveThreshold30Min,
          "1hour": config.features.price_surge.positiveThreshold1Hour,
        },
      },
    };
  }

  /**
   * Manual feature posting command
   */
  public async manualFeaturePost(options: {
    featureType: string;
    token?: string;
    forcePost?: boolean;
    testMode?: boolean;
  }): Promise<void> {
    const startTime = Date.now();

    try {
      logger.info(`🎯 Manual feature posting: ${options.featureType}`);
      logger.info(`Options: ${JSON.stringify(options)}`);

      // Ensure state manager is initialized
      if (!this.isRunning) {
        await stateManager.initialize();
      }

      // Step 1: Get current price data
      const priceData = await this.fetchPriceData();
      if (priceData.length === 0) {
        logger.warn("No price data available for feature posting");
        return;
      }

      // Step 2: Import featureManager and get features by type
      const { featureManager } = await import("../services/featureManager");
      const detectedFeatures = await featureManager.getFeaturesByType(
        options.featureType as any,
        priceData
      );

      if (detectedFeatures.length === 0) {
        logger.warn(`No ${options.featureType} features detected`);
        return;
      }

      // Step 3: Filter features if token specified
      let targetFeature = detectedFeatures[0];
      if (options.token) {
        const tokenSpecificFeature = detectedFeatures.find(
          (feature) =>
            feature.token &&
            (feature.token.symbol.toLowerCase() ===
              options.token!.toLowerCase() ||
              feature.token.id.toLowerCase() === options.token!.toLowerCase())
        );

        if (tokenSpecificFeature) {
          targetFeature = tokenSpecificFeature;
          logger.info(`📌 Targeting specific token: ${options.token}`);
        } else {
          logger.warn(
            `❌ Token ${options.token} not found in ${options.featureType} features`
          );
          return;
        }
      }

      if (!targetFeature) {
        logger.error("❌ No target feature found");
        return;
      }

      // Step 4: Check for duplicates and rate limits (unless forced or test mode)
      if (!options.forcePost && !options.testMode) {
        if (
          stateManager.isDuplicateFeature(
            targetFeature.type,
            targetFeature.token?.symbol
          )
        ) {
          logger.warn(
            `⏭️ Skipping duplicate ${options.featureType} feature. Use --force to override.`
          );
          return;
        }

        if (!stateManager.canPostTweet()) {
          const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
          logger.warn(
            `⏳ Twitter rate limit reached: ${rateLimitStatus.current}/${rateLimitStatus.max} daily tweets used. ` +
              `Resets at ${rateLimitStatus.resetTime.toLocaleTimeString()}. Use --testMode to override.`
          );
          return;
        }
      }

      // Step 5: Generate analysis and post
      const { aiAnalyzer } = await import("../services/aiAnalyzer");

      // Convert feature to surge-like format for existing AI analyzer
      const surgeData = this.convertFeatureToSurgeFormat(targetFeature);
      const analysis = await aiAnalyzer.analyzeSurge(surgeData);

      if (options.testMode) {
        this.logTestFeature(targetFeature, analysis);
      } else {
        const enhancedToken = this.tryGetEnhancedTokenData(surgeData.token);
        const tweetId = await twitterBot.postSurgeTweet(
          surgeData,
          analysis,
          undefined,
          enhancedToken
        );

        await stateManager.recordProcessedFeature(
          targetFeature.id,
          targetFeature.type,
          targetFeature.token?.symbol,
          targetFeature.significance,
          tweetId
        );
        await stateManager.incrementTweetCount();

        logger.info(`✅ Posted ${options.featureType} feature successfully`);
      }

      const duration = Date.now() - startTime;
      logger.info(`✅ Manual feature post completed in ${duration}ms`);
    } catch (error) {
      logger.error("❌ Manual feature posting failed:", error);
      throw error;
    }
  }

  /**
   * Convert feature to surge format for compatibility with existing systems
   */
  private convertFeatureToSurgeFormat(feature: any): any {
    const baseData = {
      token: feature.token || {
        id: "unknown",
        symbol: "MARKET",
        name: "Market",
        current_price: 0,
        price_change_1h: 0,
        price_change_24h: 0,
        volume_24h: 0,
        market_cap: 0,
        last_updated: new Date(),
      },
      surgePercentage: 0,
      timeframe: "1hour" as const,
      volumeIncrease: 1,
      timestamp: feature.timestamp,
      significance: feature.significance,
      direction: "up" as const,
    };

    // Customize based on feature type
    switch (feature.type) {
      case "price_surge":
        return {
          ...baseData,
          surgePercentage: feature.surgePercentage,
          direction: feature.direction,
          timeframe: feature.timeframe,
          volumeIncrease: feature.volumeIncrease,
        };
      case "volume_spike":
        return {
          ...baseData,
          surgePercentage: feature.volumeIncreasePercentage,
          volumeIncrease: feature.volumeIncreasePercentage / 100,
        };
      case "market_trend":
        return {
          ...baseData,
          surgePercentage: feature.marketCapChange,
          direction: feature.marketCapChange > 0 ? "up" : "down",
        };
      default:
        return baseData;
    }
  }

  /**
   * Test mode - log what feature would be posted
   */
  private logTestFeature(feature: any, analysis: any): void {
    logger.info(`\n🧪 TEST MODE - Would post this ${feature.type} feature:`);
    logger.info("─".repeat(50));

    const content = this.generateFeatureContent(feature);
    console.log(content);
    logger.info("─".repeat(50));
    logger.info(`📊 Feature Details: ${JSON.stringify(feature, null, 2)}`);
    logger.info(`📊 Analysis: ${JSON.stringify(analysis, null, 2)}`);
  }

  /**
   * Generate content for different feature types
   */
  private generateFeatureContent(feature: any): string {
    switch (feature.type) {
      case "price_surge":
        return (
          `🚀 $${feature.token.symbol} ${
            feature.direction === "up" ? "SURGE" : "DROP"
          } ALERT!\n\n` +
          `📈 ${
            feature.direction === "up" ? "+" : ""
          }${feature.surgePercentage.toFixed(2)}% in ${feature.timeframe}\n` +
          `💰 Current Price: $${feature.token.current_price.toLocaleString()}\n` +
          `🔍 Significance: ${feature.significance}\n\n` +
          `#Crypto #${
            feature.direction === "up" ? "PriceSurge" : "PriceDrop"
          } #${feature.token.symbol}`
        );

      case "volume_spike":
        return (
          `📊 $${feature.token.symbol} VOLUME SPIKE!\n\n` +
          `🔥 Volume increased by ${feature.volumeIncreasePercentage.toFixed(
            0
          )}%\n` +
          `💰 Current Volume: $${feature.currentVolume.toLocaleString()}\n` +
          `📈 Unusual trading activity detected\n\n` +
          `#Crypto #VolumeSpike #${feature.token.symbol}`
        );

      case "market_trend":
        return (
          `🌊 MARKET TREND ALERT!\n\n` +
          `📈 ${feature.trendType.replace("_", " ").toUpperCase()} detected\n` +
          `🎯 ${feature.affectedTokens.length} tokens affected\n` +
          `📊 Average change: ${
            feature.marketCapChange > 0 ? "+" : ""
          }${feature.marketCapChange.toFixed(2)}%\n\n` +
          `#Crypto #MarketTrend #${feature.trendType}`
        );

      default:
        return (
          `🎯 ${feature.name}\n\n` +
          `📊 Feature: ${feature.type}\n` +
          `🔍 Significance: ${feature.significance}\n` +
          `⏰ Detected: ${feature.timestamp.toISOString()}\n\n` +
          `#Crypto #${feature.type}`
        );
    }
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
   * Generate and post weekly hot projects
   */
  public async postWeeklyHotProjects(): Promise<string | undefined> {
    try {
      logger.info("🔥 Starting weekly hot projects posting...");

      const { weeklyHotProjectsService } = await import(
        "../services/weeklyHotProjectsService"
      );
      const { TwitterApi } = await import("twitter-api-v2");
      const { config } = await import("../config");

      // Generate the weekly hot projects post
      const result =
        await weeklyHotProjectsService.generateWeeklyHotProjectsPost();

      // Create Twitter client
      const twitterClient = new TwitterApi({
        appKey: config.twitter.consumerKey,
        appSecret: config.twitter.consumerSecret,
        accessToken: config.twitter.accessToken,
        accessSecret: config.twitter.accessSecret,
      });

      // Prepare tweet options
      const tweetOptions: any = { text: result.tweetText };

      // Upload image if available
      if (result.imagePath) {
        const fs = require("fs");
        if (fs.existsSync(result.imagePath)) {
          logger.info(
            `📷 Uploading weekly hot projects chart: ${result.imagePath}`
          );
          const mediaId = await twitterClient.v1.uploadMedia(result.imagePath);
          tweetOptions.media = { media_ids: [mediaId] };
          logger.info(`✅ Chart uploaded with media ID: ${mediaId}`);
        }
      }

      // Post the tweet
      const finalResult = await twitterClient.v2.tweet(tweetOptions);

      logger.info(
        `✅ Weekly hot projects posted successfully! Tweet ID: ${finalResult.data?.id}`
      );
      logger.info(
        `📊 Featured ${result.projects.length} projects with avg gain: ${(
          result.projects.reduce((sum, p) => sum + p.change7d, 0) /
          result.projects.length
        ).toFixed(1)}%`
      );

      return finalResult.data?.id;
    } catch (error) {
      logger.error("Failed to post weekly hot projects:", error);
      throw error;
    }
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

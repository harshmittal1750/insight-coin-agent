import { enhancedPriceFetcher } from "../services/market-data";
import { surgeDetector } from "../services/detection";
import { aiAnalyzer } from "../services/detection";
import { twitterBot } from "../services/social";
import { telegramBot } from "../services/social";
import { stateManager } from "../services/state";
import { featureManager } from "../services/detection";
import { tokenSecurityChecker } from "../services/security";
import { contractVerifier, ContractVerifier } from "../services/security";
import { nansenService } from "../services/nansen";
import { statCardGenerator } from "../services/social";
import { databaseService } from "../services/database";
import { postDatabase } from "../services/database";
import { config } from "../config";
import {
  isLikelyMemecoin,
  isLikelyStablecoin,
  isLikelyLST,
} from "../utils/tokenUtils";
import {
  logger,
  logBotStarted,
  logBotStopped,
  logCronExecution,
  logDuplicateSkipped,
  logAPIError,
} from "../utils/logger";
import {
  SurgeDetection,
  AIAnalysis,
  FeatureType,
  PriceData,
  TweetPreview,
  ProcessedSurge,
  DepegAlert,
  VolumeSpikeAlert,
} from "../types";

export class BotOrchestrator {
  private isRunning: boolean = false;
  private cronInterval: NodeJS.Timeout | null = null;
  private previewMode: boolean = false; // Enable preview mode for manual posts

  /**
   * Initialize the bot and all its services
   */
  public async initialize(): Promise<void> {
    try {
      logger.info("Initializing Crypto Surge Detection Bot...");

      // Initialize state manager
      await stateManager.initialize();

      // Initialize MongoDB connection if enabled
      if (config.mongodb.enabled && config.mongodb.uri) {
        await databaseService.connect();
      }

      // Auto-cleanup old state on startup to prevent stale duplicates
      await this.performStartupCleanup();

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
      `Bot started with ${config.bot.checkIntervalMinutes}-minute intervals`,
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

    // Disconnect from MongoDB
    if (config.mongodb.enabled) {
      await databaseService.disconnect();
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
      logger.info("🔄 Starting surge detection cycle...");

      // Log current state for debugging
      const state = stateManager.getState();
      const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
      logger.info(
        `📊 Current state: ${state.tweetsToday} tweets today, ${state.tweetsThisHour} this hour, ${state.processedSurges.length} processed surges`,
      );
      logger.info(
        `📱 Rate limit: ${rateLimitStatus.current}/${rateLimitStatus.max} daily, ${rateLimitStatus.hourly.current}/${rateLimitStatus.hourly.max} hourly`,
      );

      // Update last run timestamp
      await stateManager.updateLastRunTimestamp();

      // Step 1: Fetch current price data
      const priceData = await this.fetchPriceData();
      if (priceData.length === 0) {
        logger.warn("No price data available, skipping cycle");
        return;
      }

      // Step 1b: Run volume spike detection (piggyback on fetched price data)
      try {
        await this.executeVolumeSpikeCheck(priceData);
      } catch (volumeError) {
        logger.warn("Volume spike check failed (non-critical):", volumeError);
      }

      // Step 2: Detect surges
      const rawSurges = surgeDetector.detectSurges(priceData);
      surgesFound = rawSurges.length;

      logger.info(
        `🎯 Detected ${surgesFound} raw surges from ${priceData.length} tokens`,
      );

      if (rawSurges.length === 0) {
        logger.info("No surges detected in this cycle");
        return;
      }

      // Log the detected surges for debugging
      rawSurges.forEach((surge, index) => {
        logger.info(
          `   ${index + 1}. ${surge.token.symbol}: ${surge.direction === "up" ? "+" : ""}${surge.surgePercentage.toFixed(2)}% (${surge.significance})`,
        );
      });

      // Step 3: Filter and prioritize surges
      const minMarketCap = parseInt(
        process.env.SURGE_MIN_MARKET_CAP || "250000",
      ); // $250K for aggressive gem hunting
      const filteredSurges = surgeDetector.filterByMarketCap(
        rawSurges,
        minMarketCap,
      );

      // Step 3.1: Filter by token age (skip tokens < MIN_TOKEN_AGE_HOURS old)
      const ageFilteredSurges = surgeDetector.filterByTokenAge(filteredSurges);

      // Step 3.2: Cluster correlated assets (prevent BTC+ETH+SOL spam)
      const declusteredSurges = surgeDetector.clusterCorrelatedSurges(ageFilteredSurges);

      const prioritizedSurges = surgeDetector.prioritizeSurges(declusteredSurges);

      // Step 4: Check for duplicates, rate limits, and cascade rules
      logger.info(
        `🔍 Filtering ${prioritizedSurges.length} prioritized surges...`,
      );
      const validSurges = this.filterValidSurges(prioritizedSurges);

      logger.info(
        `✅ ${validSurges.length} valid surges after filtering (${prioritizedSurges.length - validSurges.length} filtered out)`,
      );

      // Step 4.5: Contract verification for EVM tokens
      const contractVerifiedSurges =
        await this.filterByContractVerification(validSurges);

      logger.info(
        `🔒 ${contractVerifiedSurges.length} surges passed contract verification (${validSurges.length - contractVerifiedSurges.length} filtered out)`,
      );

      // Step 4.7: Enrich with Nansen smart money data (if enabled)
      let enrichedSurges = contractVerifiedSurges;
      if (config.nansen.enabled) {
        try {
          enrichedSurges =
            await nansenService.enrichSurges(contractVerifiedSurges);
          const enrichedCount = enrichedSurges.filter(
            (s) => s.smartMoney,
          ).length;
          logger.info(
            `🧠 Nansen: ${enrichedCount}/${contractVerifiedSurges.length} surges enriched with smart money data`,
          );
        } catch (nansenError) {
          logger.warn(
            "⚠️ Nansen enrichment failed (non-critical), proceeding without SM data:",
            nansenError,
          );
        }
      }

      if (enrichedSurges.length === 0) {
        logger.info(
          "❌ No valid surges to process after contract verification",
        );

        // Smart fallback: try to find any significant movement that hasn't been posted recently
        const fallbackSurge = await this.findFallbackSurge(prioritizedSurges);
        if (fallbackSurge) {
          logger.info(
            `🔄 Using fallback surge: ${fallbackSurge.token.symbol} (${fallbackSurge.surgePercentage.toFixed(2)}%)`,
          );
          // Enrich fallback surge too
          let enrichedFallback = fallbackSurge;
          if (config.nansen.enabled) {
            try {
              enrichedFallback =
                await nansenService.enrichSurge(fallbackSurge);
            } catch {
              // non-critical
            }
          }
          tweetsPosted = await this.processValidSurges(
            [enrichedFallback],
            1,
          );
        } else {
          logger.info("🚫 No fallback surges available, skipping cycle");
        }
        return;
      }

      // Step 5: Analyze and tweet valid surges (only 1 per cycle for hourly limit)
      tweetsPosted = await this.processValidSurges(enrichedSurges, 1); // Limit to 1 tweet per cycle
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
          }`,
        );
      });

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
          `💾 Fallback: Fetched ${fallbackResult.tokens.length} tokens`,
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
      `🔍 Extracting enhanced data for token: ${token.symbol} (ID: ${token.id})`,
    );

    // If the token ID contains network info (common in enhanced tokens), extract it
    if (token.id.includes("_")) {
      const parts = token.id.split("_");
      if (parts.length >= 2) {
        const network = parts[0];
        let address = parts[1];

        console.log(
          `   📡 Extracted from ID - Network: ${network}, Address: ${address}`,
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
      `   🔍 Checking symbol/name patterns: ${symbolLower} / ${nameLower}`,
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
   * Find a fallback surge when all regular surges are filtered as duplicates
   */
  private async findFallbackSurge(
    surges: SurgeDetection[],
  ): Promise<SurgeDetection | null> {
    // Look for surges that are significantly different from recent ones
    for (const surge of surges) {
      const recentSurges = stateManager
        .getState()
        .processedSurges.filter(
          (ps: ProcessedSurge) => ps.tokenSymbol === surge.token.symbol,
        )
        .filter((ps: ProcessedSurge) => {
          const hoursAgo =
            (Date.now() - ps.timestamp.getTime()) / (1000 * 60 * 60);
          return hoursAgo < 6; // Look at last 6 hours
        });

      if (recentSurges.length === 0) {
        // No recent surges for this token
        continue;
      }

      // Check if this surge is significantly larger than recent ones
      const maxRecentMagnitude = Math.max(
        ...recentSurges.map((rs: ProcessedSurge) =>
          Math.abs(rs.surgePercentage || 0),
        ),
      );
      const currentMagnitude = Math.abs(surge.surgePercentage);

      if (currentMagnitude > maxRecentMagnitude * 1.5) {
        // This surge is 50% larger than recent ones - worth posting
        logger.info(
          `📈 Fallback: ${surge.token.symbol} surge (${currentMagnitude.toFixed(2)}%) is 50% larger than recent max (${maxRecentMagnitude.toFixed(2)}%)`,
        );
        return surge;
      }
    }

    return null;
  }

  /**
   * Filter surges to remove duplicates and check rate limits
   */
  private filterValidSurges(surges: SurgeDetection[]): SurgeDetection[] {
    const validSurges: SurgeDetection[] = [];

    for (const surge of surges) {
      // Check for duplicates with direction awareness
      if (
        stateManager.isDuplicateSurge(
          surge.token.symbol,
          surge.surgePercentage,
          surge.direction,
        )
      ) {
        logDuplicateSkipped(surge.token.symbol, new Date());
        continue;
      }

      // Per-asset cadence gate — enforces the cooldown + daily cap so the
      // same token can't be posted 5× in 5 hours on a parabolic run. The
      // existing isDuplicateSurge check is too lenient for escalating moves
      // (>15% magnitude diff bypasses it); this check fills that gap.
      const cadence = stateManager.canPostAboutAsset(
        surge.token.symbol,
        surge.surgePercentage,
        surge.direction,
      );
      if (!cadence.allowed) {
        logger.info(
          `⏱️ Skipping ${surge.token.symbol}: ${cadence.reason}`,
        );
        continue;
      }

      // Check if token was part of a recent market-wide move (correlated)
      if (stateManager.isPartOfRecentMarketMove(surge.token.symbol)) {
        logger.info(
          `🔗 Skipping ${surge.token.symbol} — part of recent market-wide move`,
        );
        continue;
      }

      // Check cascade prevention rules (direction, network, token type diversity)
      const tokenType = isLikelyMemecoin(surge.token.symbol, surge.token.name)
        ? "memecoin"
        : isLikelyStablecoin(surge.token.symbol, surge.token.name)
          ? "stablecoin"
          : isLikelyLST(surge.token.symbol, surge.token.name)
            ? "lst"
            : "regular";

      if (
        stateManager.wouldViolateCascadeRules(
          surge.direction,
          surge.token.network,
          tokenType,
        )
      ) {
        logger.info(
          `⏭️ Skipping ${surge.token.symbol} — cascade prevention`,
        );
        continue; // Try next surge instead of stopping
      }

      // Check rate limits
      if (!stateManager.canPostTweet()) {
        const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
        logger.info(
          `📱 Twitter daily limit reached (${rateLimitStatus.current}/${rateLimitStatus.max}), skipping remaining surges`,
        );
        break;
      }

      validSurges.push(surge);
    }

    return validSurges;
  }

  /**
   * Filter surges by contract verification (only for EVM chains)
   */
  private async filterByContractVerification(
    surges: SurgeDetection[],
  ): Promise<SurgeDetection[]> {
    const verifiedSurges: SurgeDetection[] = [];

    for (const surge of surges) {
      try {
        // Check if this is a CoinGecko token (established tokens without underscores in ID)
        const isCoinGeckoToken = !surge.token.id.includes("_");

        if (isCoinGeckoToken) {
          logger.info(
            `✅ Including CoinGecko token ${surge.token.symbol} (${surge.token.id}) - established token, no verification needed`,
          );
          verifiedSurges.push(surge);
          continue;
        }

        // Extract enhanced token info to get network and contract address for DEX tokens
        const enhancedInfo = this.tryGetEnhancedTokenData(surge.token);

        // Skip verification for tokens without proper contract addresses
        if (!enhancedInfo?.network || !enhancedInfo?.address) {
          logger.info(
            `⏭️ Skipping DEX token ${surge.token.symbol} - no network/address info`,
          );
          continue; // Skip DEX tokens without proper contract info
        }

        // Check if the network supports contract verification
        if (!ContractVerifier.isSupportedChain(enhancedInfo.network)) {
          logger.info(
            `⏭️ Skipping DEX token ${surge.token.symbol} - unsupported network: ${enhancedInfo.network}`,
          );
          continue; // Skip DEX tokens from unsupported networks for safety
        }

        // Get chain ID for the network
        const chainId = ContractVerifier.getChainIdFromNetwork(
          enhancedInfo.network,
        );
        if (!chainId) {
          logger.warn(
            `❌ Could not determine chain ID for DEX token ${surge.token.symbol} on network: ${enhancedInfo.network}`,
          );
          continue; // Skip DEX tokens with unknown chain IDs
        }

        logger.info(
          `🔍 Verifying DEX contract for ${surge.token.symbol} on ${enhancedInfo.network} (${enhancedInfo.address})`,
        );

        // Verify the contract
        const verificationResult = await contractVerifier.verifyContract(
          enhancedInfo.address,
          chainId,
        );

        // Filter based on verification results
        if (verificationResult.verificationStatus === "error") {
          logger.warn(
            `❌ Contract verification failed for DEX token ${surge.token.symbol} - skipping`,
          );
          continue;
        }

        if (!verificationResult.isVerified) {
          logger.info(
            `❌ DEX contract not verified for ${surge.token.symbol} - filtering out`,
          );
          continue;
        }

        if (verificationResult.isProxy) {
          logger.info(
            `🔄 DEX contract is a proxy for ${surge.token.symbol} - filtering out`,
          );
          continue;
        }

        logger.info(
          `✅ DEX contract verified for ${surge.token.symbol} - including in surges`,
        );
        verifiedSurges.push(surge);
      } catch (error) {
        logger.error(
          `Error verifying contract for ${surge.token.symbol}:`,
          error,
        );
        // On error, skip the token to be safe
        continue;
      }
    }

    return verifiedSurges;
  }

  /**
   * Process valid surges with AI analysis and tweet posting
   */
  private async processValidSurges(
    surges: SurgeDetection[],
    maxTweets?: number,
  ): Promise<number> {
    let tweetsPosted = 0;
    const limit = maxTweets || surges.length; // Default to all surges if no limit specified

    logger.info(
      `📝 Processing up to ${limit} surge(s) from ${surges.length} valid surges`,
    );

    for (const surge of surges) {
      // Stop if we've reached the tweet limit for this cycle
      if (tweetsPosted >= limit) {
        logger.info(
          `⏸️ Reached tweet limit for this cycle (${tweetsPosted}/${limit})`,
        );
        break;
      }
      try {
        // Check rate limit again (in case it changed during processing)
        if (!stateManager.canPostTweet()) {
          const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
          logger.info(
            `📱 Twitter daily limit reached during processing (${rateLimitStatus.current}/${rateLimitStatus.max}), stopping`,
          );
          break;
        }

        // 🔒 Security Check: Verify token is not a scam before posting
        logger.info(`🔍 Running security check for ${surge.token.symbol}...`);
        const tokenInfo = tokenSecurityChecker.extractTokenInfo(surge.token);

        if (tokenInfo) {
          const securityResult = await tokenSecurityChecker.checkTokenSecurity(
            tokenInfo.network,
            tokenInfo.address,
          );

          // Log the security check results
          tokenSecurityChecker.logSecurityCheck(
            surge.token.symbol,
            securityResult,
          );

          // Skip if token is identified as a scam
          if (
            securityResult &&
            !tokenSecurityChecker.isTokenSafe(securityResult)
          ) {
            logger.warn(
              `🚨 SCAM DETECTED: Skipping ${surge.token.symbol} - Risk Level: ${securityResult.riskLevel}`,
            );
            logger.warn(`   Warnings: ${securityResult.warnings.join(", ")}`);

            // Record as processed to avoid retrying
            await stateManager.recordProcessedSurge(
              surge.token.symbol,
              surge.surgePercentage,
              undefined,
              surge.direction,
            );
            continue; // Skip to next surge
          }

          // If security check passed, log it
          if (securityResult) {
            logger.info(
              `✅ Security check passed for ${surge.token.symbol} (Risk: ${securityResult.riskLevel})`,
            );
          }
        } else {
          logger.info(
            `ℹ️ Could not extract token info for ${surge.token.symbol}, proceeding with caution`,
          );
        }

        // AI analysis
        let analysis: AIAnalysis;
        try {
          analysis = await aiAnalyzer.analyzeSurge(surge);
        } catch (error) {
          logger.warn(
            `AI analysis failed for ${surge.token.symbol}, using fallback`,
          );
          analysis = aiAnalyzer.generateFallbackAnalysis(surge);
        }

        // Generate stat card image
        let statCardPath: string | undefined;
        try {
          logger.info(`🎨 Generating stat card for ${surge.token.symbol}...`);
          const statCardResult = await statCardGenerator.generateStatCard({
            surge,
            analysis,
            botName: "Chain Alpha AI",
            botHandle: "@ChainAlphaAI",
          });
          statCardPath = statCardResult.imagePath;
          logger.info(`✅ Stat card generated: ${statCardPath}`);
        } catch (error) {
          logger.warn(
            `⚠️ Failed to generate stat card for ${surge.token.symbol}, posting without image:`,
            error,
          );
          statCardPath = undefined;
        }

        // Post tweet with stat card
        try {
          const tweetId = await twitterBot.postSurgeTweet(
            surge,
            analysis,
            statCardPath, // Include stat card image
          );

          logger.info(
            `✅ Tweet posted successfully (${tweetsPosted + 1}/${limit} for this cycle)`,
          );

          // Post to Telegram if enabled
          let telegramMessageId: number | undefined;
          if (config.telegram.enabled) {
            try {
              logger.info(
                `📱 Posting to Telegram channel for ${surge.token.symbol}...`,
              );
              telegramMessageId = await telegramBot.postSurgeAlert(
                surge,
                analysis,
                statCardPath, // Use the same stat card image
              );
              logger.info(
                `✅ Telegram alert posted successfully (Message ID: ${telegramMessageId})`,
              );
            } catch (telegramError) {
              // Log but don't fail the entire process if Telegram fails
              logger.warn(
                `⚠️ Failed to post to Telegram for ${surge.token.symbol}:`,
                telegramError,
              );
            }
          }

          // Save to database if enabled
          if (config.mongodb.enabled) {
            try {
              const enhancedToken = this.tryGetEnhancedTokenData(surge.token);
              await postDatabase.saveSurgePost(
                surge,
                analysis,
                tweetId,
                telegramMessageId,
                statCardPath,
                enhancedToken?.network,
                enhancedToken?.contractAddress,
              );
            } catch (dbError) {
              // Log but don't fail if database save fails
              logger.warn(
                `⚠️ Failed to save to database for ${surge.token.symbol}:`,
                dbError,
              );
            }
          }

          // ✅ SUCCESS - Record the surge as processed ONLY after successful post
          const surgeTokenType = isLikelyMemecoin(surge.token.symbol, surge.token.name)
            ? "memecoin" as const
            : isLikelyStablecoin(surge.token.symbol, surge.token.name)
              ? "stablecoin" as const
              : isLikelyLST(surge.token.symbol, surge.token.name)
                ? "lst" as const
                : "regular" as const;

          await stateManager.recordProcessedSurge(
            surge.token.symbol,
            surge.surgePercentage,
            tweetId,
            surge.direction,
            surge.token.network,
            surgeTokenType,
          );

          // Increment tweet counter
          await stateManager.incrementTweetCount();

          tweetsPosted++;

          // Break after first successful tweet to respect hourly limit
          if (tweetsPosted >= limit) {
            logger.info(`🕐 Hourly tweet limit reached, stopping cycle`);
            break;
          }
        } catch (error: any) {
          // Check if it's a rate limit error (429)
          const isRateLimitError =
            error?.code === 429 ||
            error?.statusCode === 429 ||
            error?.message?.includes("429") ||
            error?.message?.toLowerCase().includes("rate limit");

          if (isRateLimitError) {
            logger.warn(
              `⏳ Twitter rate limit (429) for ${surge.token.symbol} - Will retry in next cycle`,
            );
            // DON'T mark as processed - allow retry when rate limit resets
            break; // Stop processing more surges this cycle
          } else {
            // For other errors, log and mark as processed to avoid infinite retries
            logAPIError("Tweet Posting", error as Error);
            logger.warn(
              `❌ Marking ${surge.token.symbol} as processed to avoid retry loop`,
            );

            await stateManager.recordProcessedSurge(
              surge.token.symbol,
              surge.surgePercentage,
              undefined,
              surge.direction,
            );
          }
        }
      } catch (error) {
        logger.error(
          `Failed to process surge for ${surge.token.symbol}:`,
          error,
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
    } = {},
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
            p.id.toLowerCase() === options.token!.toLowerCase(),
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
            `❌ Token ${options.token} not found in current price data`,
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
                Math.abs(b.price_change_1h) - Math.abs(a.price_change_1h),
            )
            .slice(0, 10); // Check top 10 performers

          let selectedToken = null;

          for (const token of sortedTokens) {
            const testSurgePercentage = Math.abs(token.price_change_1h);

            // Skip if this token was recently posted (unless forced)
            const direction = token.price_change_1h >= 0 ? "up" : "down";
            if (
              !options.forcePost &&
              stateManager.isDuplicateSurge(
                token.symbol,
                testSurgePercentage,
                direction,
              )
            ) {
              logger.info(
                `⏭️ Skipping ${token.symbol} (${token.price_change_1h.toFixed(
                  2,
                )}%) - recently posted`,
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
              } (${selectedToken.price_change_1h.toFixed(2)}%)`,
            );
          } else {
            logger.warn(
              "❌ No available tokens found (all recent performers already posted). Use --force to override.",
            );
            return;
          }
        } else {
          // Use the most significant surge
          const prioritizedSurges = surgeDetector.prioritizeSurges(rawSurges);
          targetSurge = prioritizedSurges[0] || null;
          if (targetSurge) {
            logger.info(
              `🚀 Found ${rawSurges.length} surges, using: ${targetSurge.token.symbol}`,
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
            targetSurge.surgePercentage,
            targetSurge.direction,
          )
        ) {
          logDuplicateSkipped(targetSurge.token.symbol, new Date());
          logger.warn(
            `⏭️ Skipping duplicate post for ${targetSurge.token.symbol}. Use --force to override.`,
          );
          return;
        }

        if (!stateManager.canPostTweet()) {
          const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
          logger.warn(
            `⏳ Twitter rate limit reached: ${rateLimitStatus.current}/${rateLimitStatus.max} daily tweets used. ` +
              `Resets at ${rateLimitStatus.resetTime.toLocaleTimeString()}. Use --testMode to override.`,
          );
          return;
        }
      }

      // Step 4: Security Check (unless in test mode or forced)
      if (!options.testMode && !options.forcePost) {
        logger.info(
          `🔍 Running security check for ${targetSurge.token.symbol}...`,
        );
        const tokenInfo = tokenSecurityChecker.extractTokenInfo(
          targetSurge.token,
        );

        if (tokenInfo) {
          const securityResult = await tokenSecurityChecker.checkTokenSecurity(
            tokenInfo.network,
            tokenInfo.address,
          );

          // Log the security check results
          tokenSecurityChecker.logSecurityCheck(
            targetSurge.token.symbol,
            securityResult,
          );

          // Skip if token is identified as a scam
          if (
            securityResult &&
            !tokenSecurityChecker.isTokenSafe(securityResult)
          ) {
            logger.error(
              `🚨 SCAM DETECTED: Cannot post ${targetSurge.token.symbol} - Risk Level: ${securityResult.riskLevel}`,
            );
            logger.error(`   Warnings: ${securityResult.warnings.join(", ")}`);
            logger.info("   Use --force to override security check");
            return;
          }

          // If security check passed, log it
          if (securityResult) {
            logger.info(
              `✅ Security check passed for ${targetSurge.token.symbol} (Risk: ${securityResult.riskLevel})`,
            );
          }
        } else {
          logger.info(
            `ℹ️ Could not extract token info for ${targetSurge.token.symbol}, proceeding with caution`,
          );
        }
      } else if (options.forcePost) {
        logger.warn("⚠️ Security check bypassed (--force flag used)");
      }

      // Step 5: Generate content based on tier
      const tier = options.tier || "pro"; // Default to pro tier

      if (tier === "basic") {
        // Basic single tweet
        const analysis = await aiAnalyzer.analyzeSurge(targetSurge, "enhanced");

        if (options.testMode) {
          this.logTestTweet(targetSurge, analysis);
        } else {
          const tweetId = await twitterBot.postSurgeTweet(
            targetSurge,
            analysis,
          );
          await stateManager.recordProcessedSurge(
            targetSurge.token.symbol,
            targetSurge.surgePercentage,
            tweetId,
            targetSurge.direction,
          );
          await stateManager.incrementTweetCount();
        }
      } else {
        // Enhanced analysis for thread posting
        const enhancedAnalysis = await aiAnalyzer.analyzeSurge(
          targetSurge,
          "enhanced",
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
          const tweetId = await twitterBot.postSurgeTweet(
            targetSurge,
            enhancedAnalysis,
          );

          await stateManager.recordProcessedSurge(
            targetSurge.token.symbol,
            targetSurge.surgePercentage,
            tweetId,
            targetSurge.direction,
          );
          await stateManager.incrementTweetCount();

          logger.info(
            `✅ Posted enhanced ${tier.toUpperCase()} tweet for ${targetSurge.token.symbol}`,
          );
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
   * List available tokens for manual posting
   */
  public async listAvailableTokens(): Promise<void> {
    try {
      logger.info("📋 Fetching available tokens...");

      const priceData = await this.fetchPriceData();
      const topPerformers = priceData
        .sort(
          (a, b) => Math.abs(b.price_change_1h) - Math.abs(a.price_change_1h),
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
            .padStart(2)}. ${emoji} ${symbol} ${price} ${changeStr}`,
        );
      });

      logger.info("─".repeat(60));
      logger.info(
        "💡 Use: npm run start post -- --token=<SYMBOL> to post about a specific token",
      );
    } catch (error) {
      logger.error("❌ Failed to list tokens:", error);
    }
  }

  /**
   * Perform startup cleanup to ensure fresh state
   */
  private async performStartupCleanup(): Promise<void> {
    try {
      logger.info("🧹 Performing startup cleanup...");

      const state = stateManager.getState();
      const now = new Date();

      // Count old surges (older than duplicate prevention window)
      const duplicatePreventionHours = 2; // Match our new config
      const cutoffTime = new Date(
        now.getTime() - duplicatePreventionHours * 60 * 60 * 1000,
      );

      const oldSurges = state.processedSurges.filter(
        (surge: ProcessedSurge) => surge.timestamp < cutoffTime,
      );

      if (oldSurges.length > 0) {
        logger.info(
          `🗑️ Found ${oldSurges.length} old processed surges (>${duplicatePreventionHours}h), cleaning up...`,
        );

        // Force cleanup of old surges
        await stateManager.forceCleanupOldSurges();

        logger.info(`✅ Cleanup completed, ready for fresh surge detection`);
      } else {
        logger.info(`✅ State is clean, no old surges found`);
      }

      // Reset hourly counter if we're in a new hour (auto-recovery)
      const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
      if (now > rateLimitStatus.hourly.resetTime) {
        logger.info(
          `🕐 Auto-resetting hourly counter (was ${rateLimitStatus.hourly.current}/${rateLimitStatus.hourly.max})`,
        );
        await stateManager.forceHourlyReset();
      }
    } catch (error) {
      logger.warn("Startup cleanup failed, continuing anyway:", error);
    }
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
          "5min": config.features.price_surge.positiveThreshold5Min,
          "1hour": config.features.price_surge.positiveThreshold1Hour,
          "6hour": config.features.price_surge.positiveThreshold6Hour,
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
      const { featureManager } = await import("../services/detection");
      const detectedFeatures = await featureManager.getFeaturesByType(
        options.featureType as any,
        priceData,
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
              feature.token.id.toLowerCase() === options.token!.toLowerCase()),
        );

        if (tokenSpecificFeature) {
          targetFeature = tokenSpecificFeature;
          logger.info(`📌 Targeting specific token: ${options.token}`);
        } else {
          logger.warn(
            `❌ Token ${options.token} not found in ${options.featureType} features`,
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
            targetFeature.token?.symbol,
          )
        ) {
          logger.warn(
            `⏭️ Skipping duplicate ${options.featureType} feature. Use --force to override.`,
          );
          return;
        }

        if (!stateManager.canPostTweet()) {
          const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
          logger.warn(
            `⏳ Twitter rate limit reached: ${rateLimitStatus.current}/${rateLimitStatus.max} daily tweets used. ` +
              `Resets at ${rateLimitStatus.resetTime.toLocaleTimeString()}. Use --testMode to override.`,
          );
          return;
        }
      }

      // Step 5: Generate analysis and post
      const { aiAnalyzer } = await import("../services/detection");

      // Convert feature to surge-like format for existing AI analyzer
      const surgeData = this.convertFeatureToSurgeFormat(targetFeature);
      const analysis = await aiAnalyzer.analyzeSurge(surgeData);

      if (options.testMode) {
        this.logTestFeature(targetFeature, analysis);
      } else {
        const tweetId = await twitterBot.postSurgeTweet(surgeData, analysis);

        await stateManager.recordProcessedFeature(
          targetFeature.id,
          targetFeature.type,
          targetFeature.token?.symbol,
          targetFeature.significance,
          tweetId,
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
            0,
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
   * Post weekly hot projects to Telegram only
   */
  public async postWeeklyHotProjectsToTelegram(): Promise<number | undefined> {
    try {
      logger.info(
        "🔥 Starting weekly hot projects posting to Telegram only...",
      );

      if (!config.telegram.enabled) {
        logger.warn("⚠️ Telegram is not enabled in config");
        return undefined;
      }

      const { weeklyHotProjectsService } =
        await import("../services/reporting");

      // Generate the weekly hot projects post
      const result =
        await weeklyHotProjectsService.generateWeeklyHotProjectsPost();

      logger.info(`📱 Posting weekly hot projects to Telegram channel...`);
      const telegramMessageId = await telegramBot.postWeeklyHotProjects(result);

      logger.info(
        `✅ Weekly hot projects posted to Telegram successfully (Message ID: ${telegramMessageId})`,
      );
      logger.info(
        `📊 Featured ${result.projects.length} projects with avg gain: ${(
          result.projects.reduce((sum, p) => sum + p.change7d, 0) /
          result.projects.length
        ).toFixed(1)}%`,
      );

      return telegramMessageId;
    } catch (error) {
      logger.error("Failed to post weekly hot projects to Telegram:", error);
      throw error;
    }
  }

  /**
   * Generate and post weekly hot projects
   */
  public async postWeeklyHotProjects(): Promise<string | undefined> {
    try {
      logger.info("🔥 Starting weekly hot projects posting...");

      // Check if already posted today
      if (stateManager.hasWeeklyHotProjectsToday()) {
        logger.info("📊 Weekly hot projects already posted today, skipping");
        return undefined;
      }

      // Check rate limits before proceeding
      if (!stateManager.canPostTweet()) {
        const rateLimitStatus = stateManager.getTwitterRateLimitStatus();
        logger.warn(
          `📱 Weekly hot projects skipped due to rate limits: ${rateLimitStatus.current}/${rateLimitStatus.max} daily tweets used. ` +
            `Resets at ${rateLimitStatus.resetTime.toLocaleTimeString()}`,
        );

        // Schedule retry for next hour if only hourly limit is hit
        if (
          rateLimitStatus.current < rateLimitStatus.max &&
          rateLimitStatus.hourly.current >= rateLimitStatus.hourly.max
        ) {
          logger.info(
            "🔄 Will retry weekly hot projects in next hour when hourly limit resets",
          );
        }

        return undefined;
      }

      const { weeklyHotProjectsService } =
        await import("../services/reporting");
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
            `📷 Uploading weekly hot projects chart: ${result.imagePath}`,
          );
          const mediaId = await twitterClient.v1.uploadMedia(result.imagePath);
          tweetOptions.media = { media_ids: [mediaId] };
          logger.info(`✅ Chart uploaded with media ID: ${mediaId}`);
        }
      }

      // Post the tweet
      const finalResult = await twitterClient.v2.tweet(tweetOptions);

      // Record the tweet in state management
      await stateManager.incrementTweetCount();
      await stateManager.recordWeeklyHotProjectsPost(finalResult.data?.id);

      logger.info(
        `✅ Weekly hot projects posted successfully to Twitter! Tweet ID: ${finalResult.data?.id}`,
      );
      logger.info(
        `📊 Featured ${result.projects.length} projects with avg gain: ${(
          result.projects.reduce((sum, p) => sum + p.change7d, 0) /
          result.projects.length
        ).toFixed(1)}%`,
      );

      // Post to Telegram if enabled
      let telegramMessageId: number | undefined;
      if (config.telegram.enabled) {
        try {
          logger.info(`📱 Posting weekly hot projects to Telegram channel...`);
          telegramMessageId = await telegramBot.postWeeklyHotProjects(result);
          logger.info(
            `✅ Weekly hot projects posted to Telegram successfully (Message ID: ${telegramMessageId})`,
          );
        } catch (telegramError) {
          // Log but don't fail the entire process if Telegram fails
          logger.warn(
            `⚠️ Failed to post weekly hot projects to Telegram:`,
            telegramError,
          );
        }
      }

      // Save to database if enabled
      if (config.mongodb.enabled) {
        try {
          await postDatabase.saveWeeklyHotPost(
            result.projects,
            finalResult.data?.id,
            telegramMessageId,
            result.imagePath,
          );
        } catch (dbError) {
          logger.warn(
            `⚠️ Failed to save weekly hot projects to database:`,
            dbError,
          );
        }
      }

      return finalResult.data?.id;
    } catch (error) {
      logger.error("Failed to post weekly hot projects:", error);

      // If it's a rate limit error (429), don't throw - just log and return
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === 429
      ) {
        logger.warn(
          "🚫 Weekly hot projects hit Twitter rate limit, will retry next week",
        );
        return undefined;
      }

      throw error;
    }
  }

  /**
   * Execute a complete airdrop news detection and posting cycle
   */
  public async executeAirdropCycle(): Promise<void> {
    if (!config.bot.airdropNewsEnabled) {
      return;
    }
    try {
      logger.info("📡 Starting airdrop news cycle...");

      const { airdropNewsService } = await import("../services/market-data");

      // Fetch news
      const news = await airdropNewsService.fetchNews();
      if (news.length === 0) {
        logger.info("📭 No news items fetched from Tree of Alpha");
        return;
      }

      // Filter for airdrop-related news
      const airdropNews = airdropNewsService.filterAirdropNews(news);
      if (airdropNews.length === 0) {
        logger.info("📭 No airdrop-related news found in this batch");
        return;
      }

      logger.info(`🎯 Found ${airdropNews.length} airdrop-related news items`);

      let posted = 0;

      for (const item of airdropNews) {
        // Check for duplicates
        if (stateManager.isAirdropDuplicate(item._id)) {
          continue;
        }

        // Check rate limits
        if (!stateManager.canPostTweet()) {
          logger.info("📱 Rate limit reached, skipping remaining airdrop news");
          break;
        }

        try {
          // Post to Twitter
          const tweetId = await twitterBot.postAirdropTweet(item);

          // Post to Telegram if enabled
          if (config.telegram.enabled) {
            try {
              await telegramBot.postAirdropAlert(item);
            } catch (telegramError) {
              logger.warn(
                `⚠️ Failed to post airdrop to Telegram:`,
                telegramError,
              );
            }
          }

          // Record as posted
          await stateManager.recordPostedAirdrop(item._id);
          await stateManager.incrementTweetCount();
          posted++;

          // Delay between posts
          if (posted < airdropNews.length) {
            await this.delay(2000);
          }
        } catch (error: any) {
          const isRateLimitError =
            error?.code === 429 ||
            error?.statusCode === 429 ||
            error?.message?.includes("429") ||
            error?.message?.toLowerCase().includes("rate limit");

          if (isRateLimitError) {
            logger.warn(
              "⏳ Twitter rate limit (429) during airdrop posting - stopping cycle",
            );
            break;
          }

          // For other errors, mark as posted to avoid retry loop
          logger.error(`Failed to post airdrop tweet for ${item._id}:`, error);
          await stateManager.recordPostedAirdrop(item._id);
        }
      }

      if (posted > 0) {
        logger.info(`✅ Airdrop cycle complete: posted ${posted} tweets`);
      }
    } catch (error) {
      logger.error("Error in airdrop news cycle:", error);
    }
  }

  /**
   * Utility delay function
   */
  private async delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Post weekly volatile tokens (most volatile tokens from surge data)
   */
  public async postWeeklyVolatileTokens(): Promise<string | undefined> {
    try {
      const { weeklyVolatileTokensService } =
        await import("../services/reporting");
      const { TwitterApi } = await import("twitter-api-v2");
      const { config: twitterConfig } = await import("../config");

      if (
        !twitterConfig.twitter.accessToken ||
        !twitterConfig.twitter.consumerKey
      ) {
        logger.warn(
          "⚠️ Twitter is not configured, skipping volatile tokens post",
        );
        return undefined;
      }

      // Generate the weekly volatile tokens post
      const result =
        await weeklyVolatileTokensService.generateWeeklyVolatileTokensPost();

      // Create Twitter client
      const twitterClient = new TwitterApi({
        appKey: twitterConfig.twitter.consumerKey,
        appSecret: twitterConfig.twitter.consumerSecret,
        accessToken: twitterConfig.twitter.accessToken,
        accessSecret: twitterConfig.twitter.accessSecret,
      });

      // Prepare tweet options
      const tweetOptions: any = { text: result.tweetText };

      // Upload image if available
      if (result.imagePath) {
        const fs = require("fs");
        if (fs.existsSync(result.imagePath)) {
          logger.info(
            `📷 Uploading volatile tokens chart: ${result.imagePath}`,
          );
          const mediaId = await twitterClient.v1.uploadMedia(result.imagePath);
          tweetOptions.media = { media_ids: [mediaId] };
          logger.info(`✅ Chart uploaded with media ID: ${mediaId}`);
        }
      }

      // Post the tweet
      const finalResult = await twitterClient.v2.tweet(tweetOptions);

      // Record the tweet in state management
      await stateManager.incrementTweetCount();

      logger.info(
        `✅ Weekly volatile tokens posted successfully to Twitter! Tweet ID: ${finalResult.data?.id}`,
      );
      logger.info(
        `📊 Featured ${result.tokens.length} tokens with avg volatility score: ${(
          result.tokens.reduce((sum, t) => sum + t.volatilityScore, 0) /
          result.tokens.length
        ).toFixed(0)}`,
      );

      // Post to Telegram if enabled
      let telegramMessageId: number | undefined;
      if (twitterConfig.telegram.enabled) {
        try {
          logger.info(`📱 Posting volatile tokens to Telegram channel...`);
          telegramMessageId = await telegramBot.postVolatileTokens(result);
          logger.info(
            `✅ Volatile tokens posted to Telegram successfully (Message ID: ${telegramMessageId})`,
          );
        } catch (telegramError) {
          logger.warn(
            `⚠️ Failed to post volatile tokens to Telegram:`,
            telegramError,
          );
        }
      }

      // Save to database if enabled
      if (twitterConfig.mongodb.enabled) {
        try {
          await postDatabase.saveVolatileTokensPost(
            result.tokens,
            result.tweetText,
            finalResult.data?.id,
            telegramMessageId,
            result.imagePath,
            twitterConfig.referral.enabled,
          );
        } catch (dbError) {
          logger.warn(
            `⚠️ Failed to save volatile tokens to database:`,
            dbError,
          );
        }
      }

      return finalResult.data?.id;
    } catch (error) {
      logger.error("Failed to post weekly volatile tokens:", error);

      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === 429
      ) {
        logger.warn(
          "⚠️ Rate limit reached for volatile tokens post. Will try again later.",
        );
        return undefined;
      }

      throw error;
    }
  }

  /**
   * Post weekly volatile tokens to Telegram only
   */
  public async postWeeklyVolatileTokensToTelegram(): Promise<
    number | undefined
  > {
    try {
      if (!config.telegram.enabled) {
        logger.warn("⚠️ Telegram is disabled, skipping volatile tokens post");
        return undefined;
      }

      const { weeklyVolatileTokensService } =
        await import("../services/reporting");

      // Generate the weekly volatile tokens post
      const result =
        await weeklyVolatileTokensService.generateWeeklyVolatileTokensPost();

      // Post to Telegram
      const messageId = await telegramBot.postVolatileTokens(result);

      logger.info(
        `✅ Weekly volatile tokens posted to Telegram! Message ID: ${messageId}`,
      );
      logger.info(
        `📊 Featured ${result.tokens.length} tokens with total ${result.tokens.reduce((sum, t) => sum + t.totalSurges, 0)} surges`,
      );

      // Save to database if enabled
      if (config.mongodb.enabled) {
        try {
          await postDatabase.saveVolatileTokensPost(
            result.tokens,
            result.tweetText,
            undefined,
            messageId,
            result.imagePath,
            config.referral.enabled,
          );
        } catch (dbError) {
          logger.warn(
            `⚠️ Failed to save volatile tokens to database:`,
            dbError,
          );
        }
      }

      return messageId;
    } catch (error) {
      logger.error("Failed to post weekly volatile tokens to Telegram:", error);
      throw error;
    }
  }

  /**
   * Generate a preview of what will be posted (with stat card)
   */
  public async generatePreview(
    surge: SurgeDetection,
    analysis: AIAnalysis,
  ): Promise<TweetPreview> {
    try {
      logger.info(`🎨 Generating preview for ${surge.token.symbol}...`);

      // Generate stat card
      const statCardResult = await statCardGenerator.generateStatCard({
        surge,
        analysis,
        botName: "Chain Alpha AI",
        botHandle: "@ChainAlphaAI",
      });

      // Generate tweet content (using the same logic as twitterBot)
      const { twitterBot } = await import("../services/social");
      const tweetData = await (
        twitterBot as any
      ).generateHighQualityTweetContent(surge, analysis);

      const preview: TweetPreview = {
        content: tweetData.content,
        surge,
        analysis,
        statCardPath: statCardResult.imagePath,
        characterCount: tweetData.characterCount,
        timestamp: new Date(),
      };

      return preview;
    } catch (error) {
      logger.error("Failed to generate preview:", error);
      throw error;
    }
  }

  /**
   * Display preview to console for user review
   */
  public displayPreview(preview: TweetPreview): void {
    const { surge, analysis, content, statCardPath, characterCount } = preview;

    console.log("\n" + "═".repeat(80));
    console.log("🎯 TWEET PREVIEW");
    console.log("═".repeat(80));
    console.log();

    // Display token info
    console.log(`📊 Token: ${surge.token.name} (${surge.token.symbol})`);
    console.log(`💰 Price: $${surge.token.current_price.toLocaleString()}`);
    console.log(
      `📈 Change: ${surge.direction === "up" ? "+" : ""}${surge.surgePercentage.toFixed(2)}% in ${surge.timeframe}`,
    );
    console.log(
      `💎 Market Cap: $${(surge.token.market_cap / 1e6).toFixed(2)}M`,
    );
    console.log();

    // Display tweet content
    console.log("─".repeat(80));
    console.log("📝 TWEET CONTENT:");
    console.log("─".repeat(80));
    console.log(content);
    console.log();
    console.log(`📊 Character count: ${characterCount}/280`);
    console.log();

    // Display stat card info
    if (statCardPath) {
      console.log("─".repeat(80));
      console.log("🎨 STAT CARD:");
      console.log("─".repeat(80));
      console.log(`📷 Image: ${statCardPath}`);
      console.log(`📏 Size: 1200x675 (16:9 - Optimized for Twitter)`);
      console.log();
      console.log("💡 Tip: Open the image file to see the stat card design");
      console.log();
    }

    // Display analysis
    console.log("─".repeat(80));
    console.log("🤖 AI ANALYSIS:");
    console.log("─".repeat(80));
    console.log(`📋 Summary: ${analysis.summary}`);
    console.log(`💭 Sentiment: ${analysis.sentiment}`);
    console.log(`⚠️  Risk Level: ${analysis.riskLevel}`);
    if (analysis.keyTakeaways && analysis.keyTakeaways.length > 0) {
      console.log(`🔑 Key Takeaways:`);
      analysis.keyTakeaways.forEach((takeaway, i) => {
        console.log(`   ${i + 1}. ${takeaway}`);
      });
    }
    console.log();

    console.log("═".repeat(80));
    console.log();
  }

  /**
   * Manual post with preview and confirmation
   */
  public async manualPostWithPreview(
    options: {
      tier?: "basic" | "pro" | "vip" | "alpha";
      token?: string;
      forcePost?: boolean;
      autoApprove?: boolean; // Skip confirmation if true
    } = {},
  ): Promise<void> {
    const startTime = Date.now();

    try {
      logger.info("🎯 Manual posting with preview initiated");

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

      // Step 2: Find surge (using existing logic from manualPost)
      let targetSurge: SurgeDetection | null = null;

      if (options.token) {
        const tokenData = priceData.find(
          (p) =>
            p.symbol.toLowerCase() === options.token!.toLowerCase() ||
            p.id.toLowerCase() === options.token!.toLowerCase(),
        );

        if (tokenData) {
          targetSurge = {
            token: tokenData,
            surgePercentage: Math.abs(tokenData.price_change_1h) || 2.5,
            direction: tokenData.price_change_1h >= 0 ? "up" : "down",
            timeframe: "1hour",
            volumeIncrease: 1.5,
            timestamp: new Date(),
            significance: "medium",
          };
          logger.info(`📌 Targeting specific token: ${tokenData.symbol}`);
        } else {
          logger.error(
            `❌ Token ${options.token} not found in current price data`,
          );
          return;
        }
      } else {
        const rawSurges = surgeDetector.detectSurges(priceData);
        if (rawSurges.length > 0) {
          const prioritizedSurges = surgeDetector.prioritizeSurges(rawSurges);
          targetSurge = prioritizedSurges[0] || null;
        } else {
          // Fallback to best performer
          const sortedTokens = priceData
            .sort(
              (a, b) =>
                Math.abs(b.price_change_1h) - Math.abs(a.price_change_1h),
            )
            .slice(0, 10);

          for (const token of sortedTokens) {
            const direction = token.price_change_1h >= 0 ? "up" : "down";
            if (
              !options.forcePost &&
              stateManager.isDuplicateSurge(
                token.symbol,
                Math.abs(token.price_change_1h),
                direction,
              )
            ) {
              continue;
            }

            targetSurge = {
              token,
              surgePercentage: Math.abs(token.price_change_1h),
              direction,
              timeframe: "1hour",
              volumeIncrease: 1.5,
              timestamp: new Date(),
              significance: "medium",
            };
            break;
          }
        }
      }

      if (!targetSurge) {
        logger.error("❌ No suitable token found for posting");
        return;
      }

      // Step 3: Generate AI analysis
      logger.info(
        `🤖 Generating AI analysis for ${targetSurge.token.symbol}...`,
      );
      const analysis = await aiAnalyzer.analyzeSurge(targetSurge, "enhanced");

      // Step 4: Generate and display preview
      logger.info("🎨 Generating preview...");
      const preview = await this.generatePreview(targetSurge, analysis);
      this.displayPreview(preview);

      // Step 5: Wait for user confirmation (unless auto-approved)
      if (!options.autoApprove) {
        console.log(
          "❓ Would you like to post this tweet? (Run with --approve to post)",
        );
        console.log(
          "   Command: npm run start post -- --token=" +
            targetSurge.token.symbol +
            " --approve",
        );
        console.log();
        logger.info("⏸️  Preview generated. Use --approve flag to post.");
        return;
      }

      // Step 6: Post if approved
      logger.info("✅ Auto-approve enabled, posting tweet...");

      // Security check (unless forced)
      if (!options.forcePost) {
        logger.info(
          `🔍 Running security check for ${targetSurge.token.symbol}...`,
        );
        const tokenInfo = tokenSecurityChecker.extractTokenInfo(
          targetSurge.token,
        );

        if (tokenInfo) {
          const securityResult = await tokenSecurityChecker.checkTokenSecurity(
            tokenInfo.network,
            tokenInfo.address,
          );

          tokenSecurityChecker.logSecurityCheck(
            targetSurge.token.symbol,
            securityResult,
          );

          if (
            securityResult &&
            !tokenSecurityChecker.isTokenSafe(securityResult)
          ) {
            logger.error(
              `🚨 SCAM DETECTED: Cannot post ${targetSurge.token.symbol} - Risk Level: ${securityResult.riskLevel}`,
            );
            logger.error(`   Warnings: ${securityResult.warnings.join(", ")}`);
            return;
          }

          if (securityResult) {
            logger.info(
              `✅ Security check passed for ${targetSurge.token.symbol} (Risk: ${securityResult.riskLevel})`,
            );
          }
        }
      }

      // Post the tweet with stat card
      const tweetId = await twitterBot.postSurgeTweet(
        targetSurge,
        analysis,
        preview.statCardPath, // Include the stat card image
      );

      logger.info(`✅ Tweet posted successfully! Tweet ID: ${tweetId}`);

      // Post to Telegram if enabled
      if (config.telegram.enabled) {
        try {
          logger.info(
            `📱 Posting to Telegram channel for ${targetSurge.token.symbol}...`,
          );
          const telegramMessageId = await telegramBot.postSurgeAlert(
            targetSurge,
            analysis,
            preview.statCardPath, // Use the same stat card image
          );
          logger.info(
            `✅ Telegram alert posted successfully (Message ID: ${telegramMessageId})`,
          );
        } catch (telegramError) {
          logger.warn(
            `⚠️ Failed to post to Telegram for ${targetSurge.token.symbol}:`,
            telegramError,
          );
        }
      }

      await stateManager.recordProcessedSurge(
        targetSurge.token.symbol,
        targetSurge.surgePercentage,
        tweetId,
        targetSurge.direction,
      );
      await stateManager.incrementTweetCount();

      const duration = Date.now() - startTime;
      logger.info(
        `✅ Manual post completed in ${duration}ms! Tweet ID: ${tweetId}`,
      );
      console.log();
      console.log(
        "🎉 SUCCESS! Posted to Twitter" +
          (config.telegram.enabled ? " and Telegram" : "") +
          " with stat card.",
      );
      console.log(`🔗 Tweet ID: ${tweetId}`);
      console.log();
    } catch (error) {
      logger.error("❌ Manual posting with preview failed:", error);
      throw error;
    }
  }
  /**
   * Check for stablecoin depegs and post alerts
   */
  public async executeStablecoinCheck(): Promise<void> {
    try {
      logger.info("Checking stablecoin prices for depegs...");

      const { stablecoinMonitor } = await import("../services/detection");
      const lastAlerts = stateManager.getLastDepegAlerts();
      const alertCounts = stateManager.getDepegAlertCounts();
      const { alerts, repeggedCoinIds } = await stablecoinMonitor.checkForDepegs(lastAlerts, alertCounts);

      // Reset alert counts for stablecoins that have recovered their peg
      for (const coinId of repeggedCoinIds) {
        await stateManager.resetDepegAlertCount(coinId);
      }

      if (alerts.length === 0) {
        logger.info("No stablecoin depegs detected");
        return;
      }

      for (const alert of alerts) {
        if (!stateManager.canPostTweet()) {
          logger.info("Rate limit reached, skipping remaining depeg alerts");
          break;
        }

        try {
          // Generate depeg stat card
          let depegCardPath: string | undefined;
          try {
            const cardResult = await statCardGenerator.generateDepegCard({
              alert,
              botName: "Chain Alpha AI",
              botHandle: "@ChainAlphaAI",
            });
            depegCardPath = cardResult.imagePath;
          } catch (cardError) {
            logger.warn(`Failed to generate depeg stat card for ${alert.symbol}, posting without image:`, cardError);
          }

          await twitterBot.postDepegTweet(alert, depegCardPath);

          if (config.telegram.enabled) {
            try {
              await telegramBot.postDepegAlert(alert, depegCardPath);
            } catch (telegramError) {
              logger.warn("Failed to post depeg alert to Telegram:", telegramError);
            }
          }

          await stateManager.recordDepegAlert(alert.coinId);
          await stateManager.incrementTweetCount();
        } catch (error: any) {
          if (error?.code === 429 || error?.message?.includes("429")) {
            logger.warn("Twitter rate limit hit during depeg alert");
            break;
          }
          logger.error(`Failed to post depeg alert for ${alert.symbol}:`, error);
        }
      }
    } catch (error) {
      logger.error("Error in stablecoin check cycle:", error);
    }
  }

  /**
   * Check for volume spikes in the current price data
   */
  public async executeVolumeSpikeCheck(tokens: PriceData[]): Promise<void> {
    try {
      logger.info("Checking for volume spikes...");

      const { volumeSpikeDetector } = await import("../services/detection");
      const volumeHistory = stateManager.getVolumeHistory();
      const lastAlerts = stateManager.getLastVolumeSpikeAlerts();

      const { alerts, updatedHistory } = volumeSpikeDetector.detectSpikes(
        tokens,
        volumeHistory,
        lastAlerts
      );

      // Always save updated history (even if no alerts)
      await stateManager.updateVolumeHistory(updatedHistory);

      if (alerts.length === 0) {
        logger.info("No volume spikes detected");
        return;
      }

      logger.info(`Found ${alerts.length} volume spike(s)`);

      for (const alert of alerts) {
        if (!stateManager.canPostTweet()) {
          logger.info("Rate limit reached, skipping remaining volume spikes");
          break;
        }

        try {
          // Generate volume spike stat card
          let volumeCardPath: string | undefined;
          try {
            const cardResult = await statCardGenerator.generateVolumeSpikeCard({
              alert,
              botName: "Chain Alpha AI",
              botHandle: "@ChainAlphaAI",
            });
            volumeCardPath = cardResult.imagePath;
          } catch (cardError) {
            logger.warn(`Failed to generate volume spike stat card for ${alert.token.symbol}, posting without image:`, cardError);
          }

          await twitterBot.postVolumeSpiketweet(alert, volumeCardPath);

          if (config.telegram.enabled) {
            try {
              await telegramBot.postVolumeSpikeAlert(alert, volumeCardPath);
            } catch (telegramError) {
              logger.warn("Failed to post volume spike to Telegram:", telegramError);
            }
          }

          await stateManager.recordVolumeSpikeAlert(alert.token.id);
          await stateManager.incrementTweetCount();
        } catch (error: any) {
          if (error?.code === 429 || error?.message?.includes("429")) {
            logger.warn("Twitter rate limit hit during volume spike alert");
            break;
          }
          logger.error(`Failed to post volume spike for ${alert.token.symbol}:`, error);
        }
      }
    } catch (error) {
      logger.error("Error in volume spike check:", error);
    }
  }
}

// Singleton instance
export const botOrchestrator = new BotOrchestrator();

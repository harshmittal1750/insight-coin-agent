#!/usr/bin/env node

import * as cron from "node-cron";
import { botOrchestrator } from "./bot/orchestrator";
import { config } from "./config";
import { ProcessedSurge } from "./types";
import { logger, logBotStarted, logBotStopped } from "./utils/logger";

/**
 * Main application entry point
 */
class CryptoSurgeBot {
  private cronJob: cron.ScheduledTask | null = null;

  /**
   * Start the application
   */
  public async start(): Promise<void> {
    try {
      logger.info("🚀 Starting Crypto Surge Detection Bot...");

      // Initialize the bot orchestrator
      await botOrchestrator.initialize();

      // Check if running as a cron job (Railway environment)
      // Railway should run continuously, not as cron (Railway doesn't have built-in cron)
      const isRailwayEnvironment = process.env.RAILWAY_ENVIRONMENT;
      const runMode = process.env.RUN_MODE || "continuous"; // Default to continuous mode

      // Log the detected environment and run mode
      logger.info(
        `🔍 Environment: ${isRailwayEnvironment ? "Railway" : "Local"}, Run Mode: ${runMode}`
      );

      if (runMode === "cron") {
        await this.runAsCronJob();
      } else {
        await this.runContinuously();
      }
    } catch (error) {
      logger.error("❌ Failed to start bot:", error);
      process.exit(1);
    }
  }

  /**
   * Run as a single execution (for Railway cron jobs)
   */
  private async runAsCronJob(): Promise<void> {
    logger.info("🕐 Running in cron mode (single execution)");

    try {
      // Execute one detection cycle
      await botOrchestrator.executeDetectionCycle();

      logger.info("✅ Cron execution completed successfully");
      process.exit(0);
    } catch (error) {
      logger.error("❌ Cron execution failed:", error);
      process.exit(1);
    }
  }

  /**
   * Run continuously with internal scheduling
   */
  private async runContinuously(): Promise<void> {
    logger.info("🔄 Running in continuous mode");

    try {
      // Start the bot with internal scheduling
      await botOrchestrator.start();
      logger.info("✅ Bot orchestrator started successfully");

      // Set up graceful shutdown
      this.setupGracefulShutdown();
    } catch (error) {
      logger.error("❌ Failed to start bot orchestrator:", error);
      throw error;
    }

    // Optional: Set up a cron schedule for additional reliability
    if (config.bot.checkIntervalMinutes <= 60) {
      const cronPattern = this.createCronPattern(
        config.bot.checkIntervalMinutes
      );
      logger.info(`⏰ Setting up cron schedule: ${cronPattern}`);

      this.cronJob = cron.schedule(
        cronPattern,
        async () => {
          logger.info("⏰ Cron trigger executing detection cycle...");
          await botOrchestrator.executeDetectionCycle();
        },
        {
          scheduled: true,
          timezone: "UTC",
        }
      );

      // Schedule weekly hot projects (every Sunday at 18:00 UTC)
      cron.schedule(
        "0 18 * * 0",
        async () => {
          logger.info("🔥 Weekly cron trigger executing hot projects post...");
          try {
            await botOrchestrator.postWeeklyHotProjects();
          } catch (error) {
            logger.error("Weekly hot projects cron job failed:", error);
          }
        },
        {
          scheduled: true,
          timezone: "UTC",
        }
      );

      // Retry mechanism: Check for missed weekly posts every hour on Sundays (19:00-23:00 UTC)
      cron.schedule(
        "0 19-23 * * 0",
        async () => {
          logger.info(
            "🔄 Weekly retry cron checking for missed hot projects post..."
          );
          try {
            // Check if we already posted today
            const { stateManager } = await import("./services/state");

            // If not posted today and we can post, try the weekly post
            if (
              !stateManager.hasWeeklyHotProjectsToday() &&
              stateManager.canPostTweet()
            ) {
              logger.info(
                "🔄 No weekly post detected today, attempting retry..."
              );
              await botOrchestrator.postWeeklyHotProjects();
            } else {
              logger.info(
                "📊 Weekly post already completed or rate limited, skipping retry"
              );
            }
          } catch (error) {
            logger.error("Weekly hot projects retry failed:", error);
          }
        },
        {
          scheduled: true,
          timezone: "UTC",
        }
      );
    }

    // Airdrop news check every 2 minutes
    cron.schedule(
      "*/2 * * * *",
      async () => {
        logger.info("Airdrop cron trigger...");
        try {
          await botOrchestrator.executeAirdropCycle();
        } catch (error) {
          logger.error("Airdrop news cron job failed:", error);
        }
      },
      {
        scheduled: true,
        timezone: "UTC",
      }
    );

    // Stablecoin depeg check every 5 minutes
    cron.schedule(
      "*/5 * * * *",
      async () => {
        logger.info("Stablecoin depeg check trigger...");
        try {
          await botOrchestrator.executeStablecoinCheck();
        } catch (error) {
          logger.error("Stablecoin depeg check failed:", error);
        }
      },
      {
        scheduled: true,
        timezone: "UTC",
      }
    );

    // ─── Tweet-performance feedback loop ───────────────────────────────
    // Daily metrics refresh — owned reads ($0.001 each, ~$3/month max).
    // Top performers are rotated into the polisher's few-shot examples.
    const performanceReadHour = parseInt(
      process.env.PERFORMANCE_READ_CRON_HOUR || "3",
      10
    );
    cron.schedule(
      `0 ${performanceReadHour} * * *`,
      async () => {
        logger.info("[performance-reader] daily refresh triggered");
        try {
          const { dailyRefresh } = await import("./services/social");
          await dailyRefresh({ lookbackHours: 14 * 24, maxIds: 100 });
        } catch (error) {
          logger.error("[performance-reader] daily refresh failed:", error);
        }
      },
      { scheduled: true, timezone: "UTC" }
    );

    // ─── Self-reply escalation scan ────────────────────────────────────
    // Every 10 min: check tweets posted 12 min – 2h ago. Tweets with
    // abnormal early engagement get a follow-up data-point reply.
    if (process.env.ESCALATION_ENABLED !== "false") {
      cron.schedule(
        "*/10 * * * *",
        async () => {
          try {
            const { runEscalationScan } = await import("./services/social");
            const stats = await runEscalationScan();
            if (stats.escalated > 0 || stats.candidates > 0) {
              logger.info(
                `[self-reply] scan: candidates=${stats.candidates} ` +
                  `refreshed=${stats.refreshed} escalated=${stats.escalated} ` +
                  `dailyCapHit=${stats.skippedDailyCap}`
              );
            }
          } catch (error) {
            logger.error("[self-reply] scan failed:", error);
          }
        },
        { scheduled: true, timezone: "UTC" }
      );
    }

    // ─── Quote-tweet engine scan ───────────────────────────────────────
    // Every 15 min: poll curated source accounts, attach our data to a
    // high-traction tweet. Heavily gated (daily cap, per-account cooldown,
    // min-gap, value+quality gates). DRY-RUN by default — flip QUOTE_DRY_RUN
    // to "false" only after auditing dry-run output. OFF until
    // QUOTE_ENGINE_ENABLED=true.
    if (process.env.QUOTE_ENGINE_ENABLED === "true") {
      cron.schedule(
        "*/15 * * * *",
        async () => {
          try {
            const { runQuoteScan } = await import("./services/social");
            const stats = await runQuoteScan();
            if (stats.posted > 0 || stats.eligible > 0) {
              logger.info(
                `[quote] scan: scanned=${stats.scanned} eligible=${stats.eligible} ` +
                  `posted=${stats.posted} dryRun=${stats.dryRun} ` +
                  `${stats.reason ? "reason=" + stats.reason : ""}`
              );
            }
          } catch (error) {
            logger.error("[quote] scan failed:", error);
          }
        },
        { scheduled: true, timezone: "UTC" }
      );
    }

    logger.info("Bot started successfully in continuous mode");
  }

  /**
   * Create a cron pattern based on interval minutes
   */
  private createCronPattern(intervalMinutes: number): string {
    if (intervalMinutes >= 60) {
      // Every hour
      return "0 * * * *";
    } else if (intervalMinutes === 30) {
      // Every 30 minutes
      return "*/30 * * * *";
    } else if (intervalMinutes === 15) {
      // Every 15 minutes
      return "*/15 * * * *";
    } else if (intervalMinutes === 10) {
      // Every 10 minutes
      return "*/10 * * * *";
    } else if (intervalMinutes === 5) {
      // Every 5 minutes
      return "*/5 * * * *";
    } else {
      // Default to every 10 minutes
      return "*/10 * * * *";
    }
  }

  /**
   * Set up graceful shutdown handlers
   */
  private setupGracefulShutdown(): void {
    const shutdown = async (signal: string) => {
      logger.info(`🛑 Received ${signal}, shutting down gracefully...`);

      try {
        // Stop the cron job if running
        if (this.cronJob) {
          this.cronJob.stop();
          this.cronJob = null;
        }

        // Stop the bot orchestrator
        await botOrchestrator.stop();

        logBotStopped();
        logger.info("✅ Graceful shutdown completed");
        process.exit(0);
      } catch (error) {
        logger.error("❌ Error during shutdown:", error);
        process.exit(1);
      }
    };

    // Handle various shutdown signals
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGUSR2", () => shutdown("SIGUSR2")); // nodemon restart

    // Handle uncaught exceptions
    process.on("uncaughtException", (error) => {
      logger.error("💥 Uncaught Exception:", error);
      process.exit(1);
    });

    process.on("unhandledRejection", (reason, promise) => {
      logger.error("💥 Unhandled Rejection at:", promise, "reason:", reason);
      process.exit(1);
    });
  }

  /**
   * Display bot status
   */
  public displayStatus(): void {
    const status = botOrchestrator.getStatus();

    const maxDailyTweets = parseInt(process.env.MAX_TWEETS_PER_DAY || "17");

    console.log("\n📊 Crypto Surge Detection Bot Status:");
    console.log(`   Running: ${status.isRunning ? "✅" : "❌"}`);
    console.log(
      `   Check Interval: ${status.config.checkIntervalMinutes} minutes`
    );
    console.log(`   Max Tweets/Day: ${maxDailyTweets} (Twitter limit)`);
    console.log(
      `   Tweets Today: ${status.state.tweetsThisHour}/${maxDailyTweets}`
    );
    console.log(`   Last Run: ${status.state.lastRunTimestamp}`);
    console.log(`   Processed Surges: ${status.state.processedSurges.length}`);
    console.log("\n🎯 Surge Thresholds:");
    console.log(`   5 min: ${status.config.surgeThresholds["5min"]}%`);
    console.log(`   1 hour: ${status.config.surgeThresholds["1hour"]}%`);
    console.log(`   6 hour: ${status.config.surgeThresholds["6hour"]}%`);
    console.log("");
  }

  /**
   * Parse command line arguments for posting command
   */
  public parsePostArguments(): {
    tier?: "basic" | "pro" | "vip" | "alpha";
    token?: string;
    forcePost?: boolean;
    testMode?: boolean;
  } {
    const args = process.argv.slice(3); // Skip 'node', 'script', 'post'
    const options: any = {};

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];

      if (arg && arg.startsWith("--tier=")) {
        const tier = arg.split("=")[1] as "basic" | "pro" | "vip" | "alpha";
        if (["basic", "pro", "vip", "alpha"].includes(tier)) {
          options.tier = tier;
        }
      } else if (arg && arg.startsWith("--token=")) {
        const tokenValue = arg.split("=")[1];
        if (tokenValue) {
          options.token = tokenValue.toUpperCase();
        }
      } else if (arg === "--force" || arg === "--forcePost") {
        options.forcePost = true;
      } else if (arg === "--test" || arg === "--testMode") {
        options.testMode = true;
      }
    }

    return options;
  }

  /**
   * Parse command line arguments for feature command
   */
  public parseFeatureArguments(): {
    featureType?: string;
    token?: string;
    forcePost?: boolean;
    testMode?: boolean;
  } {
    const args = process.argv.slice(3); // Skip 'node', 'script', 'feature'
    const options: any = {};

    for (let i = 0; i < args.length; i++) {
      const arg = args[i];

      if (arg && arg.startsWith("--type=")) {
        const featureType = arg.split("=")[1];
        const validTypes = [
          "price_surge",
          "volume_spike",
          "market_trend",
          "whale_alert",
          "social_sentiment",
          "technical_pattern",
          "news_impact",
        ];
        if (featureType && validTypes.includes(featureType)) {
          options.featureType = featureType;
        }
      } else if (arg && arg.startsWith("--token=")) {
        const tokenValue = arg.split("=")[1];
        if (tokenValue) {
          options.token = tokenValue.toUpperCase();
        }
      } else if (arg === "--force" || arg === "--forcePost") {
        options.forcePost = true;
      } else if (arg === "--test" || arg === "--testMode") {
        options.testMode = true;
      }
    }

    return options;
  }

  /**
   * Display help for posting command
   */
  public displayPostHelp(): void {
    console.log("\n🚀 Manual Posting Command Usage:");
    console.log("─".repeat(50));
    console.log("npm run start post [options]");
    console.log("");
    console.log("Options:");
    console.log(
      "  --tier=<tier>     Content tier: basic, pro, vip, alpha (default: pro)"
    );
    console.log(
      "  --token=<symbol>  Specific token to post about (e.g., BTC, ETH)"
    );
    console.log("  --force           Force post even if recently posted");
    console.log("  --test            Test mode - show what would be posted");
    console.log("");
    console.log("Examples:");
    console.log(
      "  npm run start post                    # Post pro thread about current surge"
    );
    console.log("  npm run start post -- --tier=basic    # Post basic tweet");
    console.log(
      "  npm run start post -- --tier=vip      # Post VIP thread with charts"
    );
    console.log(
      "  npm run start post -- --token=BTC     # Post about Bitcoin specifically"
    );
    console.log(
      "  npm run start post -- --test          # Test mode - no actual posting"
    );
    console.log(
      "  npm run start post -- --force         # Override duplicate prevention"
    );
    console.log("");
    console.log('💡 Tip: Use "npm run start tokens" to see available tokens');
    console.log("");
  }

  /**
   * Display help for feature command
   */
  public displayFeatureHelp(): void {
    console.log("\n🎯 Feature Command Usage:");
    console.log("─".repeat(50));
    console.log("npm run start feature [options]");
    console.log("");
    console.log("Options:");
    console.log("  --type=<type>     Feature type to detect and post about");
    console.log(
      "  --token=<symbol>  Specific token to analyze (if applicable)"
    );
    console.log("  --force           Force post even if recently posted");
    console.log("  --test            Test mode - show what would be posted");
    console.log("");
    console.log("Available Feature Types:");
    console.log("  price_surge       Price surges (both up and down)");
    console.log("  volume_spike      Unusual volume spikes");
    console.log("  market_trend      Overall market trends");
    console.log("  whale_alert       Large transactions (whale movements)");
    console.log("  social_sentiment  Social media sentiment changes");
    console.log("  technical_pattern Technical chart patterns");
    console.log("  news_impact       News-driven price impacts");
    console.log("");
    console.log("Examples:");
    console.log("  npm run start feature -- --type=price_surge");
    console.log("  npm run start feature -- --type=volume_spike --token=BTC");
    console.log("  npm run start feature -- --type=market_trend --test");
    console.log("  npm run start feature -- --type=whale_alert --force");
    console.log("");
  }

  /**
   * Display help for features command (list all available features)
   */
  public displayFeaturesHelp(): void {
    console.log("\n🎯 Available Features:");
    console.log("─".repeat(60));
    console.log(
      "Feature Type        | Description                    | Status"
    );
    console.log("─".repeat(60));

    const features = [
      {
        type: "price_surge",
        desc: "Price surges (up/down)",
        enabled: config.features.price_surge.enabled,
      },
      {
        type: "volume_spike",
        desc: "Volume spikes",
        enabled: config.features.volume_spike.enabled,
      },
      {
        type: "market_trend",
        desc: "Market trends",
        enabled: config.features.market_trend.enabled,
      },
      {
        type: "whale_alert",
        desc: "Whale movements",
        enabled: config.features.whale_alert.enabled,
      },
      {
        type: "social_sentiment",
        desc: "Social sentiment",
        enabled: config.features.social_sentiment.enabled,
      },
      {
        type: "technical_pattern",
        desc: "Technical patterns",
        enabled: config.features.technical_pattern.enabled,
      },
      {
        type: "news_impact",
        desc: "News impact",
        enabled: config.features.news_impact.enabled,
      },
    ];

    features.forEach((feature) => {
      const status = feature.enabled ? "✅ Enabled" : "❌ Disabled";
      const padding = " ".repeat(Math.max(0, 18 - feature.type.length));
      const descPadding = " ".repeat(Math.max(0, 30 - feature.desc.length));
      console.log(
        `${feature.type}${padding} | ${feature.desc}${descPadding} | ${status}`
      );
    });

    console.log("─".repeat(60));
    console.log(
      "\n💡 Use 'npm run start feature -- --type=<type>' to post about a specific feature"
    );
    console.log("");
  }

  /**
   * Test chart generation for multiple tokens
   */
  public async testChartGeneration(): Promise<void> {
    console.log("\n📊 Testing Chart Generation");
    console.log("─".repeat(50));

    try {
      const { enhancedPriceFetcher } = await import(
        "./services/market-data"
      );
      const { geckoTerminalAPI } = await import("./services/market-data");

      // Get some enhanced token data for testing
      console.log("🔍 Fetching test tokens...");
      const result = await enhancedPriceFetcher.getEnhancedTokenData({
        includeTrending: true,
        includeNew: true,
        includeMemecoins: true,
        networks: ["solana", "eth", "base"],
        maxTokensPerNetwork: 3,
      });

      const testTokens = result.tokens.slice(0, 5); // Test with 5 tokens
      console.log(`📈 Testing charts for ${testTokens.length} tokens\n`);

      for (let i = 0; i < testTokens.length; i++) {
        const token = testTokens[i];
        if (!token) continue;

        console.log(
          `🎯 [${i + 1}/${testTokens.length}] Testing ${token.symbol} (${
            token.name
          })`
        );

        // Try to extract network and address info
        let network = null;
        let poolAddress = null;

        if (token.id && token.id.includes("_")) {
          const parts = token.id.split("_");
          network = parts[0];
          poolAddress = parts[1];
        }

        if (network && poolAddress) {
          console.log(`   📡 Network: ${network}`);
          console.log(
            `   🏊 Pool: ${poolAddress.slice(0, 8)}...${poolAddress.slice(-6)}`
          );
          console.log(`   💰 Price: $${token.current_price}`);
          console.log(
            `   💎 MCap: $${(token.market_cap / 1000000).toFixed(2)}M`
          );
          console.log("   📊 Chart generation disabled");
        } else {
          console.log(
            `   ⚠️  No network/pool data found in token ID: ${
              token.id || "unknown"
            }`
          );
        }

        console.log(""); // Empty line between tokens

        // Small delay to respect rate limits
        await new Promise((resolve) => setTimeout(resolve, 200));
      }

      console.log("🎉 Chart generation test completed!");
      console.log("📁 Check the 'charts' directory for generated files");
    } catch (error) {
      console.error("❌ Chart test failed:", error);
    }
  }
}

/**
 * CLI command handling
 */
async function main(): Promise<void> {
  const bot = new CryptoSurgeBot();
  const command = process.argv[2];

  // Debug: Log the command being executed
  logger.info(
    `🔍 Command received: "${command}" (argv: ${JSON.stringify(process.argv)})`
  );

  switch (command) {
    case "status":
      await botOrchestrator.initialize();
      bot.displayStatus();

      // Also show detailed state information
      const { stateManager } = await import("./services/state");
      const state = stateManager.getState();
      const rateLimitStatus = stateManager.getTwitterRateLimitStatus();

      logger.info("\n📊 Detailed State Information:");
      logger.info(
        `   📱 Tweets today: ${rateLimitStatus.current}/${rateLimitStatus.max}`
      );
      logger.info(
        `   🕐 Tweets this hour: ${rateLimitStatus.hourly.current}/${rateLimitStatus.hourly.max}`
      );
      logger.info(
        `   🌅 Daily reset: ${rateLimitStatus.resetTime.toISOString()}`
      );
      logger.info(
        `   ⏰ Hourly reset: ${rateLimitStatus.hourly.resetTime.toISOString()}`
      );
      logger.info(`   📝 Processed surges: ${state.processedSurges.length}`);
      logger.info(`   🔄 Last run: ${state.lastRunTimestamp.toISOString()}`);

      if (state.processedSurges.length > 0) {
        logger.info("\n📋 Recent processed surges:");
        state.processedSurges.slice(-5).forEach((surge: ProcessedSurge, idx: number) => {
          const direction =
            surge.direction === "up"
              ? "🚀"
              : surge.direction === "down"
                ? "⚡"
                : "📊";
          logger.info(
            `   ${direction} ${surge.tokenSymbol}: ${surge.surgePercentage?.toFixed(2)}% at ${surge.timestamp.toISOString()}`
          );
        });
      }

      process.exit(0);
      break;

    case "test":
      logger.info("🧪 Running test cycle...");
      await botOrchestrator.initialize();

      // Show current status first
      const status = botOrchestrator.getStatus();
      logger.info(`📊 Bot Status: ${JSON.stringify(status, null, 2)}`);

      await botOrchestrator.manualTrigger();
      process.exit(0);
      break;

    case "preview":
      logger.info("👀 Preview mode...");
      await botOrchestrator.initialize();

      const previewOptions = bot.parsePostArguments();

      // Show help if requested
      if (process.argv.includes("--help") || process.argv.includes("-h")) {
        bot.displayPostHelp();
        process.exit(0);
      }

      try {
        // Check if --approve flag is present
        const autoApprove = process.argv.includes("--approve");

        await botOrchestrator.manualPostWithPreview({
          ...previewOptions,
          autoApprove,
        });
        process.exit(0);
      } catch (error) {
        logger.error("Preview generation failed:", error);
        process.exit(1);
      }
      break;

    case "post":
      logger.info("📝 Manual posting mode...");
      await botOrchestrator.initialize();

      const postOptions = bot.parsePostArguments();

      // Show help if no valid options
      if (process.argv.includes("--help") || process.argv.includes("-h")) {
        bot.displayPostHelp();
        process.exit(0);
      }

      try {
        await botOrchestrator.manualPost(postOptions);
        process.exit(0);
      } catch (error) {
        logger.error("Manual posting failed:", error);
        process.exit(1);
      }
      break;

    case "tokens":
      logger.info("📋 Listing available tokens...");
      await botOrchestrator.initialize();
      await botOrchestrator.listAvailableTokens();
      process.exit(0);
      break;

    case "feature":
      logger.info("🎯 Feature posting mode...");
      await botOrchestrator.initialize();

      const featureOptions = bot.parseFeatureArguments();

      // Show help if no valid options or help requested
      if (
        process.argv.includes("--help") ||
        process.argv.includes("-h") ||
        !featureOptions.featureType
      ) {
        bot.displayFeatureHelp();
        process.exit(0);
      }

      try {
        // Ensure featureType is defined (should always be true due to check above)
        if (featureOptions.featureType) {
          await botOrchestrator.manualFeaturePost({
            ...featureOptions,
            featureType: featureOptions.featureType,
          });
        }
        process.exit(0);
      } catch (error) {
        logger.error("Feature posting failed:", error);
        process.exit(1);
      }
      break;

    case "features":
      logger.info("🎯 Listing available features...");
      await botOrchestrator.initialize();
      bot.displayFeaturesHelp();
      process.exit(0);
      break;

    case "chart-test":
      logger.info("📊 Testing chart generation for multiple tokens...");
      await botOrchestrator.initialize();
      await bot.testChartGeneration();
      process.exit(0);
      break;

    case "weekly-hot":
      logger.info("🔥 Generating weekly hot projects...");
      try {
        await botOrchestrator.initialize();
        const tweetId = await botOrchestrator.postWeeklyHotProjects();
        logger.info(`✅ Weekly hot projects posted! Tweet ID: ${tweetId}`);
      } catch (error) {
        logger.error("Failed to post weekly hot projects:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "weekly-hot-telegram":
      logger.info("📱 Generating weekly hot projects for Telegram only...");
      try {
        await botOrchestrator.initialize();
        const messageId =
          await botOrchestrator.postWeeklyHotProjectsToTelegram();
        if (messageId) {
          logger.info(
            `✅ Weekly hot projects posted to Telegram! Message ID: ${messageId}`
          );
        } else {
          logger.warn(
            "⚠️ Weekly hot projects not posted (Telegram may be disabled)"
          );
        }
      } catch (error) {
        logger.error("Failed to post weekly hot projects to Telegram:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "volatile-tokens":
      logger.info("🔥 Generating weekly volatile tokens report...");
      try {
        await botOrchestrator.initialize();
        const tweetId = await botOrchestrator.postWeeklyVolatileTokens();
        if (tweetId) {
          logger.info(
            `✅ Weekly volatile tokens posted successfully! Tweet ID: ${tweetId}`
          );
        } else {
          logger.warn("⚠️ Volatile tokens not posted (check configuration)");
        }
      } catch (error) {
        logger.error("Failed to post volatile tokens:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "volatile-tokens-telegram":
      logger.info("🔥 Generating weekly volatile tokens for Telegram only...");
      try {
        await botOrchestrator.initialize();
        const messageId =
          await botOrchestrator.postWeeklyVolatileTokensToTelegram();
        if (messageId) {
          logger.info(
            `✅ Volatile tokens posted to Telegram! Message ID: ${messageId}`
          );
        } else {
          logger.warn(
            "⚠️ Volatile tokens not posted (Telegram may be disabled)"
          );
        }
      } catch (error) {
        logger.error("Failed to post volatile tokens to Telegram:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "depeg":
      logger.info("🔍 Running stablecoin depeg check manually...");
      try {
        await botOrchestrator.initialize();
        await botOrchestrator.executeStablecoinCheck();
      } catch (error) {
        logger.error("Failed to run depeg check:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "volumespike":
      logger.info("📊 Running volume spike check manually...");
      try {
        await botOrchestrator.initialize();
        await botOrchestrator.executeDetectionCycle();
      } catch (error) {
        logger.error("Failed to run volume spike check:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "airdrop":
      logger.info("📡 Running airdrop news cycle manually...");
      try {
        await botOrchestrator.initialize();
        await botOrchestrator.executeAirdropCycle();
      } catch (error) {
        logger.error("Failed to run airdrop cycle:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "reset-daily":
      logger.info("🔄 Forcing daily reset...");
      try {
        await botOrchestrator.initialize();
        const { stateManager } = await import("./services/state");
        await stateManager.forceDailyReset();
        logger.info("✅ Daily reset completed successfully");
      } catch (error) {
        logger.error("Failed to reset daily counter:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "reset-hourly":
      logger.info("🕐 Forcing hourly reset...");
      try {
        await botOrchestrator.initialize();
        const { stateManager } = await import("./services/state");
        await stateManager.forceHourlyReset();
        logger.info("✅ Hourly reset completed successfully");
      } catch (error) {
        logger.error("Failed to reset hourly counter:", error);
        process.exit(1);
      }
      process.exit(0);
      break;

    case "circuit-status": {
      const { twitterCircuitBreaker } = await import("./services/social");
      const s = twitterCircuitBreaker.status();
      logger.info(`Twitter circuit: ${s.open ? "🔴 OPEN" : "🟢 CLOSED"}`);
      if (s.open) {
        logger.info(`  reason: ${s.reason}`);
        logger.info(`  auto-resumes: ${s.untilIso}`);
      }
      process.exit(0);
      break;
    }

    case "circuit-reset": {
      const { twitterCircuitBreaker } = await import("./services/social");
      twitterCircuitBreaker.reset();
      logger.info("✅ Twitter circuit reset");
      process.exit(0);
      break;
    }

    case "performance-refresh": {
      logger.info("📊 Refreshing tweet performance metrics from X...");
      try {
        await botOrchestrator.initialize();
        const { dailyRefresh } = await import("./services/social");
        const stats = await dailyRefresh({ lookbackHours: 14 * 24, maxIds: 100 });
        logger.info(
          `✅ Performance refresh: read=${stats.read} updated=${stats.updated} failed=${stats.failed} est$=${stats.estCostUsd}`
        );
      } catch (error) {
        logger.error("Performance refresh failed:", error);
        process.exit(1);
      }
      process.exit(0);
      break;
    }

    case "self-reply-scan": {
      logger.info("🔁 Running self-reply escalation scan...");
      try {
        await botOrchestrator.initialize();
        const { runEscalationScan } = await import("./services/social");
        const stats = await runEscalationScan();
        logger.info(
          `✅ Scan: candidates=${stats.candidates} refreshed=${stats.refreshed} escalated=${stats.escalated} dailyCapHit=${stats.skippedDailyCap}`
        );
      } catch (error) {
        logger.error("Self-reply scan failed:", error);
        process.exit(1);
      }
      process.exit(0);
      break;
    }

    case "quote-scan": {
      logger.info("💬 Running quote-tweet scan (audit dry-run output here)...");
      try {
        await botOrchestrator.initialize();
        const { runQuoteScan } = await import("./services/social");
        const stats = await runQuoteScan();
        logger.info(
          `✅ Quote scan: scanned=${stats.scanned} eligible=${stats.eligible} ` +
            `posted=${stats.posted} dryRun=${stats.dryRun} reason=${stats.reason ?? "none"}`
        );
      } catch (error) {
        logger.error("Quote scan failed:", error);
        process.exit(1);
      }
      process.exit(0);
      break;
    }

    case "help":
    case "--help":
    case "-h":
      console.log("\n🤖 Crypto Surge Detection Bot Commands:");
      console.log("─".repeat(50));
      console.log("npm run start [command] [options]");
      console.log("");
      console.log("Commands:");
      console.log(
        "  start          Start the bot in continuous mode (default)"
      );
      console.log("  test           Run a single test cycle");
      console.log(
        "  preview        Preview tweet with stat card before posting"
      );
      console.log("  post           Manual posting with options");
      console.log("  feature        Post about a specific feature type");
      console.log("  features       List all available features");
      console.log("  chart-test     Test chart generation for multiple tokens");
      console.log(
        "  weekly-hot     Generate and post weekly hot projects (Twitter + Telegram)"
      );
      console.log(
        "  weekly-hot-telegram  Post weekly hot projects to Telegram only"
      );
      console.log(
        "  volatile-tokens      Post weekly volatile tokens (Twitter + Telegram)"
      );
      console.log(
        "  volatile-tokens-telegram  Post weekly volatile tokens to Telegram only"
      );
      console.log(
        "  airdrop        Run one airdrop news detection cycle manually"
      );
      console.log(
        "  depeg          Run stablecoin depeg check manually"
      );
      console.log(
        "  volumespike    Run volume spike detection (via detection cycle)"
      );
      console.log("  tokens         List available tokens to post about");
      console.log("  status         Show current bot status");
      console.log("  help           Show this help message");
      console.log("");
      console.log("Examples:");
      console.log(
        "  npm run start                                    # Start continuous mode"
      );
      console.log(
        "  npm run start test                               # Test cycle"
      );
      console.log(
        "  npm run start preview                            # Preview top surge"
      );
      console.log(
        "  npm run start preview -- --token=BTC             # Preview specific token"
      );
      console.log(
        "  npm run start preview -- --token=BTC --approve   # Preview and post"
      );
      console.log(
        "  npm run start post -- --tier=pro --token=BTC    # Post pro analysis for BTC"
      );
      console.log(
        "  npm run start feature -- --type=price_surge     # Post about price surges"
      );
      console.log(
        "  npm run start features                           # List all features"
      );
      console.log(
        "  npm run start weekly-hot                         # Post weekly hot (Twitter + Telegram)"
      );
      console.log(
        "  npm run start weekly-hot-telegram                # Post weekly hot (Telegram only)"
      );
      console.log(
        "  npm run start volatile-tokens                    # Post volatile tokens (Twitter + Telegram)"
      );
      console.log(
        "  npm run start volatile-tokens-telegram           # Post volatile tokens (Telegram only)"
      );
      console.log(
        "  npm run start airdrop                            # Run airdrop news cycle"
      );
      console.log(
        "  npm run start depeg                              # Check stablecoin depegs"
      );
      console.log(
        "  npm run start volumespike                        # Check volume spikes"
      );
      console.log(
        "  npm run start tokens                             # List available tokens"
      );
      console.log(
        "  npm run start status                             # Check bot status"
      );
      console.log("");
      console.log("For detailed posting options: npm run start post -- --help");
      console.log("");
      process.exit(0);
      break;

    case "start":
    default:
      await bot.start();
      break;
  }
}

// Set up HTTP API server (for Railway and local development)
async function startApiServer() {
  const express = require("express");
  const app = express();
  const port = process.env.PORT || 3000;

  // Middleware
  app.use(express.json());

  // CORS middleware for development
  app.use((req: any, res: any, next: any) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") {
      return res.sendStatus(200);
    }
    next();
  });

  // Root endpoint
  app.get("/", (req: any, res: any) => {
    res.json({
      name: "InsightCoin AI - Crypto Surge Detection Bot",
      version: "1.0.0",
      status: "running",
      endpoints: {
        health: "/health",
        status: "/api/status",
        posts: "/api/posts",
        tokenPosts: "/api/posts/token/:symbol",
        analytics: "/api/analytics/daily",
        tokenHistory: "/api/token/:symbol/history",
        stats: "/api/stats",
        summary: "/api/analytics/summary",
      },
      documentation: "harshmittal.dev@gmail.com",
      timestamp: new Date().toISOString(),
    });
  });

  // Import and use API routes
  const apiRoutes = await import("./api/routes");
  app.use("/api", apiRoutes.default);

  // Legacy health check endpoint (keep for backwards compatibility)
  app.get("/health", (req: any, res: any) => {
    res.json({ status: "healthy", timestamp: new Date().toISOString() });
  });

  // 404 handler
  app.use((req: any, res: any) => {
    res.status(404).json({
      success: false,
      error: "Endpoint not found",
      path: req.path,
    });
  });

  // Error handler
  app.use((err: any, req: any, res: any, next: any) => {
    logger.error("API Error:", err);
    res.status(500).json({
      success: false,
      error: "Internal server error",
    });
  });

  app.listen(port, () => {
    logger.info(`🌐 API server running on port ${port}`);
    logger.info(`📊 API endpoints available at http://localhost:${port}/api`);
  });
}

// Start API server if in Railway environment or API_ENABLED is true
if (process.env.RAILWAY_ENVIRONMENT || process.env.API_ENABLED === "true") {
  logger.info("🚀 Starting API server...");
  startApiServer().catch((error) => {
    logger.error("Failed to start API server:", error);
  });
}

// Start the application
main().catch((error) => {
  logger.error("💥 Fatal error starting application:", error);
  process.exit(1);
});

export default CryptoSurgeBot;

#!/usr/bin/env node

import * as cron from "node-cron";
import { botOrchestrator } from "./bot/orchestrator";
import { config } from "./config";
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
      const isRailwayEnvironment = process.env.NODE_ENV === "production";
      const runMode =
        process.env.RUN_MODE || (isRailwayEnvironment ? "cron" : "continuous");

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

    // Start the bot with internal scheduling
    await botOrchestrator.start();

    // Set up graceful shutdown
    this.setupGracefulShutdown();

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
    }

    logger.info("✅ Bot started successfully in continuous mode");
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

    console.log("\n📊 Crypto Surge Detection Bot Status:");
    console.log(`   Running: ${status.isRunning ? "✅" : "❌"}`);
    console.log(
      `   Check Interval: ${status.config.checkIntervalMinutes} minutes`
    );
    console.log(`   Max Tweets/Hour: ${status.config.maxTweetsPerHour}`);
    console.log(`   Tweets This Hour: ${status.state.tweetsThisHour}`);
    console.log(`   Last Run: ${status.state.lastRunTimestamp}`);
    console.log(`   Processed Surges: ${status.state.processedSurges.length}`);
    console.log("\n🎯 Surge Thresholds:");
    console.log(`   10 min: ${status.config.surgeThresholds["10min"]}%`);
    console.log(`   30 min: ${status.config.surgeThresholds["30min"]}%`);
    console.log(`   1 hour: ${status.config.surgeThresholds["1hour"]}%`);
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
}

/**
 * CLI command handling
 */
async function main(): Promise<void> {
  const bot = new CryptoSurgeBot();
  const command = process.argv[2];

  switch (command) {
    case "status":
      await botOrchestrator.initialize();
      bot.displayStatus();
      process.exit(0);
      break;

    case "test":
      logger.info("🧪 Running test cycle...");
      await botOrchestrator.initialize();
      await botOrchestrator.manualTrigger();
      process.exit(0);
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
      console.log("  post           Manual posting with options");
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
        "  npm run start post -- --tier=pro --token=BTC    # Post pro analysis for BTC"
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

// Handle Railway specific environment
if (process.env.RAILWAY_ENVIRONMENT) {
  logger.info("🚄 Detected Railway environment");

  // Set up a simple HTTP server for Railway health checks
  const express = require("express");
  const app = express();
  const port = process.env.PORT || 3000;

  app.get("/", (req: any, res: any) => {
    res.json({
      status: "running",
      bot: botOrchestrator.getStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/health", (req: any, res: any) => {
    res.json({ status: "healthy", timestamp: new Date().toISOString() });
  });

  app.listen(port, () => {
    logger.info(`🌐 Health check server running on port ${port}`);
  });
}

// Start the application
main().catch((error) => {
  logger.error("💥 Fatal error starting application:", error);
  process.exit(1);
});

export default CryptoSurgeBot;

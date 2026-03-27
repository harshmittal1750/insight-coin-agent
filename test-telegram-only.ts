/**
 * Quick test: Post a surge alert to Telegram ONLY (no Twitter)
 * Usage: npx ts-node test-telegram-only.ts [--token=BTC]
 */
import * as dotenv from "dotenv";
dotenv.config();

import { enhancedPriceFetcher } from "./src/services/market-data";
import { surgeDetector } from "./src/services/detection";
import { aiAnalyzer } from "./src/services/detection";
import { telegramBot } from "./src/services/social";
import { statCardGenerator } from "./src/services/social";
import { stateManager } from "./src/services/state";
import { SurgeDetection } from "./src/types";
import { logger } from "./src/utils/logger";

async function main() {
  const tokenArg = process.argv.find((a) => a.startsWith("--token="));
  const targetToken = tokenArg?.split("=")[1]?.toUpperCase();

  logger.info("🧪 Telegram-only test — fetching price data...");

  await stateManager.initialize();

  // Fetch data
  const result = await enhancedPriceFetcher.getComprehensiveTokenData();
  const priceData = result.tokens;
  logger.info(`📊 Got ${priceData.length} tokens`);

  let targetSurge: SurgeDetection | null = null;

  if (targetToken) {
    // Specific token
    const tokenData = priceData.find(
      (p: any) => p.symbol.toUpperCase() === targetToken
    );
    if (!tokenData) {
      logger.error(`❌ Token ${targetToken} not found`);
      process.exit(1);
    }
    targetSurge = {
      token: tokenData,
      surgePercentage: tokenData.price_change_1h || 5,
      direction: (tokenData.price_change_1h || 0) >= 0 ? "up" : "down",
      timeframe: "1hour",
      volumeIncrease: 1.5,
      timestamp: new Date(),
      significance: "medium",
    };
  } else {
    // Auto-detect surges with all new filters
    const rawSurges = surgeDetector.detectSurges(priceData);
    logger.info(`🔍 Raw surges: ${rawSurges.length}`);

    const filtered = surgeDetector.filterByMarketCap(rawSurges, 250000);
    logger.info(`📏 After market cap filter: ${filtered.length}`);

    const ageFiltered = surgeDetector.filterByTokenAge(filtered);
    logger.info(`⏳ After age filter: ${ageFiltered.length}`);

    const declustered = surgeDetector.clusterCorrelatedSurges(ageFiltered);
    logger.info(`🔗 After clustering: ${declustered.length}`);

    const prioritized = surgeDetector.prioritizeSurges(declustered);

    targetSurge = prioritized[0] || null;
  }

  if (!targetSurge) {
    logger.info("❌ No surge found. Try --token=BTC to force a specific token");
    process.exit(0);
  }

  logger.info(
    `\n🎯 Target: $${targetSurge.token.symbol} ${targetSurge.direction === "up" ? "+" : ""}${targetSurge.surgePercentage.toFixed(2)}% in ${targetSurge.timeframe}`
  );
  logger.info(`   Price: $${targetSurge.token.current_price}`);
  logger.info(`   MCap: $${(targetSurge.token.market_cap / 1e6).toFixed(1)}M`);
  if (targetSurge.token.pool_created_at) {
    const ageDays = (Date.now() - new Date(targetSurge.token.pool_created_at).getTime()) / (1000 * 60 * 60 * 24);
    logger.info(`   Token age: ${ageDays.toFixed(1)} days`);
  }
  if (targetSurge.token.network) {
    logger.info(`   Network: ${targetSurge.token.network}`);
  }

  // AI analysis
  logger.info("\n🤖 Running AI analysis...");
  let analysis;
  try {
    analysis = await aiAnalyzer.analyzeSurge(targetSurge);
  } catch {
    analysis = aiAnalyzer.generateFallbackAnalysis(targetSurge);
  }

  // Generate stat card
  let statCardPath: string | undefined;
  try {
    logger.info("🎨 Generating stat card...");
    const result = await statCardGenerator.generateStatCard({
      surge: targetSurge,
      analysis,
      botName: "Chain Alpha AI",
      botHandle: "@ChainAlphaAI",
    });
    statCardPath = result.imagePath;
    logger.info(`✅ Stat card: ${statCardPath}`);
  } catch (e) {
    logger.warn("⚠️ Stat card failed, posting without image");
  }

  // Post to Telegram ONLY
  logger.info("\n📱 Posting to Telegram...");
  try {
    const messageId = await telegramBot.postSurgeAlert(
      targetSurge,
      analysis,
      statCardPath
    );
    logger.info(`✅ Telegram message posted! ID: ${messageId}`);
  } catch (error) {
    logger.error("❌ Telegram post failed:", error);
  }

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { Router, Request, Response } from "express";
import { postDatabase } from "../services/postDatabase";
import { databaseService } from "../services/database";
import { logger } from "../utils/logger";
import { botOrchestrator } from "../bot/orchestrator";

const router = Router();

/**
 * Health check endpoint
 */
router.get("/health", (req: Request, res: Response) => {
  const dbStatus = databaseService.getConnectionStatus();
  res.json({
    status: "healthy",
    timestamp: new Date().toISOString(),
    database: dbStatus,
  });
});

/**
 * Get bot status
 */
router.get("/status", (req: Request, res: Response) => {
  try {
    const botStatus = botOrchestrator.getStatus();
    const dbStatus = databaseService.getConnectionStatus();

    res.json({
      success: true,
      data: {
        bot: botStatus,
        database: dbStatus,
        timestamp: new Date().toISOString(),
      },
    });
  } catch (error) {
    logger.error("Error getting status:", error);
    res.status(500).json({
      success: false,
      error: "Failed to get status",
    });
  }
});

/**
 * Get recent posts
 * Query params:
 * - limit: number of posts to return (default: 20, max: 100)
 */
router.get("/posts", async (req: Request, res: Response) => {
  try {
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);

    const posts = await postDatabase.getRecentPosts(limit);

    res.json({
      success: true,
      data: {
        posts,
        count: posts.length,
        limit,
      },
    });
  } catch (error) {
    logger.error("Error getting posts:", error);
    res.status(500).json({
      success: false,
      error: "Failed to retrieve posts",
    });
  }
});

/**
 * Get posts by token symbol
 * Path params:
 * - symbol: token symbol (e.g., BTC, ETH)
 * Query params:
 * - limit: number of posts to return (default: 10, max: 50)
 */
router.get("/posts/token/:symbol", async (req: Request, res: Response) => {
  try {
    const symbol = (req.params.symbol || "").toUpperCase();
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 50);

    const posts = await postDatabase.getPostsByToken(symbol, limit);

    return res.json({
      success: true,
      data: {
        symbol,
        posts,
        count: posts.length,
      },
    });
  } catch (error) {
    logger.error(
      `Error getting posts for token ${req.params.symbol || "unknown"}:`,
      error
    );
    return res.status(500).json({
      success: false,
      error: "Failed to retrieve token posts",
    });
  }
});

/**
 * Get daily analytics
 * Query params:
 * - date: YYYY-MM-DD format (default: today)
 */
router.get("/analytics/daily", async (req: Request, res: Response) => {
  try {
    const dateStr = req.query.date as string;
    const date = dateStr ? new Date(dateStr) : new Date();

    const analytics = await postDatabase.getDailyAnalytics(date);

    if (!analytics) {
      return res.json({
        success: true,
        data: null,
        message: "No analytics data for this date",
      });
    }

    return res.json({
      success: true,
      data: analytics,
    });
  } catch (error) {
    logger.error("Error getting daily analytics:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to retrieve analytics",
    });
  }
});

/**
 * Get token history
 * Path params:
 * - symbol: token symbol (e.g., BTC, ETH)
 */
router.get("/token/:symbol/history", async (req: Request, res: Response) => {
  try {
    const symbol = (req.params.symbol || "").toUpperCase();
    const history = await postDatabase.getTokenHistory(symbol);

    if (!history) {
      return res.json({
        success: true,
        data: null,
        message: "No history found for this token",
      });
    }

    return res.json({
      success: true,
      data: history,
    });
  } catch (error) {
    logger.error(
      `Error getting history for token ${req.params.symbol || "unknown"}:`,
      error
    );
    return res.status(500).json({
      success: false,
      error: "Failed to retrieve token history",
    });
  }
});

export default router;

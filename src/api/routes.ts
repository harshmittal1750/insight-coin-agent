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

/**
 * Get post statistics
 */
router.get("/stats", async (req: Request, res: Response) => {
  try {
    // Placeholder for statistics - will be implemented when postDatabase is enhanced
    return res.json({
      success: true,
      data: {
        message: "Statistics endpoint coming soon",
        note: "This will include total posts, posts by platform, top tokens, etc.",
      },
    });
  } catch (error) {
    logger.error("Error getting statistics:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to retrieve statistics",
    });
  }
});

/**
 * Search posts
 * Query params:
 * - q: search query (searches in token symbol, name, content)
 * - type: post type filter (surge, feature, weekly_hot, manual)
 * - platform: platform filter (twitter, telegram, both)
 * - limit: number of results (default: 20, max: 100)
 */
router.get("/search", async (req: Request, res: Response) => {
  try {
    const query = req.query.q as string;
    const type = req.query.type as string;
    const platform = req.query.platform as string;
    const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);

    if (!query && !type && !platform) {
      return res.status(400).json({
        success: false,
        error: "At least one search parameter required (q, type, or platform)",
      });
    }

    // This would need to be implemented in postDatabase service
    // For now, return a placeholder
    return res.json({
      success: true,
      data: {
        results: [],
        message: "Search functionality coming soon",
      },
    });
  } catch (error) {
    logger.error("Error searching posts:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to search posts",
    });
  }
});

/**
 * Get trending tokens (most posted about)
 * Query params:
 * - period: time period (today, week, month, all) default: week
 * - limit: number of tokens (default: 10, max: 50)
 */
router.get("/trending", async (req: Request, res: Response) => {
  try {
    const period = (req.query.period as string) || "week";
    const limit = Math.min(parseInt(req.query.limit as string) || 10, 50);

    // This would need to be implemented in postDatabase service
    // For now, return a placeholder
    res.json({
      success: true,
      data: {
        period,
        tokens: [],
        message: "Trending functionality coming soon",
      },
    });
  } catch (error) {
    logger.error("Error getting trending tokens:", error);
    res.status(500).json({
      success: false,
      error: "Failed to retrieve trending tokens",
    });
  }
});

/**
 * Get post by ID
 * Path params:
 * - id: MongoDB ObjectId of the post
 */
router.get("/posts/:id", async (req: Request, res: Response) => {
  try {
    const postId = req.params.id;

    // This would need to be implemented in postDatabase service
    // For now, return a placeholder
    res.json({
      success: true,
      data: null,
      message: "Get post by ID functionality coming soon",
    });
  } catch (error) {
    logger.error(`Error getting post ${req.params.id}:`, error);
    res.status(500).json({
      success: false,
      error: "Failed to retrieve post",
    });
  }
});

/**
 * Get analytics summary (overview of all stats)
 */
router.get("/analytics/summary", async (req: Request, res: Response) => {
  try {
    const todayAnalytics = await postDatabase.getDailyAnalytics(new Date());

    return res.json({
      success: true,
      data: {
        today: todayAnalytics,
        timestamp: new Date().toISOString(),
        note: "Full statistics coming soon",
      },
    });
  } catch (error) {
    logger.error("Error getting analytics summary:", error);
    return res.status(500).json({
      success: false,
      error: "Failed to retrieve analytics summary",
    });
  }
});

export default router;

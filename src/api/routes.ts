import { Router, Request, Response, NextFunction } from "express";
import { postDatabase, databaseService } from "../services/database";
import { logger } from "../utils/logger";
import { botOrchestrator } from "../bot/orchestrator";
import {
  twitterBot,
  polishRareEvent,
  getRecentPostsForAsset,
  twitterCircuitBreaker,
  RareEventPayload,
} from "../services/social";

const router = Router();

/**
 * Require a bearer token matching PUBLISHER_TOKEN env var.
 * Lets the rare-event-scanner service POST tweets without exposing the endpoint.
 */
function requirePublisherToken(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const expected = process.env.PUBLISHER_TOKEN;
  if (!expected) {
    res.status(503).json({ success: false, error: "PUBLISHER_TOKEN not configured" });
    return;
  }
  const header = req.header("authorization") || "";
  const provided = header.replace(/^Bearer\s+/i, "").trim();
  if (provided !== expected) {
    res.status(401).json({ success: false, error: "Unauthorized" });
    return;
  }
  next();
}

function isRareEventPayload(body: unknown): body is RareEventPayload {
  if (!body || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  return (
    typeof b.event_type === "string" &&
    typeof b.asset === "string" &&
    typeof b.headline === "string" &&
    typeof b.rarity_percentile === "number" &&
    typeof b.timeframe === "string"
  );
}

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
      error,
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
      error,
    );
    return res.status(500).json({
      success: false,
      error: "Failed to retrieve token history",
    });
  }
});

/**
 * POST /api/rare-event
 * Receives rare events from the rare-event-scanner service and posts them to Twitter.
 * Requires bearer token matching PUBLISHER_TOKEN env var.
 */
router.post(
  "/rare-event",
  requirePublisherToken,
  async (req: Request, res: Response) => {
    try {
      if (!isRareEventPayload(req.body)) {
        return res.status(400).json({
          success: false,
          error: "Invalid payload shape",
        });
      }
      const event = req.body;
      logger.info(
        `[rare-event] received ${event.event_type}/${event.asset} ` +
          `rarity=${event.rarity_percentile.toFixed(2)}%`
      );

      // Pull narrative context: any posts we've already made about this asset
      // in the last 24h. The polisher uses these so a follow-up event reads as
      // a continuation ("recovering from the depeg we flagged 1h ago") rather
      // than an isolated "GREAT SURGE" message.
      const recentPosts = await getRecentPostsForAsset(event.asset, {
        lookbackHours: 24,
        limit: 5,
      });

      const polishedHeadline = await polishRareEvent(event, recentPosts);
      const wasPolished = polishedHeadline !== event.headline;
      const finalEvent: RareEventPayload = {
        ...event,
        headline: polishedHeadline,
      };

      if (process.env.RARE_EVENT_DRY_RUN === "true") {
        logger.info(
          `[rare-event] DRY RUN: polished=${wasPolished} | ${polishedHeadline}`
        );
        return res.json({
          success: true,
          data: {
            dryRun: true,
            polished: wasPolished,
            originalHeadline: event.headline,
            finalHeadline: polishedHeadline,
          },
        });
      }

      const tweetId = await twitterBot.postRareEventTweet(finalEvent);
      return res.json({
        success: true,
        data: { tweetId, polished: wasPolished },
      });
    } catch (error) {
      logger.error("[rare-event] post failed:", error);
      return res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : "Failed to post rare event",
      });
    }
  }
);

/**
 * GET /api/twitter/circuit
 * Returns the current state of the Twitter circuit breaker. Open = the bot
 * is intentionally NOT posting because it hit 401/402/403 recently.
 */
router.get("/twitter/circuit", (req: Request, res: Response) => {
  res.json({ success: true, data: twitterCircuitBreaker.status() });
});

/**
 * POST /api/twitter/circuit/reset
 * Manually close the circuit (after you've fixed the underlying issue in the
 * X dev portal). Requires the same PUBLISHER_TOKEN as rare-event.
 */
router.post(
  "/twitter/circuit/reset",
  requirePublisherToken,
  (req: Request, res: Response) => {
    const before = twitterCircuitBreaker.status();
    twitterCircuitBreaker.reset();
    res.json({
      success: true,
      data: { before, after: twitterCircuitBreaker.status() },
    });
  }
);

export default router;

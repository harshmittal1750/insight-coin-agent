import { postDatabase } from "../database";
import { logger } from "../../utils/logger";
import type { RecentPost } from "./rareEventPolisher";

/**
 * Default lookback for prior posts when checking for an unfolding narrative on
 * an asset. Tuned to "past day" — long enough to catch the typical depeg →
 * recovery, crash → bounce, streak-extension arc; short enough that stale
 * unrelated posts don't muddy the prompt.
 */
const DEFAULT_LOOKBACK_HOURS = 24;
const DEFAULT_LIMIT = 5;

/**
 * Fetch recent posts about an asset from the posts database and project them
 * into the compact `RecentPost` shape consumed by the polisher.
 *
 * Use this from any tweet path (rare-event, surge, depeg, volume spike, etc.)
 * before generating tweet content — Claude uses these to write narrative-aware
 * tweets (e.g. "recovering from the depeg we flagged 1h ago" instead of a
 * generic "GREAT SURGE" message).
 *
 * Safe to call when the DB is disconnected — returns []. Never throws.
 */
export async function getRecentPostsForAsset(
  symbol: string,
  options: { lookbackHours?: number; limit?: number } = {}
): Promise<RecentPost[]> {
  const lookbackHours = options.lookbackHours ?? DEFAULT_LOOKBACK_HOURS;
  const limit = options.limit ?? DEFAULT_LIMIT;
  const cutoff = Date.now() - lookbackHours * 60 * 60 * 1000;

  try {
    const posts = await postDatabase.getPostsByToken(symbol, limit);
    const now = Date.now();
    return posts
      .filter((p) => p.postedAt && new Date(p.postedAt).getTime() >= cutoff)
      .map((p) => {
        const postedAt = new Date(p.postedAt);
        const minutes_ago = Math.max(
          0,
          Math.round((now - postedAt.getTime()) / 60_000)
        );
        const summary = (p.content || "").trim().slice(0, 200);
        return {
          posted_at: postedAt.toISOString(),
          minutes_ago,
          summary,
        };
      })
      .filter((p) => p.summary.length > 0);
  } catch (err) {
    logger.warn(
      `[narrative-context] failed to fetch recent posts for ${symbol}: ` +
        (err instanceof Error ? err.message : String(err))
    );
    return [];
  }
}

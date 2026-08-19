import { TwitterApi } from "twitter-api-v2";
import { config } from "../../config";
import { logger } from "../../utils/logger";
import {
  getTwitterIdsNeedingRefresh,
  updateTweetMetrics,
} from "./tweetPerformance";

/**
 * Owned-reads metrics fetcher. Hits X's API to pull public_metrics for tweets
 * we've already posted. Owned reads are billed at $0.001 / resource — 5×
 * cheaper than reading someone else's posts. At up to 100 tweets/day this is
 * ~$3/month total cost for the entire feedback loop.
 *
 * Two read modes:
 *   - dailyRefresh()  → pulls metrics for our last 100 posts once a day
 *   - quickRefresh()  → pulls metrics for tweets recently posted (used by the
 *                       self-reply escalation cron)
 */

const TWEETS_LOOKUP_PATH = "tweets";
const MAX_IDS_PER_REQUEST = 100; // X's per-call cap
const PUBLIC_METRICS_FIELDS =
  "public_metrics,non_public_metrics,organic_metrics";

let cachedClient: TwitterApi | null = null;
function getClient(): TwitterApi {
  if (cachedClient) return cachedClient;
  cachedClient = new TwitterApi({
    appKey: config.twitter.consumerKey,
    appSecret: config.twitter.consumerSecret,
    accessToken: config.twitter.accessToken,
    accessSecret: config.twitter.accessSecret,
  });
  return cachedClient;
}

interface PublicMetrics {
  impression_count?: number;
  like_count?: number;
  retweet_count?: number;
  reply_count?: number;
  quote_count?: number;
  bookmark_count?: number;
}

interface TweetLookupResponseItem {
  id: string;
  text?: string;
  public_metrics?: PublicMetrics;
  // non_public_metrics / organic_metrics also include impressions when
  // returned for owned tweets — we prefer the most complete number.
  non_public_metrics?: PublicMetrics;
  organic_metrics?: PublicMetrics;
}

function pickImpressions(item: TweetLookupResponseItem): number {
  // Prefer non_public_metrics.impression_count (most precise for owned tweets),
  // then organic_metrics, then public_metrics. Fall back to 0 if none present.
  const sources = [item.non_public_metrics, item.organic_metrics, item.public_metrics];
  for (const m of sources) {
    if (m && typeof m.impression_count === "number") return m.impression_count;
  }
  return 0;
}

function pickCount(item: TweetLookupResponseItem, key: keyof PublicMetrics): number {
  const m = item.public_metrics;
  if (m && typeof m[key] === "number") return m[key] as number;
  return 0;
}

/**
 * Fetch the freshest metrics for an arbitrary set of tweet IDs we own.
 * Cost: ~$0.001 × number_of_ids (owned-read pricing).
 */
async function fetchMetricsForIds(ids: string[]): Promise<{
  read: number;
  updated: number;
  failed: number;
}> {
  if (ids.length === 0) return { read: 0, updated: 0, failed: 0 };
  const client = getClient();
  let read = 0;
  let updated = 0;
  let failed = 0;

  for (let i = 0; i < ids.length; i += MAX_IDS_PER_REQUEST) {
    const batch = ids.slice(i, i + MAX_IDS_PER_REQUEST);
    try {
      const resp = (await (client.v2 as any).get(TWEETS_LOOKUP_PATH, {
        ids: batch.join(","),
        "tweet.fields": PUBLIC_METRICS_FIELDS,
      })) as { data?: TweetLookupResponseItem[] };

      const items = Array.isArray(resp?.data) ? resp.data : [];
      read += batch.length;
      for (const item of items) {
        const impressions = pickImpressions(item);
        const updatedDoc = await updateTweetMetrics({
          twitterId: item.id,
          impressions,
          likes: pickCount(item, "like_count"),
          reposts: pickCount(item, "retweet_count"),
          replies: pickCount(item, "reply_count"),
          quotes: pickCount(item, "quote_count"),
          bookmarks: item.public_metrics?.bookmark_count,
        });
        if (updatedDoc) updated++;
      }
    } catch (err) {
      failed += batch.length;
      logger.warn(
        `[performance-reader] batch failed (size=${batch.length}): ` +
          (err instanceof Error ? err.message : String(err))
      );
    }
  }
  return { read, updated, failed };
}

/**
 * Daily feedback-loop refresh. Pulls metrics for the last N tweets we posted.
 * Default lookback = 14 days (covers ~3 weeks at low cadence). Caps at 200
 * IDs so a runaway loop can't drain the credits.
 */
export async function dailyRefresh(args: {
  lookbackHours?: number;
  maxIds?: number;
} = {}): Promise<{ read: number; updated: number; failed: number; estCostUsd: number }> {
  const lookbackHours = args.lookbackHours ?? 14 * 24;
  const maxIds = Math.min(args.maxIds ?? 100, 200);
  const ids = await getTwitterIdsNeedingRefresh(lookbackHours, maxIds);
  logger.info(
    `[performance-reader] daily refresh — ${ids.length} tweet IDs in last ${lookbackHours}h`
  );
  const stats = await fetchMetricsForIds(ids);
  // Owned reads: $0.001 per resource
  const estCostUsd = +(stats.read * 0.001).toFixed(4);
  logger.info(
    `[performance-reader] daily done — read ${stats.read}, updated ${stats.updated}, failed ${stats.failed}, est cost $${estCostUsd}`
  );
  return { ...stats, estCostUsd };
}

/**
 * Quick refresh for early-engagement detection. Pulls metrics for tweets
 * posted between minAgeMinutes and maxAgeMinutes ago. Returns the IDs that
 * were updated (so the caller can re-fetch the docs to evaluate).
 */
export async function quickRefresh(args: {
  twitterIds: string[];
}): Promise<{ read: number; updated: number; failed: number; estCostUsd: number }> {
  const stats = await fetchMetricsForIds(args.twitterIds);
  const estCostUsd = +(stats.read * 0.001).toFixed(4);
  logger.info(
    `[performance-reader] quick refresh — read ${stats.read}, updated ${stats.updated}, est $${estCostUsd}`
  );
  return { ...stats, estCostUsd };
}

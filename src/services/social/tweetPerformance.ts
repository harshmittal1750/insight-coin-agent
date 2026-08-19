import { databaseService } from "../database";
import {
  TweetPerformanceModel,
  type TweetPerformanceRecord,
} from "../database/models";
import { logger } from "../../utils/logger";

/**
 * Record a freshly-posted tweet so we can later fetch its engagement metrics
 * and (a) feed the top performers back into the polisher's few-shot rotation,
 * (b) detect early engagement and trigger a self-reply escalation.
 *
 * Safe to call unconditionally — never throws on DB issues.
 */
export async function recordTweetForPerformance(args: {
  twitterId: string;
  asset: string;
  eventType: string;
  polishedText: string;
  rawHeadline?: string;
  hasMedia: boolean;
}): Promise<void> {
  if (!databaseService.isDbConnected()) return;
  try {
    await TweetPerformanceModel.create({
      twitterId: args.twitterId,
      asset: args.asset.toUpperCase(),
      eventType: args.eventType,
      polishedText: args.polishedText,
      rawHeadline: args.rawHeadline,
      hasMedia: args.hasMedia,
      postedAt: new Date(),
      escalated: false,
    });
  } catch (err) {
    logger.warn(
      `[tweet-performance] failed to record ${args.twitterId}: ` +
        (err instanceof Error ? err.message : String(err))
    );
  }
}

/**
 * Update the metrics snapshot for a tweet we already recorded. Computes
 * engagement-rate and the first-15m / first-1h reply velocity from the
 * snapshot history (used by the self-reply escalation check).
 */
export async function updateTweetMetrics(args: {
  twitterId: string;
  impressions: number;
  likes: number;
  reposts: number;
  replies: number;
  quotes: number;
  bookmarks?: number | undefined;
}): Promise<TweetPerformanceRecord | null> {
  if (!databaseService.isDbConnected()) return null;
  try {
    const existing = await TweetPerformanceModel.findOne({
      twitterId: args.twitterId,
    }).lean();
    if (!existing) return null;

    const now = new Date();
    const minutesSincePost =
      (now.getTime() - new Date(existing.postedAt).getTime()) / 60_000;

    const newSnapshot = {
      fetchedAt: now,
      impressions: args.impressions,
      likes: args.likes,
      reposts: args.reposts,
      replies: args.replies,
      quotes: args.quotes,
    };

    const snapshots = [...(existing.snapshots ?? []), newSnapshot].slice(-10);

    const totalEngagement =
      args.likes + args.reposts + args.replies + args.quotes;
    const engagementRate =
      args.impressions > 0 ? totalEngagement / args.impressions : 0;

    // First-N-minute reply velocity: if THIS snapshot is the first one we've
    // taken within the N-minute window, lock it in. Otherwise keep the earlier
    // value (we want the earliest in-window measurement).
    let repliesIn15m = existing.repliesIn15m;
    let repliesIn1h = existing.repliesIn1h;
    if (repliesIn15m === undefined && minutesSincePost <= 20) {
      repliesIn15m = args.replies;
    }
    if (repliesIn1h === undefined && minutesSincePost <= 70) {
      repliesIn1h = args.replies;
    }

    const updated = await TweetPerformanceModel.findOneAndUpdate(
      { twitterId: args.twitterId },
      {
        $set: {
          impressions: args.impressions,
          likes: args.likes,
          reposts: args.reposts,
          replies: args.replies,
          quotes: args.quotes,
          ...(args.bookmarks !== undefined && { bookmarks: args.bookmarks }),
          lastFetchedAt: now,
          snapshots,
          engagementRate,
          ...(repliesIn15m !== undefined && { repliesIn15m }),
          ...(repliesIn1h !== undefined && { repliesIn1h }),
        },
      },
      { new: true }
    ).lean();
    return updated;
  } catch (err) {
    logger.warn(
      `[tweet-performance] update failed for ${args.twitterId}: ` +
        (err instanceof Error ? err.message : String(err))
    );
    return null;
  }
}

/**
 * Mark a tweet as escalated (self-reply posted).
 */
export async function markEscalated(args: {
  parentTwitterId: string;
  escalationTwitterId: string;
  reason: string;
}): Promise<void> {
  if (!databaseService.isDbConnected()) return;
  try {
    await TweetPerformanceModel.updateOne(
      { twitterId: args.parentTwitterId },
      {
        $set: {
          escalated: true,
          escalationTwitterId: args.escalationTwitterId,
          escalationPostedAt: new Date(),
          escalationReason: args.reason,
        },
      }
    );
  } catch (err) {
    logger.warn(
      `[tweet-performance] markEscalated failed for ${args.parentTwitterId}: ` +
        (err instanceof Error ? err.message : String(err))
    );
  }
}

/**
 * Tweets posted between minAgeMin and maxAgeMin ago that haven't been
 * escalated yet. Used by the self-reply scheduler to find candidates.
 */
export async function getRecentPostedNotEscalated(args: {
  minAgeMinutes: number;
  maxAgeMinutes: number;
}): Promise<TweetPerformanceRecord[]> {
  if (!databaseService.isDbConnected()) return [];
  const now = Date.now();
  const minPostedAt = new Date(now - args.maxAgeMinutes * 60_000);
  const maxPostedAt = new Date(now - args.minAgeMinutes * 60_000);
  try {
    return await TweetPerformanceModel.find({
      escalated: { $ne: true },
      postedAt: { $gte: minPostedAt, $lte: maxPostedAt },
    })
      .sort({ postedAt: -1 })
      .limit(50)
      .lean();
  } catch (err) {
    logger.warn(
      `[tweet-performance] getRecentPostedNotEscalated failed: ` +
        (err instanceof Error ? err.message : String(err))
    );
    return [];
  }
}

/**
 * IDs of tweets posted in the last `lookbackHours` whose metrics we still
 * want to update. Bounded to keep daily reads predictable.
 */
export async function getTwitterIdsNeedingRefresh(
  lookbackHours: number,
  limit: number
): Promise<string[]> {
  if (!databaseService.isDbConnected()) return [];
  const cutoff = new Date(Date.now() - lookbackHours * 3600_000);
  try {
    const docs = await TweetPerformanceModel.find(
      { postedAt: { $gte: cutoff } },
      { twitterId: 1 }
    )
      .sort({ postedAt: -1 })
      .limit(limit)
      .lean();
    return docs.map((d) => d.twitterId);
  } catch (err) {
    logger.warn(`[tweet-performance] getTwitterIdsNeedingRefresh failed: ${err}`);
    return [];
  }
}

/**
 * Returns the best-performing tweets for an event type (or all event types),
 * suitable for use as polisher few-shot examples.
 *
 * Ranking: by impressions (proxy for algorithmic reach). We weight tweets
 * that have at least N minutes of measurement so a 5-minute-old viral tweet
 * doesn't dominate.
 */
export async function getTopPerformers(args: {
  eventType?: string | undefined;
  limit: number;
  minImpressions?: number | undefined;
  minAgeHours?: number | undefined;
  lookbackDays?: number | undefined;
}): Promise<TweetPerformanceRecord[]> {
  if (!databaseService.isDbConnected()) return [];
  const lookbackDays = args.lookbackDays ?? 30;
  const minAgeHours = args.minAgeHours ?? 12;
  const minImpressions = args.minImpressions ?? 200;
  const now = Date.now();
  const since = new Date(now - lookbackDays * 24 * 3600_000);
  const before = new Date(now - minAgeHours * 3600_000);

  const filter: Record<string, unknown> = {
    postedAt: { $gte: since, $lte: before },
    impressions: { $gte: minImpressions },
  };
  if (args.eventType) filter.eventType = args.eventType;

  try {
    return await TweetPerformanceModel.find(filter)
      .sort({ impressions: -1 })
      .limit(args.limit)
      .lean();
  } catch (err) {
    logger.warn(`[tweet-performance] getTopPerformers failed: ${err}`);
    return [];
  }
}

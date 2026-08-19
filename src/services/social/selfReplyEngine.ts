import { TwitterApi } from "twitter-api-v2";
import { config } from "../../config";
import { logger } from "../../utils/logger";
import {
  getRecentPostedNotEscalated,
  markEscalated,
} from "./tweetPerformance";
import { quickRefresh } from "./tweetPerformanceReader";
import { TweetPerformanceModel } from "../database/models";
import { databaseService } from "../database";

/**
 * Engagement-driven escalation. When a tweet earns abnormal early engagement,
 * fire a single self-reply with one new data point — this compounds dwell +
 * reply scores in the X algorithm (see Phoenix scorer weights).
 *
 * Cost model:
 *   - Owned reads to pull metrics: $0.001 each, batched at scheduled
 *     milestones (15m, 30m, 1h, 2h). For 10 candidate tweets/day = ~40 reads
 *     ≈ $0.04/day ≈ $1.20/month.
 *   - Each escalation post: $0.015 (no URL ⇒ no $0.20 penalty).
 *   - Hard caps prevent runaway spend: ESCALATION_MAX_PER_DAY (default 3).
 *
 * Trigger rule (conservative, tighten later from data):
 *   - replies in first 15m ≥ ESCALATION_REPLY_THRESHOLD (default 3), OR
 *   - reposts in first 15m ≥ ESCALATION_REPOST_THRESHOLD (default 2)
 *   - AND parent has impressions ≥ 200 (filter out noise from no-impression posts)
 *
 * One escalation per parent. Ever.
 */

const VENV_NUMBER = (k: string, d: number): number => {
  const v = parseFloat(process.env[k] || "");
  return Number.isFinite(v) && v > 0 ? v : d;
};

const ESCALATION_ENABLED = process.env.ESCALATION_ENABLED !== "false";
const ESCALATION_REPLY_THRESHOLD = VENV_NUMBER("ESCALATION_REPLY_THRESHOLD", 3);
const ESCALATION_REPOST_THRESHOLD = VENV_NUMBER("ESCALATION_REPOST_THRESHOLD", 2);
const ESCALATION_MIN_IMPRESSIONS = VENV_NUMBER("ESCALATION_MIN_IMPRESSIONS", 200);
const ESCALATION_MAX_PER_DAY = VENV_NUMBER("ESCALATION_MAX_PER_DAY", 3);

// Scan windows (minutes). We re-pull metrics for tweets in each window.
const SCAN_WINDOWS_MIN: Array<[number, number]> = [
  [12, 25], // 15m milestone (12-25 min old)
  [25, 45], // 30m milestone
  [55, 75], // 1h milestone
  [110, 130], // 2h milestone (last chance)
];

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

async function escalationsToday(): Promise<number> {
  if (!databaseService.isDbConnected()) return 0;
  const since = new Date(Date.now() - 24 * 3600_000);
  try {
    return await TweetPerformanceModel.countDocuments({
      escalated: true,
      escalationPostedAt: { $gte: since },
    });
  } catch {
    return 0;
  }
}

/**
 * Build the self-reply text. Asks the polisher for a TIGHT continuation that
 * adds ONE new data point and references the original. Uses a special event
 * type so the polisher prompt can recognize it (we'll teach it via prompt).
 */
async function generateSelfReplyText(parent: {
  asset: string;
  eventType: string;
  polishedText: string;
  replies: number;
  reposts: number;
  impressions: number;
  minutesSincePost: number;
}): Promise<string | null> {
  try {
    const { polishRareEvent } = await import("./rareEventPolisher");
    // Synthetic "escalation event". The polisher's general rules apply (≤3
    // sentences, no hashtags, etc.) — we lean on the SYSTEM_PROMPT's narrative
    // continuity guidance, telling it the prior tweet IS the recent post.
    const text = await polishRareEvent(
      {
        event_type: `${parent.eventType}_continuation`,
        asset: parent.asset,
        asset_class: "crypto",
        timeframe: "1h",
        headline:
          `Self-reply continuation for $${parent.asset}: original got ` +
          `${parent.replies} replies, ${parent.reposts} reposts, ${parent.impressions} impressions ` +
          `in ${Math.round(parent.minutesSincePost)} min. Add ONE new data point that wasn't in the original.`,
        rarity_percentile: 0,
        historical_occurrences: 0,
        history_span_days: 0,
        metrics: {
          parent_replies: parent.replies,
          parent_reposts: parent.reposts,
          parent_impressions: parent.impressions,
          minutes_since_parent: Math.round(parent.minutesSincePost),
        },
      },
      [
        {
          posted_at: new Date(
            Date.now() - parent.minutesSincePost * 60_000
          ).toISOString(),
          minutes_ago: Math.round(parent.minutesSincePost),
          summary: parent.polishedText,
        },
      ]
    );
    if (!text) return null;
    if (text === parent.polishedText) return null; // polisher fell back to original
    return text;
  } catch (err) {
    logger.warn(
      `[self-reply] text generation failed: ${err instanceof Error ? err.message : err}`
    );
    return null;
  }
}

/**
 * Main scan: find tweets in the early-engagement windows, refresh their
 * metrics, identify escalation candidates, post self-replies. Call this from
 * a cron every 5–10 minutes.
 */
export async function runEscalationScan(): Promise<{
  candidates: number;
  refreshed: number;
  escalated: number;
  skippedDailyCap: boolean;
}> {
  if (!ESCALATION_ENABLED) {
    return { candidates: 0, refreshed: 0, escalated: 0, skippedDailyCap: false };
  }

  // Gather candidates from any of the scan windows
  const seen = new Set<string>();
  const candidates: Array<{
    twitterId: string;
    asset: string;
    eventType: string;
    polishedText: string;
    postedAt: Date;
  }> = [];

  for (const [minAge, maxAge] of SCAN_WINDOWS_MIN) {
    const docs = await getRecentPostedNotEscalated({
      minAgeMinutes: minAge,
      maxAgeMinutes: maxAge,
    });
    for (const d of docs) {
      if (seen.has(d.twitterId)) continue;
      seen.add(d.twitterId);
      candidates.push({
        twitterId: d.twitterId,
        asset: d.asset,
        eventType: d.eventType,
        polishedText: d.polishedText,
        postedAt: new Date(d.postedAt),
      });
    }
  }

  if (candidates.length === 0) {
    return { candidates: 0, refreshed: 0, escalated: 0, skippedDailyCap: false };
  }

  // Daily cap check before spending on reads
  const todays = await escalationsToday();
  if (todays >= ESCALATION_MAX_PER_DAY) {
    logger.info(
      `[self-reply] daily cap reached (${todays}/${ESCALATION_MAX_PER_DAY}) — skipping scan`
    );
    return {
      candidates: candidates.length,
      refreshed: 0,
      escalated: 0,
      skippedDailyCap: true,
    };
  }

  // Refresh metrics for the candidates (owned-read $0.001 each)
  const refreshStats = await quickRefresh({
    twitterIds: candidates.map((c) => c.twitterId),
  });

  // Re-fetch the records with the now-updated metrics
  const refreshedDocs = await TweetPerformanceModel.find({
    twitterId: { $in: candidates.map((c) => c.twitterId) },
    escalated: { $ne: true },
  }).lean();

  let escalated = 0;
  for (const d of refreshedDocs) {
    if (todays + escalated >= ESCALATION_MAX_PER_DAY) break;

    const impressions = d.impressions ?? 0;
    const replies = d.replies ?? 0;
    const reposts = d.reposts ?? 0;

    if (impressions < ESCALATION_MIN_IMPRESSIONS) continue;

    const hitReplyBar = replies >= ESCALATION_REPLY_THRESHOLD;
    const hitRepostBar = reposts >= ESCALATION_REPOST_THRESHOLD;
    if (!hitReplyBar && !hitRepostBar) continue;

    const minutesSincePost =
      (Date.now() - new Date(d.postedAt).getTime()) / 60_000;

    const replyText = await generateSelfReplyText({
      asset: d.asset,
      eventType: d.eventType,
      polishedText: d.polishedText,
      replies,
      reposts,
      impressions,
      minutesSincePost,
    });
    if (!replyText) {
      logger.info(
        `[self-reply] ${d.twitterId} (${d.asset}): polisher returned empty/duplicate — skipping`
      );
      continue;
    }

    const reason =
      hitReplyBar && hitRepostBar
        ? `replies=${replies}≥${ESCALATION_REPLY_THRESHOLD} AND reposts=${reposts}≥${ESCALATION_REPOST_THRESHOLD}`
        : hitReplyBar
          ? `replies=${replies}≥${ESCALATION_REPLY_THRESHOLD} (impressions=${impressions})`
          : `reposts=${reposts}≥${ESCALATION_REPOST_THRESHOLD} (impressions=${impressions})`;

    try {
      const client = getClient();
      const result = await client.v2.tweet({
        text: replyText.slice(0, 280),
        reply: { in_reply_to_tweet_id: d.twitterId },
      });
      const newId = result.data?.id;
      if (!newId) {
        logger.warn(`[self-reply] no id returned for parent ${d.twitterId}`);
        continue;
      }
      await markEscalated({
        parentTwitterId: d.twitterId,
        escalationTwitterId: newId,
        reason,
      });
      logger.info(
        `[self-reply] ✅ posted ${newId} as reply to ${d.twitterId} (${d.asset}) — ${reason}`
      );
      escalated++;
    } catch (err) {
      logger.warn(
        `[self-reply] failed to post reply to ${d.twitterId}: ` +
          (err instanceof Error ? err.message : String(err))
      );
    }
  }

  return {
    candidates: candidates.length,
    refreshed: refreshStats.read,
    escalated,
    skippedDailyCap: false,
  };
}

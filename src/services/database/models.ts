import mongoose, { Schema, Model } from "mongoose";
import { PostRecord, AnalyticsRecord, TokenHistoryRecord } from "../../types";

/**
 * Post Record Schema
 * Stores all posts made by the bot across platforms
 */
const PostRecordSchema = new Schema<PostRecord>(
  {
    postType: {
      type: String,
      enum: ["surge", "feature", "weekly_hot", "volatile_tokens", "manual"],
      required: true,
      index: true,
    },
    platform: {
      type: String,
      enum: ["twitter", "telegram", "both"],
      required: true,
    },

    // Post identifiers
    twitterId: { type: String, index: true },
    telegramMessageId: { type: Number, index: true },

    // Token information
    tokenSymbol: { type: String, required: true, index: true },
    tokenName: { type: String, required: true },
    tokenId: { type: String, index: true },

    // Market data at time of post
    price: { type: Number, required: true },
    marketCap: { type: Number, required: true },
    volume24h: { type: Number, required: true },
    priceChange1h: { type: Number },
    priceChange24h: { type: Number },
    priceChange7d: { type: Number },

    // Surge/Feature specific data
    surgePercentage: { type: Number },
    surgeDirection: { type: String, enum: ["up", "down"] },
    timeframe: { type: String },
    significance: {
      type: String,
      enum: ["low", "medium", "high"],
      required: true,
    },
    featureType: { type: String },

    // Network and contract info
    network: { type: String, index: true },
    contractAddress: { type: String },

    // Content
    content: { type: String, required: true },
    analysis: {
      summary: { type: String },
      keyPoints: [{ type: String }],
      riskLevel: { type: String },
      sentiment: { type: String },
    },

    // Media
    hasImage: { type: Boolean, default: false },
    imagePath: { type: String },

    // Metadata
    timestamp: { type: Date, required: true, index: true },
    postedAt: { type: Date, required: true, default: Date.now },

    // Engagement tracking
    engagement: {
      twitterLikes: { type: Number, default: 0 },
      twitterRetweets: { type: Number, default: 0 },
      twitterReplies: { type: Number, default: 0 },
      telegramViews: { type: Number, default: 0 },
      lastUpdated: { type: Date },
    },

    // Status
    status: {
      type: String,
      enum: ["posted", "failed", "deleted"],
      default: "posted",
    },
    error: { type: String },
  },
  {
    timestamps: true, // Adds createdAt and updatedAt
    collection: "posts",
  }
);

// Indexes for common queries
PostRecordSchema.index({ tokenSymbol: 1, timestamp: -1 });
PostRecordSchema.index({ postType: 1, timestamp: -1 });
PostRecordSchema.index({ postedAt: -1 });
PostRecordSchema.index({ network: 1, timestamp: -1 });

/**
 * Analytics Record Schema
 * Daily aggregated statistics
 */
const AnalyticsRecordSchema = new Schema<AnalyticsRecord>(
  {
    date: { type: Date, required: true, unique: true, index: true },

    // Daily stats
    totalPosts: { type: Number, default: 0 },
    surgesPosts: { type: Number, default: 0 },
    featurePosts: { type: Number, default: 0 },
    weeklyHotPosts: { type: Number, default: 0 },

    // Platform breakdown
    twitterPosts: { type: Number, default: 0 },
    telegramPosts: { type: Number, default: 0 },
    bothPlatforms: { type: Number, default: 0 },

    // Performance
    avgSurgePercentage: { type: Number, default: 0 },
    topPerformingToken: {
      symbol: { type: String },
      surgePercentage: { type: Number },
    },

    // Token diversity
    uniqueTokens: { type: Number, default: 0 },
    topNetworks: [
      {
        network: { type: String },
        count: { type: Number },
      },
    ],

    // Engagement
    totalEngagement: {
      likes: { type: Number, default: 0 },
      retweets: { type: Number, default: 0 },
      replies: { type: Number, default: 0 },
    },
  },
  {
    timestamps: true,
    collection: "analytics",
  }
);

/**
 * Token History Schema
 * Tracks all posts for each token
 */
const TokenHistoryRecordSchema = new Schema<TokenHistoryRecord>(
  {
    tokenSymbol: { type: String, required: true, unique: true, index: true },
    tokenName: { type: String, required: true },
    tokenId: { type: String, required: true },

    // Historical posts
    posts: [
      {
        postId: { type: String, required: true },
        timestamp: { type: Date, required: true },
        surgePercentage: { type: Number },
        price: { type: Number, required: true },
        marketCap: { type: Number, required: true },
      },
    ],

    // Aggregated stats
    totalPosts: { type: Number, default: 0 },
    firstPosted: { type: Date, required: true },
    lastPosted: { type: Date, required: true },
    avgSurgePercentage: { type: Number, default: 0 },
    maxSurgePercentage: { type: Number, default: 0 },

    // Performance tracking
    priceAtFirstPost: { type: Number },
    priceAtLastPost: { type: Number },
    priceChangeOverall: { type: Number },
  },
  {
    timestamps: true,
    collection: "token_history",
  }
);

// Create models
export const PostModel: Model<PostRecord> = mongoose.model<PostRecord>(
  "Post",
  PostRecordSchema
);

export const AnalyticsModel: Model<AnalyticsRecord> =
  mongoose.model<AnalyticsRecord>("Analytics", AnalyticsRecordSchema);

export const TokenHistoryModel: Model<TokenHistoryRecord> =
  mongoose.model<TokenHistoryRecord>("TokenHistory", TokenHistoryRecordSchema);

/**
 * TweetPerformance — what we tweeted + the X-side engagement metrics we
 * fetched back from /2/users/me/tweets. Used by:
 *   - feedback loop: top performers feed back into the polisher's few-shots
 *   - early-engagement detection: if replies in first 15m exceed baseline,
 *     fire a self-reply with one new fact (compounds dwell + reply scores)
 */
export interface TweetPerformanceRecord {
  _id?: string;
  // Identity
  twitterId: string;            // the X post id (unique key)
  asset: string;                // "BTC", "DAI", etc — uppercased
  eventType: string;            // "surge_up", "stablecoin_depeg", etc — fine-grained
  postedAt: Date;
  hasMedia: boolean;

  // What we said
  polishedText: string;
  rawHeadline?: string;          // pre-polish (lets us measure polisher lift)

  // Latest snapshot (from the X API)
  impressions?: number;
  likes?: number;
  reposts?: number;
  replies?: number;
  quotes?: number;
  bookmarks?: number;
  lastFetchedAt?: Date;

  // Time-stamped snapshots, oldest first.
  // Cap stored snapshots at ~10 to keep doc size bounded.
  snapshots?: Array<{
    fetchedAt: Date;
    impressions: number;
    likes: number;
    reposts: number;
    replies: number;
    quotes: number;
  }>;

  // Derived
  engagementRate?: number;       // (likes+reposts+replies+quotes)/impressions
  repliesIn15m?: number;
  repliesIn1h?: number;

  // Self-reply bookkeeping (feature #2)
  escalated?: boolean;           // did we post a follow-up self-reply?
  escalationTwitterId?: string;
  escalationPostedAt?: Date;
  escalationReason?: string;
}

const TweetPerformanceSchema = new Schema<TweetPerformanceRecord>(
  {
    twitterId: { type: String, required: true, unique: true, index: true },
    asset: { type: String, required: true },
    eventType: { type: String, required: true },
    postedAt: { type: Date, required: true },
    hasMedia: { type: Boolean, default: false },

    polishedText: { type: String, required: true },
    rawHeadline: { type: String },

    impressions: { type: Number },
    likes: { type: Number },
    reposts: { type: Number },
    replies: { type: Number },
    quotes: { type: Number },
    bookmarks: { type: Number },
    lastFetchedAt: { type: Date },

    snapshots: [
      {
        fetchedAt: { type: Date, required: true },
        impressions: { type: Number, required: true },
        likes: { type: Number, required: true },
        reposts: { type: Number, required: true },
        replies: { type: Number, required: true },
        quotes: { type: Number, required: true },
      },
    ],

    engagementRate: { type: Number },
    repliesIn15m: { type: Number },
    repliesIn1h: { type: Number },

    escalated: { type: Boolean, default: false },
    escalationTwitterId: { type: String },
    escalationPostedAt: { type: Date },
    escalationReason: { type: String },
  },
  { timestamps: true, collection: "tweet_performance" }
);

TweetPerformanceSchema.index({ eventType: 1, impressions: -1 });
TweetPerformanceSchema.index({ asset: 1, postedAt: -1 });
TweetPerformanceSchema.index({ postedAt: -1 });
TweetPerformanceSchema.index({ escalated: 1, postedAt: -1 });

export const TweetPerformanceModel: Model<TweetPerformanceRecord> =
  mongoose.model<TweetPerformanceRecord>(
    "TweetPerformance",
    TweetPerformanceSchema
  );

/**
 * QuoteActivity — every quote-tweet we make (or would make, in dry-run).
 * Backs the anti-ban guardrails:
 *   - dedup: never quote the same source tweet twice (unique sourceTweetId)
 *   - per-account cooldown: query latest quotedAt for an author
 *   - daily cap: count non-dry-run quotes in the last 24h
 *   - global min-gap: latest quotedAt across all accounts
 */
export interface QuoteActivityRecord {
  _id?: string;
  sourceTweetId: string;       // the tweet we quoted (unique — dedup key)
  sourceAuthorId: string;
  sourceAuthorHandle: string;  // lowercased
  sourceText?: string;
  symbol: string;              // the token our quote added data about
  quoteText: string;           // what we posted
  ourTweetId?: string;         // null in dry-run
  dryRun: boolean;
  quotedAt: Date;
}

const QuoteActivitySchema = new Schema<QuoteActivityRecord>(
  {
    sourceTweetId: { type: String, required: true, unique: true, index: true },
    sourceAuthorId: { type: String, required: true },
    sourceAuthorHandle: { type: String, required: true },
    sourceText: { type: String },
    symbol: { type: String, required: true },
    quoteText: { type: String, required: true },
    ourTweetId: { type: String },
    dryRun: { type: Boolean, default: false },
    quotedAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "quote_activity" }
);

QuoteActivitySchema.index({ sourceAuthorId: 1, quotedAt: -1 });
QuoteActivitySchema.index({ dryRun: 1, quotedAt: -1 });

export const QuoteActivityModel: Model<QuoteActivityRecord> =
  mongoose.model<QuoteActivityRecord>("QuoteActivity", QuoteActivitySchema);

/**
 * QuoteCursor — single doc holding the recent-search `since_id` so each poll
 * only pays to read genuinely-new source tweets (not the whole 45m window
 * every time). Keeps the read-cost of the quote engine near-zero.
 */
export interface QuoteCursorRecord {
  _id?: string;
  key: string;        // always "default"
  sinceId?: string;
  updatedAt?: Date;
}

const QuoteCursorSchema = new Schema<QuoteCursorRecord>(
  {
    key: { type: String, required: true, unique: true },
    sinceId: { type: String },
  },
  { timestamps: true, collection: "quote_cursor" }
);

export const QuoteCursorModel: Model<QuoteCursorRecord> =
  mongoose.model<QuoteCursorRecord>("QuoteCursor", QuoteCursorSchema);


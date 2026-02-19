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


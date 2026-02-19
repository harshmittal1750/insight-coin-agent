import { PostModel, AnalyticsModel, TokenHistoryModel } from "./models";
import {
  PostRecord,
  SurgeDetection,
  AIAnalysis,
  FeatureType,
  PriceData,
} from "../../types";
import { logger } from "../../utils/logger";
import { databaseService } from "./connection";

/**
 * Post Database Service
 * Handles saving and retrieving post data from MongoDB
 */
class PostDatabaseService {
  /**
   * Save a surge post to the database
   */
  public async saveSurgePost(
    surge: SurgeDetection,
    analysis: AIAnalysis,
    twitterId?: string,
    telegramMessageId?: number,
    imagePath?: string,
    network?: string,
    contractAddress?: string
  ): Promise<string | null> {
    try {
      // Check if database is connected
      if (!databaseService.isDbConnected()) {
        logger.warn("⚠️ Database not connected, skipping post save");
        return null;
      }

      const platform = twitterId && telegramMessageId
        ? "both"
        : twitterId
          ? "twitter"
          : "telegram";

      const postData: any = {
        postType: "surge",
        platform,

        // Token info
        tokenSymbol: surge.token.symbol,
        tokenName: surge.token.name,
        tokenId: surge.token.id,

        // Market data
        price: surge.token.current_price,
        marketCap: surge.token.market_cap,
        volume24h: surge.token.volume_24h,
        priceChange1h: surge.token.price_change_1h,
        priceChange24h: surge.token.price_change_24h,

        // Surge data
        surgePercentage: surge.surgePercentage,
        surgeDirection: surge.direction,
        timeframe: surge.timeframe,
        significance: surge.significance,

        // Content
        content: this.generateContentPreview(analysis),
        analysis: {
          summary: analysis.summary,
          keyPoints: analysis.keyTakeaways,
          riskLevel: analysis.riskLevel,
          sentiment: analysis.sentiment,
        },

        // Media
        hasImage: !!imagePath,

        // Timestamps
        timestamp: surge.timestamp,
        postedAt: new Date(),

        status: "posted",
      };

      // Add optional fields only if they exist
      if (twitterId) postData.twitterId = twitterId;
      if (telegramMessageId) postData.telegramMessageId = telegramMessageId;
      if (network) postData.network = network;
      if (contractAddress) postData.contractAddress = contractAddress;
      if (imagePath) postData.imagePath = imagePath;

      const post = await PostModel.create(postData);
      logger.info(`💾 Saved surge post to database: ${post._id}`);

      // Update token history
      await this.updateTokenHistory(
        surge.token,
        post._id!.toString(),
        surge.timestamp,
        surge.surgePercentage
      );

      // Update daily analytics
      await this.updateDailyAnalytics(postData);

      return post._id!.toString();
    } catch (error) {
      logger.error("❌ Failed to save surge post to database:", error);
      return null;
    }
  }

  /**
   * Save a feature post to the database
   */
  public async saveFeaturePost(
    featureType: FeatureType,
    token: PriceData,
    analysis: AIAnalysis,
    significance: "low" | "medium" | "high",
    twitterId?: string,
    telegramMessageId?: number,
    imagePath?: string
  ): Promise<string | null> {
    try {
      if (!databaseService.isDbConnected()) {
        logger.warn("⚠️ Database not connected, skipping post save");
        return null;
      }

      const platform = twitterId && telegramMessageId
        ? "both"
        : twitterId
          ? "twitter"
          : "telegram";

      const postData: any = {
        postType: "feature",
        platform,

        tokenSymbol: token.symbol,
        tokenName: token.name,
        tokenId: token.id,

        price: token.current_price,
        marketCap: token.market_cap,
        volume24h: token.volume_24h,
        priceChange1h: token.price_change_1h,
        priceChange24h: token.price_change_24h,

        significance,
        featureType,

        content: this.generateContentPreview(analysis),
        analysis: {
          summary: analysis.summary,
          keyPoints: analysis.keyTakeaways,
          riskLevel: analysis.riskLevel,
          sentiment: analysis.sentiment,
        },

        hasImage: !!imagePath,

        timestamp: new Date(),
        postedAt: new Date(),

        status: "posted",
      };

      if (twitterId) postData.twitterId = twitterId;
      if (telegramMessageId) postData.telegramMessageId = telegramMessageId;
      if (imagePath) postData.imagePath = imagePath;

      const post = await PostModel.create(postData);
      logger.info(`💾 Saved feature post to database: ${post._id}`);

      await this.updateTokenHistory(token, post._id!.toString(), new Date());
      await this.updateDailyAnalytics(postData);

      return post._id!.toString();
    } catch (error) {
      logger.error("❌ Failed to save feature post to database:", error);
      return null;
    }
  }

  /**
   * Save a weekly hot projects post
   */
  public async saveWeeklyHotPost(
    projects: Array<{
      symbol: string;
      name: string;
      id?: string;
      change7d: number;
      price: number;
      marketCap: number;
    }>,
    twitterId?: string,
    telegramMessageId?: number,
    imagePath?: string
  ): Promise<string | null> {
    try {
      if (!databaseService.isDbConnected()) {
        logger.warn("⚠️ Database not connected, skipping post save");
        return null;
      }

      const platform = twitterId && telegramMessageId
        ? "both"
        : twitterId
          ? "twitter"
          : "telegram";

      // Use the top performing project as the main token
      const topProject = projects[0];
      if (!topProject) {
        logger.warn("⚠️ No projects in weekly hot post");
        return null;
      }

      const postData: any = {
        postType: "weekly_hot",
        platform,

        tokenSymbol: topProject.symbol,
        tokenName: topProject.name,
        tokenId: topProject.id || topProject.symbol.toLowerCase(),

        price: topProject.price,
        marketCap: topProject.marketCap,
        volume24h: 0, // Not available for weekly posts
        priceChange7d: topProject.change7d,

        significance: "high",

        content: `Weekly Hot Projects: ${projects.map((p) => p.symbol).join(", ")}`,
        analysis: {
          summary: `Top ${projects.length} performing tokens this week`,
          keyPoints: projects.map(
            (p) => `${p.symbol}: +${p.change7d.toFixed(2)}%`
          ),
        },

        hasImage: !!imagePath,

        timestamp: new Date(),
        postedAt: new Date(),

        status: "posted",
      };

      if (twitterId) postData.twitterId = twitterId;
      if (telegramMessageId) postData.telegramMessageId = telegramMessageId;
      if (imagePath) postData.imagePath = imagePath;

      const post = await PostModel.create(postData);
      logger.info(`💾 Saved weekly hot post to database: ${post._id}`);

      await this.updateDailyAnalytics(postData);

      return post._id!.toString();
    } catch (error) {
      logger.error("❌ Failed to save weekly hot post to database:", error);
      return null;
    }
  }

  /**
   * Save a volatile tokens post to the database
   */
  public async saveVolatileTokensPost(
    tokens: any[], // VolatileToken[] from weeklyVolatileTokensService
    tweetText: string,
    twitterId?: string,
    telegramMessageId?: number,
    imagePath?: string,
    referralLinkIncluded: boolean = false
  ): Promise<string | null> {
    try {
      if (!databaseService.isDbConnected()) {
        logger.warn("⚠️ Database not connected, skipping post save");
        return null;
      }

      const platform = twitterId && telegramMessageId
        ? "both"
        : twitterId
          ? "twitter"
          : "telegram";

      // Use the most volatile token as the main token
      const topToken = tokens[0];
      if (!topToken) {
        logger.warn("⚠️ No tokens in volatile post");
        return null;
      }

      const postData: any = {
        postType: "volatile_tokens",
        platform,

        tokenSymbol: topToken.symbol,
        tokenName: topToken.name,
        tokenId: topToken.tokenId || topToken.symbol.toLowerCase(),

        price: topToken.lastPrice,
        marketCap: topToken.lastMarketCap,
        volume24h: 0, // Not available

        significance: "high",

        content: `Volatile Tokens: ${tokens.map((t) => t.symbol).join(", ")}`,
        analysis: {
          summary: `Top ${tokens.length} most volatile tokens this week`,
          keyPoints: tokens.map(
            (t) => `${t.symbol}: ${t.totalSurges} surges, ${t.avgSurgePercentage.toFixed(1)}% avg`
          ),
        },

        hasImage: !!imagePath,
        referralLinkIncluded,

        timestamp: new Date(),
        postedAt: new Date(),

        status: "posted",
      };

      if (twitterId) postData.twitterId = twitterId;
      if (telegramMessageId) postData.telegramMessageId = telegramMessageId;
      if (imagePath) postData.imagePath = imagePath;
      if (topToken.network) postData.network = topToken.network;

      const post = await PostModel.create(postData);
      logger.info(`💾 Saved volatile tokens post to database: ${post._id}`);

      await this.updateDailyAnalytics(postData);

      return post._id!.toString();
    } catch (error) {
      logger.error("❌ Failed to save volatile tokens post to database:", error);
      return null;
    }
  }

  /**
   * Update token history
   */
  private async updateTokenHistory(
    token: PriceData,
    postId: string,
    timestamp: Date,
    surgePercentage?: number
  ): Promise<void> {
    try {
      const existingHistory = await TokenHistoryModel.findOne({
        tokenSymbol: token.symbol,
      });

      if (existingHistory) {
        // Update existing history
        const postEntry: any = {
          postId,
          timestamp,
          price: token.current_price,
          marketCap: token.market_cap,
        };
        if (surgePercentage !== undefined) {
          postEntry.surgePercentage = surgePercentage;
        }
        existingHistory.posts.push(postEntry);

        existingHistory.totalPosts += 1;
        existingHistory.lastPosted = timestamp;
        existingHistory.priceAtLastPost = token.current_price;

        if (surgePercentage) {
          const allSurges = existingHistory.posts
            .map((p) => p.surgePercentage)
            .filter((s): s is number => s !== undefined);

          existingHistory.avgSurgePercentage =
            allSurges.reduce((sum, s) => sum + s, 0) / allSurges.length;

          existingHistory.maxSurgePercentage = Math.max(
            existingHistory.maxSurgePercentage,
            surgePercentage
          );
        }

        if (existingHistory.priceAtFirstPost) {
          existingHistory.priceChangeOverall =
            ((token.current_price - existingHistory.priceAtFirstPost) /
              existingHistory.priceAtFirstPost) *
            100;
        }

        await existingHistory.save();
      } else {
        // Create new history
        await TokenHistoryModel.create({
          tokenSymbol: token.symbol,
          tokenName: token.name,
          tokenId: token.id,
          posts: [
            {
              postId,
              timestamp,
              surgePercentage,
              price: token.current_price,
              marketCap: token.market_cap,
            },
          ],
          totalPosts: 1,
          firstPosted: timestamp,
          lastPosted: timestamp,
          avgSurgePercentage: surgePercentage || 0,
          maxSurgePercentage: surgePercentage || 0,
          priceAtFirstPost: token.current_price,
          priceAtLastPost: token.current_price,
          priceChangeOverall: 0,
        });
      }

      logger.info(`💾 Updated token history for ${token.symbol}`);
    } catch (error) {
      logger.error("❌ Failed to update token history:", error);
    }
  }

  /**
   * Update daily analytics
   */
  private async updateDailyAnalytics(
    postData: Partial<PostRecord>
  ): Promise<void> {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      let analytics = await AnalyticsModel.findOne({ date: today });

      if (!analytics) {
        analytics = await AnalyticsModel.create({
          date: today,
          totalPosts: 0,
          surgesPosts: 0,
          featurePosts: 0,
          weeklyHotPosts: 0,
          twitterPosts: 0,
          telegramPosts: 0,
          bothPlatforms: 0,
          avgSurgePercentage: 0,
          uniqueTokens: 0,
          topNetworks: [],
        });
      }

      // Update counts
      analytics.totalPosts += 1;

      if (postData.postType === "surge") analytics.surgesPosts += 1;
      if (postData.postType === "feature") analytics.featurePosts += 1;
      if (postData.postType === "weekly_hot") analytics.weeklyHotPosts += 1;

      if (postData.platform === "twitter") analytics.twitterPosts += 1;
      if (postData.platform === "telegram") analytics.telegramPosts += 1;
      if (postData.platform === "both") analytics.bothPlatforms += 1;

      // Update surge percentage
      if (postData.surgePercentage) {
        const currentTotal =
          analytics.avgSurgePercentage * (analytics.surgesPosts - 1);
        analytics.avgSurgePercentage =
          (currentTotal + postData.surgePercentage) / analytics.surgesPosts;

        // Update top performing token
        if (
          !analytics.topPerformingToken ||
          postData.surgePercentage >
            (analytics.topPerformingToken.surgePercentage || 0)
        ) {
          analytics.topPerformingToken = {
            symbol: postData.tokenSymbol!,
            surgePercentage: postData.surgePercentage,
          };
        }
      }

      // Update network stats
      if (postData.network) {
        const networkIndex = analytics.topNetworks.findIndex(
          (n) => n.network === postData.network
        );
        if (networkIndex >= 0) {
          analytics.topNetworks[networkIndex]!.count += 1;
        } else {
          analytics.topNetworks.push({
            network: postData.network,
            count: 1,
          });
        }
        // Sort by count
        analytics.topNetworks.sort((a, b) => b.count - a.count);
      }

      // Update unique tokens count
      const uniqueTokensToday = await PostModel.distinct("tokenSymbol", {
        postedAt: { $gte: today },
      });
      analytics.uniqueTokens = uniqueTokensToday.length;

      await analytics.save();
      logger.info("💾 Updated daily analytics");
    } catch (error) {
      logger.error("❌ Failed to update daily analytics:", error);
    }
  }

  /**
   * Generate content preview from analysis
   */
  private generateContentPreview(analysis: AIAnalysis): string {
    const preview = analysis.summary.substring(0, 200);
    return preview + (analysis.summary.length > 200 ? "..." : "");
  }

  /**
   * Get posts by token
   */
  public async getPostsByToken(
    tokenSymbol: string,
    limit: number = 10
  ): Promise<PostRecord[]> {
    try {
      if (!databaseService.isDbConnected()) {
        return [];
      }

      return await PostModel.find({ tokenSymbol })
        .sort({ postedAt: -1 })
        .limit(limit)
        .lean();
    } catch (error) {
      logger.error("❌ Failed to get posts by token:", error);
      return [];
    }
  }

  /**
   * Get recent posts
   */
  public async getRecentPosts(limit: number = 20): Promise<PostRecord[]> {
    try {
      if (!databaseService.isDbConnected()) {
        return [];
      }

      return await PostModel.find()
        .sort({ postedAt: -1 })
        .limit(limit)
        .lean();
    } catch (error) {
      logger.error("❌ Failed to get recent posts:", error);
      return [];
    }
  }

  /**
   * Get daily analytics
   */
  public async getDailyAnalytics(date: Date) {
    try {
      if (!databaseService.isDbConnected()) {
        return null;
      }

      const startOfDay = new Date(date);
      startOfDay.setHours(0, 0, 0, 0);

      return await AnalyticsModel.findOne({ date: startOfDay }).lean();
    } catch (error) {
      logger.error("❌ Failed to get daily analytics:", error);
      return null;
    }
  }

  /**
   * Get token history
   */
  public async getTokenHistory(tokenSymbol: string) {
    try {
      if (!databaseService.isDbConnected()) {
        return null;
      }

      return await TokenHistoryModel.findOne({ tokenSymbol }).lean();
    } catch (error) {
      logger.error("❌ Failed to get token history:", error);
      return null;
    }
  }
}

// Export singleton instance
export const postDatabase = new PostDatabaseService();


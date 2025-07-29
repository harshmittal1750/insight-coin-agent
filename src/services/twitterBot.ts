import { TwitterApi, TweetV2PostTweetResult } from "twitter-api-v2";
import {
  SurgeDetection,
  AIAnalysis,
  TweetData,
  TwitterAPIError,
} from "../types";
import { config } from "../config";
import { logger, logAPIError, logTweetPosted } from "../utils/logger";

export class TwitterBot {
  private readonly twitterClient: TwitterApi;
  private readonly maxTweetLength: number = 280;

  constructor() {
    this.twitterClient = new TwitterApi({
      appKey: config.twitter.consumerKey,
      appSecret: config.twitter.consumerSecret,
      accessToken: config.twitter.accessToken,
      accessSecret: config.twitter.accessSecret,
    });
  }

  /**
   * Generate and post a tweet about a crypto surge
   * @param surge The detected surge
   * @param analysis AI analysis of the surge
   * @returns Tweet ID if successful
   */
  public async postSurgeTweet(
    surge: SurgeDetection,
    analysis: AIAnalysis
  ): Promise<string> {
    try {
      const tweetData = this.generateTweetContent(surge, analysis);

      logger.info(
        `Posting tweet for ${surge.token.symbol}: ${tweetData.content.substring(
          0,
          50
        )}...`
      );

      const result: TweetV2PostTweetResult = await this.twitterClient.v2.tweet(
        tweetData.content
      );

      if (!result.data?.id) {
        throw new TwitterAPIError("No tweet ID returned from Twitter API");
      }

      logTweetPosted(surge.token.symbol, result.data.id, tweetData.content);
      return result.data.id;
    } catch (error) {
      if (error instanceof TwitterAPIError) {
        throw error;
      }

      if (error instanceof Error) {
        logAPIError("Twitter", error);
        throw new TwitterAPIError(`Failed to post tweet: ${error.message}`);
      }

      throw new TwitterAPIError(`Unexpected error posting tweet: ${error}`);
    }
  }

  /**
   * Generate tweet content based on surge and AI analysis
   * @param surge The detected surge
   * @param analysis AI analysis of the surge
   * @returns Formatted tweet data
   */
  private generateTweetContent(
    surge: SurgeDetection,
    analysis: AIAnalysis
  ): TweetData {
    const { token, surgePercentage, timeframe, significance } = surge;

    // Create base tweet content
    const priceFormatted = this.formatPrice(token.current_price);
    const percentageFormatted = surgePercentage.toFixed(2);

    // Generate main content
    let content = `🚀 $${token.symbol} SURGE ALERT!\n\n`;
    content += `📈 +${percentageFormatted}% in ${timeframe}\n`;
    content += `💰 Current Price: $${priceFormatted}\n`;
    content += `🔍 ${analysis.summary}\n\n`;

    // Add key takeaway if space allows
    if (analysis.keyTakeaways.length > 0) {
      const takeaway = analysis.keyTakeaways[0];
      const potentialAddition = `💡 ${takeaway}\n\n`;

      if (
        content.length + potentialAddition.length <
        this.maxTweetLength - 50
      ) {
        // Leave room for hashtags
        content += potentialAddition;
      }
    }

    // Add hashtags
    const hashtags = this.generateHashtags(
      token.symbol,
      significance,
      analysis.sentiment
    );
    const hashtagString = hashtags.join(" ");

    // Ensure tweet fits within character limit
    if (content.length + hashtagString.length > this.maxTweetLength) {
      // Trim content to fit
      const availableSpace = this.maxTweetLength - hashtagString.length - 3; // 3 for "..."
      content = content.substring(0, availableSpace) + "...";
    }

    content += hashtagString;

    return {
      content,
      hashtags,
      characterCount: content.length,
      surge,
      analysis,
    };
  }

  /**
   * Generate relevant hashtags for the tweet
   * @param symbol Token symbol
   * @param significance Surge significance level
   * @param sentiment Analysis sentiment
   * @returns Array of hashtags
   */
  private generateHashtags(
    symbol: string,
    significance: string,
    sentiment: string
  ): string[] {
    const hashtags = ["#Crypto", "#PriceSurge"];

    // Add token-specific hashtag
    hashtags.push(`#${symbol}`);

    // Add significance-based hashtags
    if (significance === "high") {
      hashtags.push("#BreakingOut");
    } else if (significance === "medium") {
      hashtags.push("#TradingAlert");
    }

    // Add sentiment-based hashtags
    if (sentiment === "bullish") {
      hashtags.push("#Bullish");
    } else if (sentiment === "bearish") {
      hashtags.push("#Bearish");
    }

    // Add generic trading hashtags
    hashtags.push("#Trading", "#CryptoAlert");

    return hashtags;
  }

  /**
   * Format price with appropriate decimal places
   * @param price Price value
   * @returns Formatted price string
   */
  private formatPrice(price: number): string {
    if (price >= 1) {
      return price.toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 6,
      });
    } else {
      // For prices less than $1, show more decimal places
      return price.toLocaleString("en-US", {
        minimumFractionDigits: 4,
        maximumFractionDigits: 8,
      });
    }
  }

  /**
   * Post multiple tweets in sequence with delays
   * @param surgeTweetPairs Array of surge-analysis pairs to tweet
   * @param delayMs Delay between tweets in milliseconds (default: 30 seconds)
   * @returns Array of tweet IDs
   */
  public async postMultipleTweets(
    surgeTweetPairs: Array<{ surge: SurgeDetection; analysis: AIAnalysis }>,
    delayMs: number = 30000
  ): Promise<string[]> {
    const tweetIds: string[] = [];

    for (let i = 0; i < surgeTweetPairs.length; i++) {
      const pair = surgeTweetPairs[i];
      if (!pair) continue;

      const { surge, analysis } = pair;

      try {
        const tweetId = await this.postSurgeTweet(surge, analysis);
        tweetIds.push(tweetId);

        // Add delay between tweets (except for the last one)
        if (i < surgeTweetPairs.length - 1) {
          logger.info(`Waiting ${delayMs}ms before next tweet...`);
          await this.delay(delayMs);
        }
      } catch (error) {
        logger.error(`Failed to post tweet for ${surge.token.symbol}:`, error);
        // Continue with other tweets
      }
    }

    return tweetIds;
  }

  /**
   * Test Twitter API connection
   * @returns True if connection is successful
   */
  public async testConnection(): Promise<boolean> {
    try {
      const user = await this.twitterClient.v2.me();
      logger.info(
        `Twitter API connection successful. Authenticated as: ${user.data?.username}`
      );
      return true;
    } catch (error) {
      logAPIError("Twitter Connection Test", error as Error);
      return false;
    }
  }

  /**
   * Get rate limit status for tweets
   * @returns Rate limit information
   */
  public async getRateLimitStatus(): Promise<any> {
    try {
      const rateLimits = await this.twitterClient.v1.rateLimitStatuses();
      return rateLimits.resources.statuses;
    } catch (error) {
      logAPIError("Twitter Rate Limit Check", error as Error);
      return null;
    }
  }

  /**
   * Delete a tweet by ID
   * @param tweetId The ID of the tweet to delete
   * @returns True if deletion was successful
   */
  public async deleteTweet(tweetId: string): Promise<boolean> {
    try {
      await this.twitterClient.v2.deleteTweet(tweetId);
      logger.info(`Successfully deleted tweet ${tweetId}`);
      return true;
    } catch (error) {
      logAPIError("Twitter Delete", error as Error);
      return false;
    }
  }

  /**
   * Add delay between operations
   * @param ms Milliseconds to wait
   */
  private async delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Validate tweet content before posting
   * @param content Tweet content to validate
   * @returns Validation result with any issues
   */
  private validateTweetContent(content: string): {
    valid: boolean;
    issues: string[];
  } {
    const issues: string[] = [];

    if (content.length === 0) {
      issues.push("Tweet content is empty");
    }

    if (content.length > this.maxTweetLength) {
      issues.push(
        `Tweet exceeds maximum length of ${this.maxTweetLength} characters`
      );
    }

    // Check for potential spam indicators
    const exclamationCount = (content.match(/!/g) || []).length;
    if (exclamationCount > 5) {
      issues.push("Tweet contains too many exclamation marks");
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }
}

// Singleton instance
export const twitterBot = new TwitterBot();

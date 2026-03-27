import { TwitterApi, TweetV2PostTweetResult } from "twitter-api-v2";
import {
  SurgeDetection,
  AIAnalysis,
  TweetData,
  TwitterAPIError,
  AirdropNewsItem,
  DepegAlert,
  VolumeSpikeAlert,
} from "../../types";
import { config } from "../../config";
import { logger, logAPIError, logTweetPosted } from "../../utils/logger";
import {
  getEnhancedTokenInfo,
  getNetworkEmoji,
  getNetworkDisplayName,
  getTradingPlatformInfo,
  formatPrice,
  formatMarketCap,
  shortenAddress,
  isLikelyMemecoin,
  isLikelyStablecoin,
  getTokenQualityScore,
  getSurgeTypeDetailed,
  getTokenAgeDays,
  generateDynamicHashtags,
  getEngagementHook,
} from "../../utils/tokenUtils";
import { fundingRateService } from "../market-data/fundingRateService";
import { getStateDir } from "../../utils/paths";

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
   * Generate and post a high-quality tweet about a crypto surge
   * @param surge The detected surge
   * @param analysis AI analysis of the surge
   * @param imagePath Optional path to image to include with tweet
   * @returns Tweet ID if successful
   */
  public async postSurgeTweet(
    surge: SurgeDetection,
    analysis: AIAnalysis,
    imagePath?: string
  ): Promise<string> {
    try {
      const tweetData = await this.generateHighQualityTweetContent(
        surge,
        analysis
      );

      logger.info(
        `Posting tweet for ${surge.token.symbol}: ${tweetData.content.substring(
          0,
          50
        )}...`
      );

      // Handle image upload if provided
      let mediaIds: string[] | undefined;
      if (imagePath) {
        try {
          logger.info(`📷 Uploading image: ${imagePath}`);
          const fs = require("fs");
          if (fs.existsSync(imagePath)) {
            const mediaId = await this.twitterClient.v1.uploadMedia(imagePath);
            mediaIds = [mediaId];
            logger.info(`✅ Image uploaded with media ID: ${mediaId}`);
          } else {
            logger.warn(
              `Image file not found: ${imagePath}, posting without image`
            );
          }
        } catch (imageError) {
          logger.warn(
            `Failed to upload image: ${imageError}, posting without image`
          );
        }
      }

      const tweetOptions: any = { text: tweetData.content };
      if (mediaIds && mediaIds.length > 0) {
        tweetOptions.media = { media_ids: mediaIds };
      }

      const result: TweetV2PostTweetResult =
        await this.twitterClient.v2.tweet(tweetOptions);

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
   * Generate high-quality, engaging tweet content that users will love to read and follow
   * @param surge The detected surge
   * @param analysis AI analysis of the surge
   * @returns Formatted tweet data optimized for engagement
   */
  public async generateHighQualityTweetContent(
    surge: SurgeDetection,
    analysis: AIAnalysis
  ): Promise<TweetData> {
    const { token, surgePercentage, timeframe, significance } = surge;

    // Get enhanced token information using shared utilities
    const enhancedInfo = getEnhancedTokenInfo(token);
    const isMemecoin = isLikelyMemecoin(token.symbol, token.name);
    const isStablecoin = isLikelyStablecoin(token.symbol, token.name);
    const qualityScore = getTokenQualityScore(token, enhancedInfo || undefined);

    // Format data using shared utilities
    const priceFormatted = formatPrice(token.current_price);
    const percentageFormatted = surgePercentage.toFixed(2);
    const mcapFormatted = formatMarketCap(token.market_cap);

    // Fetch funding rate data for the token
    let fundingRateInfo = "";
    try {
      const annualFunding = await fundingRateService.getAnnualFundingRate(
        token.symbol
      );
      if (annualFunding) {
        fundingRateInfo = `\n${fundingRateService.formatForTweet(annualFunding)}`;
        logger.info(
          `✅ Added funding rate to tweet: ${annualFunding.annualRate.toFixed(1)}% annual for ${token.symbol}`
        );
      }
    } catch (error) {
      logger.warn(
        `⚠️ Failed to fetch funding rate for ${token.symbol}, continuing without it:`,
        error
      );
    }

    // Enhanced direction indicators with rarity emphasis
    const directionEmoji = surge.direction === "down" ? "📉" : "📈";
    const alertType = getSurgeTypeDetailed(percentageFormatted, surge.direction, isStablecoin);
    const rarityIndicator =
      significance === "high"
        ? "🔥 RARE "
        : significance === "medium"
          ? "⚡ "
          : "";
    const memeIndicator = isMemecoin ? "🐸 " : "";
    const stablecoinIndicator = isStablecoin && surge.direction === "down" ? "🚨 " : "";

    // Generate engaging, high-quality content that users will love
    let content = `${rarityIndicator}${stablecoinIndicator}${memeIndicator}$${token.symbol} ${alertType}!\n\n`;
    content += `${directionEmoji} ${surge.direction === "down" ? "" : "+"}${percentageFormatted}% in ${timeframe}\n`;
    content += `💰 $${priceFormatted}\n`;
    content += `💎 MCap: ${mcapFormatted}\n`;

    // Add stablecoin context for drops
    if (isStablecoin && surge.direction === "down") {
      const absPercent = Math.abs(surgePercentage);
      if (absPercent >= 10) {
        content += `⚠️ Stablecoin lost peg — possible rug or collapse\n`;
      } else if (absPercent >= 2) {
        content += `⚠️ Stablecoin depegging — monitor closely\n`;
      } else {
        content += `⚠️ Stablecoin drifting from peg\n`;
      }
    }

    // Add token age warning for new tokens
    const tokenAgeDays = getTokenAgeDays(token.pool_created_at);
    if (tokenAgeDays !== null && tokenAgeDays < 7) {
      const ageLabel = tokenAgeDays < 1
        ? `${Math.round(tokenAgeDays * 24)}h`
        : `${Math.round(tokenAgeDays)}d`;
      content += `🆕 New token (${ageLabel} old) — higher risk\n`;
    }

    // Add funding rate information if available
    if (fundingRateInfo) {
      content += fundingRateInfo;
    }

    // Add smart money signal if available (Nansen)
    if (surge.smartMoney && surge.smartMoney.signal !== "neutral") {
      const sm = surge.smartMoney;
      const fl = sm.flowIntelligence;
      const fmt = (v: number) => {
        const a = Math.abs(v);
        const s = v >= 0 ? "+" : "-";
        if (a >= 1_000_000) return `${s}$${(a / 1_000_000).toFixed(1)}M`;
        if (a >= 1_000) return `${s}$${(a / 1_000).toFixed(0)}K`;
        return `${s}$${a.toFixed(0)}`;
      };
      const isAccumulating = sm.signal === "accumulating";
      const totalFlow = fl?.totalSmartMoneyNetFlowUsd ?? 0;

      // Compact verdict for Twitter's character limit
      const isUp = surge.direction === "up";
      let verdict: string;
      if (isUp && isAccumulating) verdict = "Conviction buy";
      else if (isUp && !isAccumulating) verdict = "Caution: exit liquidity";
      else if (!isUp && isAccumulating) verdict = "Buying the dip";
      else verdict = "Risk: further downside";

      content += `🧠 SM ${isAccumulating ? "Buying" : "Selling"} ${fmt(totalFlow)}`;
      // Add top category if space permits
      if (fl) {
        const biggest = [
          { label: "Whales", val: fl.whaleNetFlowUsd },
          { label: "Traders", val: fl.smartTraderNetFlowUsd },
          { label: "Funds", val: fl.fundNetFlowUsd },
        ]
          .filter((c) => Math.abs(c.val) >= 1_000)
          .sort((a, b) => Math.abs(b.val) - Math.abs(a.val));
        if (biggest.length > 0 && biggest[0]) {
          content += ` (${biggest[0].label} ${fmt(biggest[0].val)})`;
        }
      }
      content += `\n${verdict}\n`;
    }

    // Add network information with enhanced context
    if (enhancedInfo?.network) {
      const networkEmoji = getNetworkEmoji(enhancedInfo.network);
      const networkName = getNetworkDisplayName(enhancedInfo.network);
      content += `${networkEmoji} ${networkName}`;

      // Add contract address if available and space permits
      if (enhancedInfo.address && enhancedInfo.address !== "unknown") {
        // For EVM chains, try to get the actual token contract address
        let displayAddress = enhancedInfo.address;

        // Import token utilities
        const { getTokenContractAddress, isEvmNetwork } = await import(
          "../../utils/tokenUtils"
        );

        if (enhancedInfo.network && isEvmNetwork(enhancedInfo.network)) {
          try {
            const tokenContract = await getTokenContractAddress(
              enhancedInfo,
              surge.token.symbol
            );
            if (tokenContract && tokenContract !== enhancedInfo.address) {
              displayAddress = tokenContract;
              logger.info(
                `🔍 Resolved token contract: ${tokenContract} for ${surge.token.symbol}`
              );
            }
          } catch (error) {
            logger.warn(
              `Failed to resolve token contract for ${surge.token.symbol}:`,
              error
            );
          }
        }

        const fullAddress = shortenAddress(displayAddress, true); // Use full address
        const networkLabel =
          enhancedInfo.network && isEvmNetwork(enhancedInfo.network)
            ? "Contract"
            : "Address";
        content += `\n📋 ${networkLabel}: ${fullAddress}`;
      }
      content += `\n`;
    }

    // Add trading link with enhanced context
    let tradingLink = "";
    if (
      enhancedInfo?.network &&
      enhancedInfo?.address &&
      enhancedInfo.address !== "unknown"
    ) {
      const platformInfo = getTradingPlatformInfo(enhancedInfo.network);
      if (platformInfo) {
        tradingLink = `\n🔗 Trade on ${platformInfo.tag}\n`;
      }
    }

    // Add referral link if enabled
    let referralLink = "";
    if (config.referral.enabled) {
      referralLink = `\nStart trading on ${config.referral.username} with ${config.referral.link}\n`;
    }

    // Add high-quality analysis snippet that users will find valuable
    let analysisSnippet = "";
    if (analysis.summary && analysis.summary.length > 0) {
      // Use the first key takeaway or a short summary
      const keyInsight = analysis.keyTakeaways?.[0] || analysis.summary;
      if (keyInsight.length <= 80) {
        analysisSnippet = `\n💡 ${keyInsight}`;
      }
    }

    // Dynamic, varied hashtags
    const hashtags = generateDynamicHashtags(
      token,
      surge.direction,
      surgePercentage,
      significance,
      isStablecoin,
      isMemecoin,
      enhancedInfo?.network || token.network
    );
    const hashtagString = "\n\n" + hashtags.join(" ");

    // Add disclaimer
    const disclaimer = "\n⚠️ NFA • DYOR";

    // Engagement hook (every 3rd tweet)
    const engagementHook = getEngagementHook();

    // Build the final tweet with priority ordering
    const potentialFooter =
      analysisSnippet + tradingLink + referralLink + engagementHook + disclaimer + hashtagString;

    // Check if everything fits
    if (content.length + potentialFooter.length <= this.maxTweetLength) {
      content += potentialFooter;
    } else {
      // Priority: analysis snippet > trading link > referral link > hashtags > disclaimer
      let remainingSpace =
        this.maxTweetLength - content.length - disclaimer.length - 10;

      // Add analysis snippet if it fits
      if (analysisSnippet && analysisSnippet.length <= remainingSpace) {
        content += analysisSnippet;
        remainingSpace -= analysisSnippet.length;
      }

      // Add trading link if it fits
      if (tradingLink && tradingLink.length <= remainingSpace) {
        content += tradingLink;
        remainingSpace -= tradingLink.length;
      }

      // Add referral link if it fits
      if (referralLink && referralLink.length <= remainingSpace) {
        content += referralLink;
        remainingSpace -= referralLink.length;
      }

      // Add engagement hook if it fits
      if (engagementHook && engagementHook.length <= remainingSpace) {
        content += engagementHook;
        remainingSpace -= engagementHook.length;
      }

      // Add hashtags if they fit
      if (hashtagString.length <= remainingSpace) {
        content += hashtagString;
      }

      // Always add disclaimer
      content += disclaimer;
    }

    return {
      content,
      hashtags,
      characterCount: content.length,
      surge,
      analysis,
    };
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
   * Format and post an airdrop news tweet
   * @param newsItem The airdrop news item to tweet about
   * @returns Tweet ID if successful
   */
  public async postAirdropTweet(newsItem: AirdropNewsItem): Promise<string> {
    try {
      const tweetText = this.formatAirdropTweet(newsItem);

      logger.info(
        `Posting airdrop tweet: ${newsItem.title.substring(0, 50)}...`
      );

      const result = await this.twitterClient.v2.tweet({ text: tweetText });

      if (!result.data?.id) {
        throw new TwitterAPIError("No tweet ID returned from Twitter API");
      }

      logger.info(`✅ Airdrop tweet posted: ${result.data.id}`);
      return result.data.id;
    } catch (error) {
      if (error instanceof TwitterAPIError) {
        throw error;
      }
      if (error instanceof Error) {
        logAPIError("Twitter Airdrop", error);
        throw new TwitterAPIError(
          `Failed to post airdrop tweet: ${error.message}`
        );
      }
      throw new TwitterAPIError(
        `Unexpected error posting airdrop tweet: ${error}`
      );
    }
  }

  /**
   * Format an airdrop news item into a tweet
   */
  private formatAirdropTweet(newsItem: AirdropNewsItem): string {
    const coins = newsItem.suggestions
      .map((s) => s.coin)
      .filter((coin, index, self) => self.indexOf(coin) === index)
      .slice(0, 3);

    const hashtags = ["#Airdrop", "#Crypto"];
    coins.forEach((coin) => {
      if (coin && coin.length <= 10) {
        hashtags.push(`#${coin}`);
      }
    });

    let tweet = `🚨 ${newsItem.title}\n\n🔗 ${newsItem.url}\n\n${hashtags.join(" ")}`;

    if (tweet.length > this.maxTweetLength) {
      const maxTitleLength =
        this.maxTweetLength - tweet.length + newsItem.title.length - 20;
      const truncatedTitle =
        newsItem.title.substring(0, maxTitleLength) + "...";
      tweet = `🚨 ${truncatedTitle}\n\n🔗 ${newsItem.url}\n\n${hashtags.join(" ")}`;
    }

    return tweet;
  }

  /**
   * Test Twitter API connection
   * @returns True if connection is successful
   */
  public async testConnection(): Promise<boolean> {
    try {
      // Check if we have a cached successful connection test (valid for 5 minutes)
      const cached = await this.getConnectionTestCache();
      if (cached && Date.now() - cached.timestamp < 5 * 60 * 1000) {
        logger.info(
          `Twitter API connection verified (cached): ${cached.username}`
        );
        return true;
      }

      const user = await this.twitterClient.v2.me();
      logger.info(
        `Twitter API connection successful. Authenticated as: ${user.data?.username}`
      );

      // Cache the successful result
      await this.setConnectionTestCache({
        username: user.data?.username || "unknown",
        timestamp: Date.now(),
      });

      return true;
    } catch (error) {
      // If it's a rate limit error (429), check if we have a recent successful cache
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === 429
      ) {
        const cached = await this.getConnectionTestCache();
        if (cached && Date.now() - cached.timestamp < 30 * 60 * 1000) {
          // 30 minutes for rate limit
          logger.warn(
            `Twitter API rate limited, but using recent cached connection: ${cached.username}`
          );
          return true;
        }
        logger.error(
          "Twitter API rate limited and no recent cached connection available"
        );
      }

      logAPIError("Twitter Connection Test", error as Error);
      return false;
    }
  }

  private readonly connectionCacheFile = `${getStateDir()}/twitter-connection-cache.json`;

  private async getConnectionTestCache(): Promise<{
    username: string;
    timestamp: number;
  } | null> {
    try {
      const fs = await import("fs/promises");
      const data = await fs.readFile(this.connectionCacheFile, "utf-8");
      return JSON.parse(data);
    } catch (error) {
      // File doesn't exist or is invalid, return null
      return null;
    }
  }

  private async setConnectionTestCache(value: {
    username: string;
    timestamp: number;
  }): Promise<void> {
    try {
      const fs = await import("fs/promises");
      await fs.writeFile(
        this.connectionCacheFile,
        JSON.stringify(value, null, 2)
      );
    } catch (error) {
      logger.warn("Failed to cache Twitter connection test result:", error);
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

  /**
   * Post a stablecoin depeg alert tweet
   */
  public async postDepegTweet(alert: DepegAlert, imagePath?: string): Promise<string> {
    try {
      const sign = alert.deviationPercent > 0 ? "+" : "";
      const direction = alert.direction === "above" ? "above" : "below";

      let tweet = `$${alert.symbol} DEPEG ALERT\n\n`;
      tweet += `${alert.name} trading at $${alert.currentPrice.toFixed(4)}\n`;
      tweet += `${sign}${alert.deviationPercent.toFixed(2)}% ${direction} peg\n\n`;
      tweet += `This is unusual. Monitor closely.\n\n`;
      tweet += `#${alert.symbol} #Stablecoin #Depeg #Crypto`;

      let mediaIds: string[] | undefined;
      if (imagePath) {
        try {
          logger.info(`Uploading depeg image: ${imagePath}`);
          const fsSync = require("fs");
          if (fsSync.existsSync(imagePath)) {
            const mediaId = await this.twitterClient.v1.uploadMedia(imagePath);
            mediaIds = [mediaId];
            logger.info(`Depeg image uploaded: ${mediaId}`);
          } else {
            logger.warn(`Depeg image not found: ${imagePath}, posting without image`);
          }
        } catch (imageError) {
          logger.warn(`Failed to upload depeg image: ${imageError}, posting without image`);
        }
      }

      logger.info(`Posting depeg tweet for ${alert.symbol}...`);
      const tweetOptions: any = { text: tweet };
      if (mediaIds && mediaIds.length > 0) {
        tweetOptions.media = { media_ids: mediaIds };
      }
      const result = await this.twitterClient.v2.tweet(tweetOptions);

      if (!result.data?.id) {
        throw new TwitterAPIError("No tweet ID returned from Twitter API");
      }

      logger.info(`Depeg tweet posted: ${result.data.id}`);
      return result.data.id;
    } catch (error: any) {
      if (error.code === 429) {
        logger.warn("Twitter rate limit reached for depeg tweet");
        throw error;
      }
      logger.error("Failed to post depeg tweet:", error.message || error);
      throw error;
    }
  }

  /**
   * Post a volume spike alert tweet
   */
  public async postVolumeSpiketweet(alert: VolumeSpikeAlert, imagePath?: string): Promise<string> {
    try {
      const symbol = alert.token.symbol.toUpperCase();
      const sign = alert.priceChange24h >= 0 ? "+" : "";

      let tweet = `$${symbol} Volume Spike!\n\n`;
      tweet += `24h Volume: $${this.formatVolume(alert.currentVolume)} (${alert.spikeMultiplier.toFixed(1)}x average)\n`;
      tweet += `Price: $${this.formatPrice(alert.token.current_price)} (${sign}${alert.priceChange24h.toFixed(1)}%)\n\n`;
      tweet += `Unusual activity detected.\n\n`;
      tweet += `#${symbol} #VolumeSpike #Crypto`;

      let mediaIds: string[] | undefined;
      if (imagePath) {
        try {
          logger.info(`Uploading volume spike image: ${imagePath}`);
          const fsSync = require("fs");
          if (fsSync.existsSync(imagePath)) {
            const mediaId = await this.twitterClient.v1.uploadMedia(imagePath);
            mediaIds = [mediaId];
            logger.info(`Volume spike image uploaded: ${mediaId}`);
          } else {
            logger.warn(`Volume spike image not found: ${imagePath}, posting without image`);
          }
        } catch (imageError) {
          logger.warn(`Failed to upload volume spike image: ${imageError}, posting without image`);
        }
      }

      logger.info(`Posting volume spike tweet for ${symbol}...`);
      const tweetOptions: any = { text: tweet };
      if (mediaIds && mediaIds.length > 0) {
        tweetOptions.media = { media_ids: mediaIds };
      }
      const result = await this.twitterClient.v2.tweet(tweetOptions);

      if (!result.data?.id) {
        throw new TwitterAPIError("No tweet ID returned from Twitter API");
      }

      logger.info(`Volume spike tweet posted: ${result.data.id}`);
      return result.data.id;
    } catch (error: any) {
      if (error.code === 429) {
        logger.warn("Twitter rate limit reached for volume spike tweet");
        throw error;
      }
      logger.error(
        "Failed to post volume spike tweet:",
        error.message || error
      );
      throw error;
    }
  }

  private formatVolume(volume: number): string {
    if (volume >= 1e9) return `${(volume / 1e9).toFixed(1)}B`;
    if (volume >= 1e6) return `${(volume / 1e6).toFixed(1)}M`;
    if (volume >= 1e3) return `${(volume / 1e3).toFixed(1)}K`;
    return volume.toFixed(0);
  }

  private formatPrice(price: number): string {
    if (price >= 1000) return price.toLocaleString("en-US", { maximumFractionDigits: 0 });
    if (price >= 1) return price.toFixed(2);
    if (price >= 0.01) return price.toFixed(4);
    return price.toFixed(6);
  }
}

// Singleton instance
export const twitterBot = new TwitterBot();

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
   * @param imagePath Optional path to image to include with tweet
   * @param enhancedData Optional enhanced token data with network/contract info
   * @returns Tweet ID if successful
   */
  public async postSurgeTweet(
    surge: SurgeDetection,
    analysis: AIAnalysis,
    imagePath?: string,
    enhancedData?: any
  ): Promise<string> {
    try {
      const tweetData = this.generateTweetContent(
        surge,
        analysis,
        enhancedData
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

      const result: TweetV2PostTweetResult = await this.twitterClient.v2.tweet(
        tweetOptions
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
   * @param enhancedData Optional enhanced token data with network/contract info
   * @returns Formatted tweet data
   */
  private generateTweetContent(
    surge: SurgeDetection,
    analysis: AIAnalysis,
    enhancedData?: any
  ): TweetData {
    const { token, surgePercentage, timeframe, significance } = surge;

    // Extract enhanced data if available
    const network =
      enhancedData?.network || this.detectNetworkFromTokenId(token.id);
    const contractAddress =
      enhancedData?.address || this.extractContractFromTokenId(token.id);
    const poolAddress = enhancedData?.pool_address;

    // Create enhanced tweet content
    const priceFormatted = this.formatPrice(token.current_price);
    const percentageFormatted = surgePercentage.toFixed(2);
    const mcapFormatted = this.formatMarketCap(token.market_cap);

    // Direction emoji
    const directionEmoji = surge.direction === "down" ? "📉" : "📈";
    const alertType = surge.direction === "down" ? "CRASH" : "SURGE";

    // Generate concise, high-quality content
    let content = `🚀 $${token.symbol} ${alertType}!\n`;
    content += `${directionEmoji} ${
      surge.direction === "down" ? "" : "+"
    }${percentageFormatted}% in ${timeframe}\n`;
    content += `💰 $${priceFormatted} • 💎 ${mcapFormatted}\n`;

    // Add network information
    if (network) {
      const networkEmoji = this.getNetworkEmoji(network);
      content += `${networkEmoji} ${this.getNetworkDisplayName(network)}`;

      // Add contract address inline if available
      if (contractAddress && contractAddress !== "unknown") {
        content += ` • 📄 ${contractAddress}`;
      }
      content += `\n`;
    }

    // Calculate space for trading link and hashtags first
    let tradingLink = "";
    if (network && contractAddress && contractAddress !== "unknown") {
      const { link, swapTag } = this.getTradingLinkWithTag(
        network,
        contractAddress
      );
      if (link) {
        tradingLink = `\n🔗 ${link} ${swapTag}\n`;
      }
    }

    // Add automation warning/disclaimer
    const disclaimer = "\n\n⚠️ Automated alert based on data. DYOR!";

    // Add minimal hashtags
    const hashtags = [
      "#" + token.symbol,
      network ? "#" + this.getNetworkDisplayName(network) : "",
      surge.direction === "down" ? "#Crash" : "#Pump",
    ].filter(Boolean);
    const hashtagString = "\n" + hashtags.join(" ");

    // Calculate available space for analysis
    const fixedContent = content; // Everything before analysis
    const footerContent = tradingLink + disclaimer + hashtagString;
    const availableForAnalysis =
      this.maxTweetLength - fixedContent.length - footerContent.length - 10; // 10 chars buffer

    // Add smart analysis that fits available space
    let shortSummary = analysis.summary;
    if (availableForAnalysis < 20) {
      // If very little space, skip analysis entirely
      shortSummary = "";
    } else if (shortSummary.length > availableForAnalysis) {
      // Find the last complete word that fits
      const truncated = shortSummary.substring(0, availableForAnalysis - 3);
      const lastSpace = truncated.lastIndexOf(" ");
      shortSummary =
        lastSpace > 10
          ? truncated.substring(0, lastSpace) + "..."
          : truncated + "...";
    }

    if (shortSummary) {
      content += `\n${shortSummary}`;
    }

    // Add trading link (priority)
    content += tradingLink;

    // Add automation disclaimer (always include)
    content += disclaimer;

    // Add hashtags if they fit
    if (content.length + hashtagString.length <= this.maxTweetLength) {
      content += hashtagString;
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

  /**
   * Detect network from token ID patterns
   */
  private detectNetworkFromTokenId(tokenId: string): string | null {
    if (tokenId.includes("solana_") || tokenId.includes("sol_"))
      return "solana";
    if (tokenId.includes("eth_") || tokenId.includes("ethereum_")) return "eth";
    if (tokenId.includes("base_")) return "base";
    if (tokenId.includes("arbitrum_")) return "arbitrum";
    if (tokenId.includes("polygon_")) return "polygon_pos";
    if (tokenId.includes("bsc_")) return "bsc";
    if (tokenId.includes("avax_")) return "avax";
    if (tokenId.includes("optimism_")) return "optimism";
    return null;
  }

  /**
   * Extract contract address from token ID
   */
  private extractContractFromTokenId(tokenId: string): string | null {
    if (tokenId.includes("_")) {
      const parts = tokenId.split("_");
      if (parts.length >= 2 && parts[1]) {
        return parts[1];
      }
    }
    return null;
  }

  /**
   * Format market cap in readable format
   */
  private formatMarketCap(marketCap: number): string {
    if (marketCap >= 1_000_000_000) {
      return `$${(marketCap / 1_000_000_000).toFixed(1)}B`;
    } else if (marketCap >= 1_000_000) {
      return `$${(marketCap / 1_000_000).toFixed(1)}M`;
    } else if (marketCap >= 1_000) {
      return `$${(marketCap / 1_000).toFixed(1)}K`;
    } else {
      return `$${marketCap.toFixed(0)}`;
    }
  }

  /**
   * Get network emoji
   */
  private getNetworkEmoji(network: string): string {
    const emojis: { [key: string]: string } = {
      eth: "🟦",
      ethereum: "🟦",
      solana: "🟣",
      sol: "🟣",
      base: "🔵",
      arbitrum: "🔷",
      polygon_pos: "🟪",
      polygon: "🟪",
      bsc: "🟨",
      avax: "❄️",
      optimism: "🔴",
    };
    return emojis[network.toLowerCase()] || "⚪";
  }

  /**
   * Get network display name
   */
  private getNetworkDisplayName(network: string): string {
    const names: { [key: string]: string } = {
      eth: "Ethereum",
      ethereum: "Ethereum",
      solana: "Solana",
      sol: "Solana",
      base: "Base",
      arbitrum: "Arbitrum",
      polygon_pos: "Polygon",
      polygon: "Polygon",
      bsc: "BSC",
      avax: "Avalanche",
      optimism: "Optimism",
    };
    return names[network.toLowerCase()] || network.toUpperCase();
  }

  /**
   * Shorten address for display
   */
  private shortenAddress(address: string): string {
    if (address.length <= 12) return address;
    return `${address.slice(0, 7)}...${address.slice(-5)}`;
  }

  /**
   * Get trading link for network and token
   */
  private getTradingLink(
    network: string,
    contractAddress: string
  ): string | null {
    const links: { [key: string]: string } = {
      eth: `https://app.uniswap.org/`,
      ethereum: `https://app.uniswap.org/`,
      solana: `https://jup.ag/`,
      sol: `https://jup.ag/`,
      base: `https://app.uniswap.org/`,
      arbitrum: `https://app.uniswap.org/`,
      polygon_pos: `https://app.uniswap.org/`,
      polygon: `https://app.uniswap.org/`,
      bsc: `https://pancakeswap.finance/`,
      avax: `https://app.pangolin.exchange/`,
      optimism: `https://app.uniswap.org/`,
    };
    return links[network.toLowerCase()] || null;
  }

  /**
   * Get trading link with appropriate swap tag
   */
  private getTradingLinkWithTag(
    network: string,
    contractAddress: string
  ): { link: string | null; swapTag: string } {
    const networkLower = network.toLowerCase();

    const linkData: { [key: string]: { url: string; tag: string } } = {
      eth: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
      ethereum: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
      solana: { url: "https://jup.ag/", tag: "@JupiterExchange" },
      sol: { url: "https://jup.ag/", tag: "@JupiterExchange" },
      base: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
      arbitrum: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
      polygon_pos: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
      polygon: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
      bsc: { url: "https://pancakeswap.finance/", tag: "@PancakeSwap" },
      avax: { url: "https://app.pangolin.exchange/", tag: "@pangolindex" },
      optimism: { url: "https://app.uniswap.org/", tag: "@Uniswap" },
    };

    const data = linkData[networkLower];
    return {
      link: data?.url || null,
      swapTag: data?.tag || "",
    };
  }
}

// Singleton instance
export const twitterBot = new TwitterBot();

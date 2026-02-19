import TelegramBot from "node-telegram-bot-api";
import {
  SurgeDetection,
  AIAnalysis,
  TelegramAPIError,
  AirdropNewsItem,
} from "../../types";
import { config } from "../../config";
import { logger, logAPIError } from "../../utils/logger";
import {
  getEnhancedTokenInfo,
  getNetworkEmoji,
  getNetworkDisplayName,
  getTradingPlatformInfo,
  formatPrice,
  formatMarketCap,
  shortenAddress,
  isLikelyMemecoin,
  getSurgeTypeDetailed,
} from "../../utils/tokenUtils";
import * as fs from "fs";
import { WeeklyHotProjectsResult } from "../reporting/weeklyHotProjectsService";
import { fundingRateService } from "../market-data/fundingRateService";

export class TelegramBotService {
  private readonly bot: TelegramBot;
  private readonly channelId: string;

  constructor() {
    // Initialize bot without polling (webhook mode for production)
    this.bot = new TelegramBot(config.telegram.botToken, { polling: false });
    this.channelId = config.telegram.channelId;
  }

  /**
   * Post a surge alert to the Telegram channel
   * @param surge The detected surge
   * @param analysis AI analysis of the surge
   * @param imagePath Optional path to stat card image
   * @returns Message ID if successful
   */
  public async postSurgeAlert(
    surge: SurgeDetection,
    analysis: AIAnalysis,
    imagePath?: string
  ): Promise<number> {
    try {
      // Generate message content
      const message = await this.generateMessageContent(surge, analysis);

      logger.info(
        `📱 Posting Telegram alert for ${surge.token.symbol} to channel ${this.channelId}`
      );

      let messageId: number;

      // Post with image if provided
      if (imagePath && fs.existsSync(imagePath)) {
        try {
          logger.info(`📷 Uploading image to Telegram: ${imagePath}`);
          const result = await this.bot.sendPhoto(this.channelId, imagePath, {
            caption: message,
            parse_mode: "HTML",
          });
          messageId = result.message_id;
          logger.info(`✅ Telegram photo posted with message ID: ${messageId}`);
        } catch (imageError) {
          logger.warn(
            `Failed to upload image to Telegram: ${imageError}, posting text only`
          );
          // Fallback to text-only message
          const result = await this.bot.sendMessage(this.channelId, message, {
            parse_mode: "HTML",
            disable_web_page_preview: false,
          });
          messageId = result.message_id;
        }
      } else {
        // Post text-only message
        const result = await this.bot.sendMessage(this.channelId, message, {
          parse_mode: "HTML",
          disable_web_page_preview: false,
        });
        messageId = result.message_id;
        logger.info(`✅ Telegram message posted with ID: ${messageId}`);
      }

      logger.info(
        `✅ Telegram alert posted successfully for ${surge.token.symbol}`
      );
      return messageId;
    } catch (error) {
      if (error instanceof Error) {
        logAPIError("Telegram", error);
        throw new TelegramAPIError(
          `Failed to post Telegram alert: ${error.message}`
        );
      }
      throw new TelegramAPIError(
        `Unexpected error posting Telegram alert: ${error}`
      );
    }
  }

  /**
   * Post weekly hot projects to the Telegram channel
   * @param result The weekly hot projects result with chart and text
   * @returns Message ID if successful
   */
  public async postWeeklyHotProjects(
    result: WeeklyHotProjectsResult
  ): Promise<number> {
    try {
      // Generate message content
      const message = this.generateWeeklyHotProjectsMessage(result);

      logger.info(
        `📱 Posting weekly hot projects to Telegram channel ${this.channelId}`
      );

      let messageId: number;

      // Post with image
      if (result.imagePath && fs.existsSync(result.imagePath)) {
        try {
          logger.info(
            `📷 Uploading weekly chart to Telegram: ${result.imagePath}`
          );
          const telegramResult = await this.bot.sendPhoto(
            this.channelId,
            result.imagePath,
            {
              caption: message,
              parse_mode: "HTML",
            }
          );
          messageId = telegramResult.message_id;
          logger.info(
            `✅ Telegram weekly chart posted with message ID: ${messageId}`
          );
        } catch (imageError) {
          logger.warn(
            `Failed to upload weekly chart to Telegram: ${imageError}, posting text only`
          );
          // Fallback to text-only message
          const telegramResult = await this.bot.sendMessage(
            this.channelId,
            message,
            {
              parse_mode: "HTML",
              disable_web_page_preview: false,
            }
          );
          messageId = telegramResult.message_id;
        }
      } else {
        // Post text-only message
        const telegramResult = await this.bot.sendMessage(
          this.channelId,
          message,
          {
            parse_mode: "HTML",
            disable_web_page_preview: false,
          }
        );
        messageId = telegramResult.message_id;
        logger.info(`✅ Telegram weekly message posted with ID: ${messageId}`);
      }

      logger.info(`✅ Weekly hot projects posted successfully to Telegram`);
      return messageId;
    } catch (error) {
      if (error instanceof Error) {
        logAPIError("Telegram Weekly Post", error);
        throw new TelegramAPIError(
          `Failed to post weekly hot projects to Telegram: ${error.message}`
        );
      }
      throw new TelegramAPIError(
        `Unexpected error posting weekly hot projects to Telegram: ${error}`
      );
    }
  }

  /**
   * Post weekly volatile tokens to Telegram
   */
  public async postVolatileTokens(
    result: any // WeeklyVolatileTokensResult from weeklyVolatileTokensService
  ): Promise<number> {
    try {
      // Generate message content
      const message = this.generateVolatileTokensMessage(result);

      logger.info(
        `📱 Posting volatile tokens to Telegram channel ${this.channelId}`
      );

      let messageId: number;

      // Post with image
      if (result.imagePath && fs.existsSync(result.imagePath)) {
        try {
          logger.info(
            `📷 Uploading volatile tokens chart to Telegram: ${result.imagePath}`
          );
          const telegramResult = await this.bot.sendPhoto(
            this.channelId,
            result.imagePath,
            {
              caption: message,
              parse_mode: "HTML",
            }
          );
          messageId = telegramResult.message_id;
          logger.info(
            `✅ Telegram volatile tokens chart posted with message ID: ${messageId}`
          );
        } catch (uploadError) {
          logger.warn(
            `⚠️ Failed to upload chart, posting text only:`,
            uploadError
          );
          const telegramResult = await this.bot.sendMessage(
            this.channelId,
            message,
            {
              parse_mode: "HTML",
              disable_web_page_preview: false,
            }
          );
          messageId = telegramResult.message_id;
        }
      } else {
        // Post text-only message
        const telegramResult = await this.bot.sendMessage(
          this.channelId,
          message,
          {
            parse_mode: "HTML",
            disable_web_page_preview: false,
          }
        );
        messageId = telegramResult.message_id;
        logger.info(
          `✅ Telegram volatile tokens message posted with ID: ${messageId}`
        );
      }

      logger.info(`✅ Volatile tokens posted successfully to Telegram`);
      return messageId;
    } catch (error) {
      if (error instanceof Error) {
        logAPIError("Telegram Volatile Tokens Post", error);
        throw new TelegramAPIError(
          `Failed to post volatile tokens to Telegram: ${error.message}`
        );
      }
      throw new TelegramAPIError(
        `Unexpected error posting volatile tokens to Telegram: ${error}`
      );
    }
  }

  /**
   * Generate formatted message content for Telegram
   * Uses HTML formatting for Telegram
   * @param surge The detected surge
   * @param analysis AI analysis of the surge
   * @returns Formatted message string
   */
  private async generateMessageContent(
    surge: SurgeDetection,
    analysis: AIAnalysis
  ): Promise<string> {
    const { token, surgePercentage, timeframe, significance } = surge;

    // Get enhanced token information
    const enhancedInfo = getEnhancedTokenInfo(token);
    const isMemecoin = isLikelyMemecoin(token.symbol, token.name);

    // Format data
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
        const sign = annualFunding.annualRate >= 0 ? "+" : "";
        const rateFormatted = Math.abs(annualFunding.annualRate).toFixed(1);
        const emoji = annualFunding.annualRate >= 0 ? "📈" : "📉";
        const interpretation =
          annualFunding.annualRate >= 0 ? "Longs paying" : "Shorts paying";
        fundingRateInfo = `\n${emoji} Annual Funding: <b>${sign}${rateFormatted}%</b> (${interpretation})`;
        logger.info(
          `✅ Added funding rate to Telegram message: ${annualFunding.annualRate.toFixed(1)}% annual for ${token.symbol}`
        );
      }
    } catch (error) {
      logger.warn(
        `⚠️ Failed to fetch funding rate for ${token.symbol}, continuing without it:`,
        error
      );
    }

    // Direction indicators
    const directionEmoji = surge.direction === "down" ? "📉" : "📈";
    const alertType = getSurgeTypeDetailed(
      percentageFormatted,
      surge.direction
    );
    const rarityIndicator =
      significance === "high"
        ? "🔥 RARE "
        : significance === "medium"
          ? "⚡ "
          : "";
    const memeIndicator = isMemecoin ? "🐸 " : "";

    // Build message with HTML formatting
    let message = `<b>${rarityIndicator}${memeIndicator}$${token.symbol} ${alertType}!</b>\n\n`;
    message += `${directionEmoji} <b>${surge.direction === "down" ? "" : "+"}${percentageFormatted}%</b> in ${timeframe}\n`;
    message += `💰 Price: $${priceFormatted}\n`;
    message += `💎 Market Cap: ${mcapFormatted}\n`;

    // Add funding rate information if available
    if (fundingRateInfo) {
      message += fundingRateInfo;
    }

    // Add network information
    if (enhancedInfo?.network) {
      const networkEmoji = getNetworkEmoji(enhancedInfo.network);
      const networkName = getNetworkDisplayName(enhancedInfo.network);
      message += `${networkEmoji} ${networkName}\n`;

      // Add contract/address if available
      if (enhancedInfo.address && enhancedInfo.address !== "unknown") {
        const shortAddress = shortenAddress(enhancedInfo.address, false);
        message += `📋 <code>${shortAddress}</code>\n`;
      }
    }

    // Add trading link
    if (
      enhancedInfo?.network &&
      enhancedInfo?.address &&
      enhancedInfo.address !== "unknown"
    ) {
      const platformInfo = getTradingPlatformInfo(enhancedInfo.network);
      if (platformInfo) {
        message += `\n🔗 <a href="${platformInfo.url}">${platformInfo.tag}</a>\n`;
      }
    }

    // Add referral link if enabled
    if (config.referral.enabled) {
      message += `\nStart trading on ${config.referral.username} with <a href="${config.referral.link}">${config.referral.platform}</a>\n`;
    }

    // Add analysis snippet
    if (analysis.summary && analysis.summary.length > 0) {
      const keyInsight = analysis.keyTakeaways?.[0] || analysis.summary;
      if (keyInsight.length <= 200) {
        message += `\n💡 <i>${keyInsight}</i>\n`;
      }
    }

    // Add disclaimer
    message += `\n⚠️ NFA • DYOR`;

    return message;
  }

  /**
   * Generate formatted message for weekly hot projects
   * @param result The weekly hot projects result
   * @returns Formatted message string
   */
  private generateWeeklyHotProjectsMessage(
    result: WeeklyHotProjectsResult
  ): string {
    let message = `<b>🔥 This Week's Hottest Web3 Projects</b>\n\n`;
    message += `<i>By 7-Day Gains • Market Cap &gt; $1B</i>\n\n`;

    // List projects
    result.projects.forEach((project, index) => {
      const rank = index + 1;
      const rankEmoji =
        rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : `${rank}.`;

      // Format market cap
      const mcapFormatted = `$${(project.marketCap / 1_000_000_000).toFixed(1)}B`;

      // Format price
      const priceFormatted =
        project.price < 1
          ? `$${project.price.toFixed(6)}`
          : project.price < 100
            ? `$${project.price.toFixed(4)}`
            : `$${project.price.toFixed(2)}`;

      // Add Twitter handle if available, otherwise use name
      const projectName = project.twitterHandle
        ? `@${project.twitterHandle}`
        : project.name;

      message += `${rankEmoji} <b>${projectName}</b> ($${project.symbol})\n`;
      message += `   💰 ${priceFormatted} • 💎 ${mcapFormatted}\n`;
      message += `   📈 <b>+${project.change7d.toFixed(1)}%</b> (7d)\n\n`;
    });

    // Add footer
    message += `\n⚠️ NFA • DYOR\n`;
    message += `\n#Web3 #Crypto #Gains #DeFi`;

    return message;
  }

  /**
   * Generate formatted message for volatile tokens
   */
  private generateVolatileTokensMessage(result: any): string {
    let message = `<b>🔥 Most Volatile Tokens This Week</b>\n\n`;
    message += `<i>Highest Surge Activity • ${result.period.start.toLocaleDateString()} - ${result.period.end.toLocaleDateString()}</i>\n\n`;

    // List tokens
    result.tokens.slice(0, 10).forEach((token: any, index: number) => {
      const rank = index + 1;
      const rankEmoji =
        rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : `${rank}.`;

      // Format market cap
      const mcapFormatted = `$${(token.lastMarketCap / 1_000_000_000).toFixed(1)}B`;

      // Format price
      const priceFormatted =
        token.lastPrice < 1
          ? `$${token.lastPrice.toFixed(6)}`
          : token.lastPrice < 100
            ? `$${token.lastPrice.toFixed(4)}`
            : `$${token.lastPrice.toFixed(2)}`;

      // Surge direction indicators
      const upArrow =
        token.surgeCount.up > 0 ? `📈 ${token.surgeCount.up}↑` : "";
      const downArrow =
        token.surgeCount.down > 0 ? `📉 ${token.surgeCount.down}↓` : "";
      const surgeIndicators = [upArrow, downArrow].filter(Boolean).join(" ");

      message += `${rankEmoji} <b>${token.name}</b> ($${token.symbol})\n`;
      message += `   💰 ${priceFormatted} • 💎 ${mcapFormatted}\n`;
      message += `   🔥 <b>${token.totalSurges} surges</b> ${surgeIndicators}\n`;
      message += `   📊 Avg: ${token.avgSurgePercentage.toFixed(1)}% • Max: ${token.maxSurgePercentage.toFixed(1)}%\n`;
      message += `   ⚡ Volatility Score: ${token.volatilityScore.toFixed(0)}\n\n`;
    });

    // Add footer
    message += `\n⚠️ High volatility = High risk. DYOR!\n`;
    message += `\n#Crypto #Volatility #Trading #DeFi`;

    return message;
  }

  /**
   * Post an airdrop news alert to the Telegram channel
   * @param newsItem The airdrop news item
   * @returns Message ID if successful
   */
  public async postAirdropAlert(newsItem: AirdropNewsItem): Promise<number> {
    try {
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

      let message = `<b>🚨 Airdrop Alert</b>\n\n`;
      message += `${newsItem.title}\n\n`;
      message += `🔗 <a href="${newsItem.url}">Read More</a>\n\n`;
      message += hashtags.join(" ");

      logger.info(
        `📱 Posting airdrop alert to Telegram: ${newsItem.title.substring(0, 50)}...`
      );

      const result = await this.bot.sendMessage(this.channelId, message, {
        parse_mode: "HTML",
        disable_web_page_preview: false,
      });

      logger.info(
        `✅ Airdrop alert posted to Telegram (Message ID: ${result.message_id})`
      );
      return result.message_id;
    } catch (error) {
      if (error instanceof Error) {
        logAPIError("Telegram Airdrop", error);
        throw new TelegramAPIError(
          `Failed to post airdrop alert to Telegram: ${error.message}`
        );
      }
      throw new TelegramAPIError(
        `Unexpected error posting airdrop alert to Telegram: ${error}`
      );
    }
  }

  /**
   * Test Telegram bot connection
   * @returns True if connection is successful
   */
  public async testConnection(): Promise<boolean> {
    try {
      const me = await this.bot.getMe();
      logger.info(
        `Telegram bot connection successful. Bot username: @${me.username}`
      );

      // Try to get channel info
      try {
        const chat = await this.bot.getChat(this.channelId);
        logger.info(
          `Telegram channel verified: ${chat.title || this.channelId}`
        );
      } catch (channelError) {
        logger.warn(
          `Could not verify channel ${this.channelId}. Make sure the bot is added as an admin.`
        );
      }

      return true;
    } catch (error) {
      logAPIError("Telegram Connection Test", error as Error);
      return false;
    }
  }

  /**
   * Send a test message to the channel
   * @param message Test message to send
   * @returns True if successful
   */
  public async sendTestMessage(message: string): Promise<boolean> {
    try {
      await this.bot.sendMessage(this.channelId, message, {
        parse_mode: "HTML",
      });
      logger.info("Test message sent successfully to Telegram channel");
      return true;
    } catch (error) {
      logAPIError("Telegram Test Message", error as Error);
      return false;
    }
  }
}

// Singleton instance
export const telegramBot = new TelegramBotService();

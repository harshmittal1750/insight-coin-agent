import TelegramBot from "node-telegram-bot-api";
import {
  SurgeDetection,
  AIAnalysis,
  TelegramAPIError,
  AirdropNewsItem,
  DepegAlert,
  VolumeSpikeAlert,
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
  isLikelyStablecoin,
  getSurgeTypeDetailed,
  getTokenAgeDays,
  generateDynamicHashtags,
} from "../../utils/tokenUtils";
import * as fs from "fs";
import { WeeklyHotProjectsResult } from "../reporting/weeklyHotProjectsService";
import { fundingRateService } from "../market-data/fundingRateService";

/**
 * Escape special HTML characters for Telegram HTML parse mode
 */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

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
      const CAPTION_LIMIT = 1024;

      // Post with image if provided
      if (imagePath && fs.existsSync(imagePath)) {
        try {
          logger.info(`📷 Uploading image to Telegram: ${imagePath}`);
          if (message.length <= CAPTION_LIMIT) {
            // Message fits in caption — send photo with full text
            const result = await this.bot.sendPhoto(this.channelId, imagePath, {
              caption: message,
              parse_mode: "HTML",
            });
            messageId = result.message_id;
          } else {
            // Caption too long — send photo with short label, then reply with full message
            const shortCaption = `<b>$${surge.token.symbol}</b> ${surge.direction === "up" ? "📈" : "📉"} ${surge.direction === "down" ? "" : "+"}${surge.surgePercentage.toFixed(2)}%`;
            const photoResult = await this.bot.sendPhoto(this.channelId, imagePath, {
              caption: shortCaption,
              parse_mode: "HTML",
            });
            const textResult = await this.bot.sendMessage(this.channelId, message, {
              parse_mode: "HTML",
              disable_web_page_preview: false,
              reply_to_message_id: photoResult.message_id,
            });
            messageId = textResult.message_id;
          }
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
    const isStablecoin = isLikelyStablecoin(token.symbol, token.name);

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
      surge.direction,
      isStablecoin
    );
    const rarityIndicator =
      significance === "high"
        ? "🔥 RARE "
        : significance === "medium"
          ? "⚡ "
          : "";
    const memeIndicator = isMemecoin ? "🐸 " : "";
    const stablecoinIndicator = isStablecoin && surge.direction === "down" ? "🚨 " : "";

    // Build message with HTML formatting
    let message = `<b>${rarityIndicator}${stablecoinIndicator}${memeIndicator}$${token.symbol} ${alertType}!</b>\n\n`;
    message += `${directionEmoji} <b>${surge.direction === "down" ? "" : "+"}${percentageFormatted}%</b> in ${timeframe}\n`;
    message += `💰 Price: $${priceFormatted}\n`;
    message += `💎 Market Cap: ${mcapFormatted}\n`;

    // Add stablecoin context for drops
    if (isStablecoin && surge.direction === "down") {
      const absPercent = Math.abs(surgePercentage);
      if (absPercent >= 10) {
        message += `⚠️ <b>Stablecoin lost peg — possible rug or collapse</b>\n`;
      } else if (absPercent >= 2) {
        message += `⚠️ <b>Stablecoin depegging — monitor closely</b>\n`;
      } else {
        message += `⚠️ <b>Stablecoin drifting from peg</b>\n`;
      }
    }

    // Add token age warning for new tokens
    const tokenAgeDays = getTokenAgeDays(token.pool_created_at);
    if (tokenAgeDays !== null && tokenAgeDays < 7) {
      const ageLabel = tokenAgeDays < 1
        ? `${Math.round(tokenAgeDays * 24)}h`
        : `${Math.round(tokenAgeDays)}d`;
      message += `🆕 <b>New token (${ageLabel} old) — higher risk</b>\n`;
    }

    // Add funding rate information if available
    if (fundingRateInfo) {
      message += fundingRateInfo;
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

      // Verdict: tie SM behavior to the price action
      const isUp = surge.direction === "up";
      const isAccumulating = sm.signal === "accumulating";
      let verdict: string;
      if (isUp && isAccumulating) {
        verdict = "SM buying into the pump — conviction move";
      } else if (isUp && !isAccumulating) {
        verdict = "SM selling into the pump — potential exit liquidity";
      } else if (!isUp && isAccumulating) {
        verdict = "SM buying the dip — watching for reversal";
      } else {
        verdict = "SM also dumping — risk of further downside";
      }

      const totalFlow = fl?.totalSmartMoneyNetFlowUsd ?? 0;
      message += `\n🧠 <b>Smart Money: ${isAccumulating ? "Accumulating" : "Distributing"} ${fmt(totalFlow)}</b>\n`;

      // Per-category breakdown with dollar amounts — only show categories with meaningful flow
      if (fl) {
        const rows: string[] = [];
        if (Math.abs(fl.whaleNetFlowUsd) >= 1_000)
          rows.push(`   Whales: <b>${fmt(fl.whaleNetFlowUsd)}</b>`);
        if (Math.abs(fl.smartTraderNetFlowUsd) >= 1_000)
          rows.push(`   Smart Traders: <b>${fmt(fl.smartTraderNetFlowUsd)}</b>`);
        if (Math.abs(fl.fundNetFlowUsd) >= 1_000)
          rows.push(`   Funds: <b>${fmt(fl.fundNetFlowUsd)}</b>`);
        if (rows.length > 0) {
          message += rows.join("\n") + "\n";
        }
      }
      message += `<i>${verdict}</i>\n`;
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

    // Add analysis snippet (HTML-escaped to prevent parse failures)
    if (analysis.summary && analysis.summary.length > 0) {
      const keyInsight = analysis.keyTakeaways?.[0] || analysis.summary;
      if (keyInsight.length <= 200) {
        message += `\n💡 <i>${escapeHtml(keyInsight)}</i>\n`;
      }
    }

    // Add disclaimer
    message += `\n⚠️ NFA • DYOR`;

    // Add dynamic hashtags
    const hashtags = generateDynamicHashtags(
      token,
      surge.direction,
      surgePercentage,
      significance,
      isStablecoin,
      isMemecoin,
      enhancedInfo?.network || token.network
    );
    message += `\n\n${hashtags.join(" ")}`;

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

  /**
   * Post a stablecoin depeg alert to Telegram
   */
  public async postDepegAlert(alert: DepegAlert, imagePath?: string): Promise<number> {
    try {
      const sign = alert.deviationPercent > 0 ? "+" : "";
      const direction = alert.direction === "above" ? "above" : "below";

      let message = `<b>DEPEG ALERT - $${alert.symbol}</b>\n\n`;
      message += `${alert.name} trading at <b>$${alert.currentPrice.toFixed(4)}</b>\n`;
      message += `${sign}${alert.deviationPercent.toFixed(2)}% ${direction} peg\n\n`;
      message += `This is unusual. Monitor closely.\n\n`;
      message += `#${alert.symbol} #Stablecoin #Depeg`;

      let messageId: number;

      if (imagePath && fs.existsSync(imagePath)) {
        try {
          const result = await this.bot.sendPhoto(this.channelId, imagePath, {
            caption: message,
            parse_mode: "HTML",
          });
          messageId = result.message_id;
        } catch (imageError) {
          logger.warn(`Failed to upload depeg image to Telegram: ${imageError}, posting text only`);
          const result = await this.bot.sendMessage(this.channelId, message, {
            parse_mode: "HTML",
          });
          messageId = result.message_id;
        }
      } else {
        const result = await this.bot.sendMessage(this.channelId, message, {
          parse_mode: "HTML",
        });
        messageId = result.message_id;
      }

      logger.info(`Depeg alert sent to Telegram: ${alert.symbol}`);
      return messageId;
    } catch (error) {
      logAPIError("Telegram Depeg Alert", error as Error);
      throw error;
    }
  }

  /**
   * Post a volume spike alert to Telegram
   */
  public async postVolumeSpikeAlert(alert: VolumeSpikeAlert, imagePath?: string): Promise<number> {
    try {
      const symbol = alert.token.symbol.toUpperCase();
      const sign = alert.priceChange24h >= 0 ? "+" : "";

      let message = `<b>VOLUME SPIKE - $${symbol}</b>\n\n`;
      message += `24h Volume: <b>$${this.formatVolume(alert.currentVolume)}</b> (${alert.spikeMultiplier.toFixed(1)}x average)\n`;
      message += `Price: <b>$${formatPrice(alert.token.current_price)}</b> (${sign}${alert.priceChange24h.toFixed(1)}%)\n\n`;
      message += `Unusual activity detected.\n\n`;
      message += `#${symbol} #VolumeSpike #Crypto`;

      let messageId: number;

      if (imagePath && fs.existsSync(imagePath)) {
        try {
          const result = await this.bot.sendPhoto(this.channelId, imagePath, {
            caption: message,
            parse_mode: "HTML",
          });
          messageId = result.message_id;
        } catch (imageError) {
          logger.warn(`Failed to upload volume spike image to Telegram: ${imageError}, posting text only`);
          const result = await this.bot.sendMessage(this.channelId, message, {
            parse_mode: "HTML",
          });
          messageId = result.message_id;
        }
      } else {
        const result = await this.bot.sendMessage(this.channelId, message, {
          parse_mode: "HTML",
        });
        messageId = result.message_id;
      }

      logger.info(`Volume spike alert sent to Telegram: ${symbol}`);
      return messageId;
    } catch (error) {
      logAPIError("Telegram Volume Spike Alert", error as Error);
      throw error;
    }
  }

  private formatVolume(volume: number): string {
    if (volume >= 1e9) return `${(volume / 1e9).toFixed(1)}B`;
    if (volume >= 1e6) return `${(volume / 1e6).toFixed(1)}M`;
    if (volume >= 1e3) return `${(volume / 1e3).toFixed(1)}K`;
    return volume.toFixed(0);
  }
}

// Singleton instance
export const telegramBot = new TelegramBotService();

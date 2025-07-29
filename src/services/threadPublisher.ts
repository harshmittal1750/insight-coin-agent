import { TwitterApi } from "twitter-api-v2";
import { EnhancedAnalysis } from "./enhancedAnalyzer";
import { SurgeDetection } from "../types";
import { config } from "../config";
import { logger } from "../utils/logger";

export interface ThreadOptions {
  includeCharts: boolean;
  addPolls: boolean;
  tagInfluencers: boolean;
  includeDisclaimer: boolean;
}

export class ThreadPublisher {
  private readonly twitterClient: TwitterApi;

  constructor() {
    this.twitterClient = new TwitterApi({
      appKey: config.twitter.consumerKey,
      appSecret: config.twitter.consumerSecret,
      accessToken: config.twitter.accessToken,
      accessSecret: config.twitter.accessSecret,
    });
  }

  /**
   * Post a complete thread with enhanced analysis
   */
  public async postEnhancedThread(
    surge: SurgeDetection,
    analysis: EnhancedAnalysis,
    options: ThreadOptions = {
      includeCharts: false,
      addPolls: false,
      tagInfluencers: false,
      includeDisclaimer: true,
    }
  ): Promise<string[]> {
    try {
      const tweetIds: string[] = [];
      let replyToId: string | undefined;

      // Enhance thread content based on options
      const enhancedThread = this.enhanceThreadContent(
        analysis.threadContent,
        surge,
        analysis,
        options
      );

      for (let i = 0; i < enhancedThread.length; i++) {
        const tweetContent = enhancedThread[i];

        try {
          const tweetPayload: any = { text: tweetContent };
          if (replyToId) {
            tweetPayload.reply = { in_reply_to_tweet_id: replyToId };
          }

          const result = await this.twitterClient.v2.tweet(tweetPayload);

          if (result.data?.id) {
            tweetIds.push(result.data.id);
            replyToId = result.data.id;

            logger.info(
              `Posted thread tweet ${i + 1}/${enhancedThread.length}: ${
                result.data.id
              }`
            );

            // Delay between tweets to avoid rate limits
            if (i < enhancedThread.length - 1) {
              await this.delay(2000); // 2 second delay
            }
          }
        } catch (error) {
          logger.error(`Failed to post tweet ${i + 1} in thread:`, error);
          break; // Stop the thread if any tweet fails
        }
      }

      // Post follow-up engagement tweet
      if (tweetIds.length > 0 && options.addPolls) {
        await this.postEngagementPoll(surge, replyToId);
      }

      return tweetIds;
    } catch (error) {
      logger.error("Failed to post enhanced thread:", error);
      throw error;
    }
  }

  /**
   * Enhance thread content with additional features
   */
  private enhanceThreadContent(
    baseThread: string[],
    surge: SurgeDetection,
    analysis: EnhancedAnalysis,
    options: ThreadOptions
  ): string[] {
    const enhanced = [...baseThread];

    // Add thread numbering
    for (let i = 0; i < enhanced.length; i++) {
      enhanced[i] = `🧵 ${i + 1}/${enhanced.length} ${enhanced[i]}`;
    }

    // Add technical details to relevant tweets
    if (enhanced.length >= 2) {
      enhanced[1] += `\n\n📊 RSI: ${analysis.technicalAnalysis.rsi.toFixed(1)}`;
      enhanced[1] += `\n🎯 Support: $${analysis.technicalAnalysis.supportLevel.toFixed(
        3
      )}`;
      enhanced[1] += `\n🚧 Resistance: $${analysis.technicalAnalysis.resistanceLevel.toFixed(
        3
      )}`;
    }

    // Add on-chain metrics
    if (enhanced.length >= 3) {
      enhanced[2] += `\n\n🐋 Whale Activity: ${analysis.onChainMetrics.whaleActivity}`;
      enhanced[2] += `\n🏦 Exchange Flows: ${analysis.onChainMetrics.exchangeFlows}`;
      enhanced[2] += `\n💭 Social Sentiment: ${analysis.onChainMetrics.socialSentiment}/100`;
    }

    // Add price targets
    if (enhanced.length >= 4) {
      const { conservative, optimistic, confidence } =
        analysis.technicalAnalysis.priceTarget;
      enhanced[3] += `\n\n🎯 Conservative Target: $${conservative.toFixed(3)}`;
      enhanced[3] += `\n🚀 Optimistic Target: $${optimistic.toFixed(3)}`;
      enhanced[3] += `\n📈 Confidence: ${(confidence * 100).toFixed(0)}%`;
    }

    // Add risk management
    if (enhanced.length >= 5) {
      const stopLoss = surge.token.current_price * 0.92;
      enhanced[4] += `\n\n🛡️ Stop Loss: $${stopLoss.toFixed(3)}`;
      enhanced[4] += `\n📏 Position Size: 1-3% of portfolio`;
      enhanced[4] += `\n⚠️ Risk Level: ${analysis.riskLevel.toUpperCase()}`;
    }

    // Add call-to-action and disclaimer
    if (enhanced.length >= 6) {
      enhanced[5] += "\n\n🔔 Turn on notifications for real-time updates!";
      enhanced[5] += "\n💬 What's your take on this move?";

      if (options.includeDisclaimer) {
        enhanced[5] += "\n\n⚠️ NFA | DYOR | Past performance ≠ future results";
      }
    }

    // Add chart request note
    if (options.includeCharts && enhanced.length > 0) {
      enhanced[0] += "\n\n📊 Chart analysis in replies 👇";
    }

    return enhanced;
  }

  /**
   * Post an engagement poll as follow-up
   */
  private async postEngagementPoll(
    surge: SurgeDetection,
    replyToId?: string
  ): Promise<void> {
    try {
      const pollText = `What's your move on $${surge.token.symbol}?`;

      const pollPayload: any = {
        text: pollText,
        poll: {
          options: [
            "🟢 Buying the dip",
            "💎 HODL",
            "📈 Taking profits",
            "👀 Watching",
          ],
          duration_minutes: 60 * 24, // 24 hours
        },
      };

      if (replyToId) {
        pollPayload.reply = { in_reply_to_tweet_id: replyToId };
      }

      const pollTweet = await this.twitterClient.v2.tweet(pollPayload);

      if (pollTweet.data?.id) {
        logger.info(`Posted engagement poll: ${pollTweet.data.id}`);
      }
    } catch (error) {
      logger.error("Failed to post engagement poll:", error);
    }
  }

  /**
   * Post chart analysis (placeholder for chart integration)
   */
  public async postChartAnalysis(
    surge: SurgeDetection,
    analysis: EnhancedAnalysis,
    replyToId: string
  ): Promise<void> {
    try {
      const chartText =
        `📊 $${surge.token.symbol} Technical Analysis\n\n` +
        `🔴 Current: $${surge.token.current_price}\n` +
        `🟢 Support: $${analysis.technicalAnalysis.supportLevel.toFixed(3)}\n` +
        `🔴 Resistance: $${analysis.technicalAnalysis.resistanceLevel.toFixed(
          3
        )}\n` +
        `📈 RSI: ${analysis.technicalAnalysis.rsi.toFixed(1)}\n` +
        `📊 Volume: ${analysis.technicalAnalysis.volumeProfile}\n\n` +
        `[Chart would be attached here]`;

      await this.twitterClient.v2.tweet({
        text: chartText,
        reply: { in_reply_to_tweet_id: replyToId },
      });

      logger.info("Posted chart analysis");
    } catch (error) {
      logger.error("Failed to post chart analysis:", error);
    }
  }

  /**
   * Generate premium content teasers
   */
  public generatePremiumTeasers(surge: SurgeDetection): string[] {
    return [
      `🔒 PREMIUM ALERT: Advanced ${surge.token.symbol} analysis with whale tracking data available to subscribers`,
      `📊 VIP MEMBERS: Exclusive ${surge.token.symbol} price targets + entry/exit levels in DM`,
      `🎯 ALPHA GROUP: ${surge.token.symbol} correlation analysis + similar setups identified`,
      `💎 PRO TIER: ${surge.token.symbol} on-chain flow analysis + smart money movements tracked`,
    ];
  }

  private async delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const threadPublisher = new ThreadPublisher();

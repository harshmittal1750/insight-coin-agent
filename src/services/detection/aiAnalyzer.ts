import OpenAI from "openai";
import {
  SurgeDetection,
  AIAnalysis,
  OpenAIAPIError,
  OpenAIPromptData,
} from "../../types";
import { config } from "../../config";
import { logger, logAPIError } from "../../utils/logger";
import { getEnhancedTokenInfo, isLikelyMemecoin, isLikelyStablecoin } from "../../utils/tokenUtils";

export class AIAnalyzer {
  private readonly openai: OpenAI;
  private readonly model: string;

  constructor() {
    this.openai = new OpenAI({
      apiKey: config.openai.apiKey,
    });
    this.model = config.openai.model;
  }

  /**
   * Analyze a price surge using AI with enhanced context
   * @param surge The detected surge to analyze
   * @param mode Analysis mode: 'basic' for simple analysis, 'enhanced' for detailed analysis
   * @returns AI analysis of the surge
   */
  public async analyzeSurge(
    surge: SurgeDetection,
    mode: "basic" | "enhanced" = "enhanced",
  ): Promise<AIAnalysis> {
    try {
      logger.info(`Analyzing ${surge.token.symbol} surge with AI`);

      const prompt = this.createAnalysisPrompt(
        {
          tokenSymbol: surge.token.symbol,
          currentPrice: surge.token.current_price,
          surgePercentage: surge.surgePercentage,
          timeframe: surge.timeframe,
          volumeIncrease: surge.volumeIncrease,
          marketCap: surge.token.market_cap,
        },
        mode,
        surge,
      );

      const completion = await this.openai.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: "system",
            content:
              "You are a professional cryptocurrency market analyst. Provide concise, objective analysis suitable for social media sharing. Focus on factual observations and avoid speculative predictions.",
          },
          {
            role: "user",
            content: prompt,
          },
        ],
        temperature: 0.7,
        max_tokens: 400,
        response_format: { type: "json_object" },
      });

      const responseContent = completion.choices[0]?.message?.content;
      if (!responseContent) {
        throw new OpenAIAPIError("Empty response from OpenAI");
      }

      const analysis = this.parseAIResponse(responseContent);
      logger.info(`Successfully analyzed ${surge.token.symbol} surge`);

      return analysis;
    } catch (error) {
      if (error instanceof OpenAIAPIError) {
        throw error;
      }

      if (error instanceof Error) {
        // Check for specific OpenAI rate limit errors
        if (
          error.message.includes("rate_limit_exceeded") ||
          error.message.includes("quota_exceeded")
        ) {
          logger.warn(`🤖 OpenAI rate limit exceeded: ${error.message}`);
          throw new OpenAIAPIError(
            `OpenAI rate limit exceeded: ${error.message}`,
          );
        } else if (error.message.includes("insufficient_quota")) {
          logger.error(`🤖 OpenAI quota insufficient: ${error.message}`);
          throw new OpenAIAPIError(
            `OpenAI quota insufficient: ${error.message}`,
          );
        }

        logAPIError("OpenAI", error);
        throw new OpenAIAPIError(`Failed to analyze surge: ${error.message}`);
      }

      throw new OpenAIAPIError(`Unexpected error analyzing surge: ${error}`);
    }
  }

  /**
   * Create a structured prompt for AI analysis with enhanced context
   * @param data Prompt data containing surge information
   * @param mode Analysis mode
   * @param surge Full surge detection data
   * @returns Formatted prompt string
   */
  private createAnalysisPrompt(
    data: OpenAIPromptData,
    mode: "basic" | "enhanced",
    surge: SurgeDetection,
  ): string {
    // Get enhanced token information
    const enhancedInfo = getEnhancedTokenInfo(surge.token);
    const isMemecoin = isLikelyMemecoin(surge.token.symbol, surge.token.name);
    const isStablecoin = isLikelyStablecoin(surge.token.symbol, surge.token.name);
    const direction = surge.direction === "down" ? "decrease" : "increase";
    const directionEmoji = surge.direction === "down" ? "📉" : "📈";

    const tokenType = isStablecoin
      ? "Stablecoin"
      : isMemecoin
        ? "Memecoin/Community Token"
        : "Utility/Governance Token";

    const stablecoinContext = isStablecoin && surge.direction === "down"
      ? `\n- IMPORTANT: This is a STABLECOIN that is losing its peg. Consider depeg/rug scenarios in your analysis.`
      : "";

    const basePrompt = `
Analyze this cryptocurrency price ${direction} and provide a JSON response with the following structure:

{
  "summary": "Brief 1-2 sentence summary of the price movement",
  "potentialReasons": ["reason1", "reason2", "reason3"],
  "sentiment": "bullish|bearish|neutral",
  "riskLevel": "low|medium|high",
  "keyTakeaways": ["takeaway1", "takeaway2"],
  "confidence": 0.85
}

Token Information:
- Symbol: ${data.tokenSymbol}
- Name: ${surge.token.name}
- Current Price: $${data.currentPrice.toLocaleString()}
- Price ${direction}: ${data.surgePercentage > 0 ? "+" : ""}${data.surgePercentage.toFixed(2)}% in ${data.timeframe}
- Volume Increase: ${data.volumeIncrease}x
- Market Cap: $${data.marketCap.toLocaleString()}
- Network: ${enhancedInfo?.network || "Unknown"}
- Token Type: ${tokenType}
- Direction: ${surge.direction === "down" ? "Bearish Drop" : "Bullish Surge"} ${directionEmoji}${stablecoinContext}`;

    const enhancedContext =
      mode === "enhanced"
        ? `

Enhanced Context:
- This is a ${surge.significance} significance ${direction}
- Volume to Market Cap Ratio: ${((surge.token.volume_24h / surge.token.market_cap) * 100).toFixed(2)}%
- 24h Change: ${surge.token.price_change_24h.toFixed(2)}%
- Trading Activity: ${surge.token.volume_24h > 10000000 ? "High" : surge.token.volume_24h > 1000000 ? "Medium" : "Low"}
- Market Context: ${surge.token.market_cap > 1000000000 ? "Large Cap" : surge.token.market_cap > 100000000 ? "Mid Cap" : "Small Cap"}`
        : "";

    // Append Nansen smart money context if available
    let smartMoneyContext = "";
    if (surge.smartMoney && surge.smartMoney.signal !== "neutral") {
      const sm = surge.smartMoney;
      const fl = sm.flowIntelligence;
      const formatUsd = (v: number) =>
        `$${Math.abs(v) >= 1_000_000 ? (v / 1_000_000).toFixed(1) + "M" : (v / 1_000).toFixed(0) + "K"}`;
      smartMoneyContext = `

Smart Money Intelligence (Nansen on-chain data):
- Signal: ${sm.signal.toUpperCase()} (confidence: ${(sm.signalConfidence * 100).toFixed(0)}%)
- ${sm.summary}${fl ? `
- Smart Traders net flow: ${formatUsd(fl.smartTraderNetFlowUsd)}
- Whales net flow: ${formatUsd(fl.whaleNetFlowUsd)}
- Funds net flow: ${formatUsd(fl.fundNetFlowUsd)}
- Fresh Wallets net flow: ${formatUsd(fl.freshWalletsNetFlowUsd)}` : ""}

Factor in smart money behavior: if smart money is accumulating during a price surge, this is a stronger bullish signal. If they are distributing during a surge, it could indicate a sell-the-news event. Reference the smart money data in your analysis.`;
    }

    const guidelines = `

Guidelines:
1. Keep summary under 50 words and engaging for crypto Twitter audience
2. Provide 2-3 potential reasons for the ${direction} (technical, fundamental, or market-driven)
3. Assess sentiment objectively based on ${direction} direction
4. Consider risk based on volatility, market cap, and token type
5. Provide 1-2 key actionable takeaways for traders/investors
6. Set confidence level (0-1) based on available data quality
7. ${mode === "enhanced" ? "Provide deeper technical and market insights" : "Keep analysis concise and accessible"}

Focus on:
- Market dynamics and trading patterns
- ${isMemecoin ? "Community sentiment and memecoin dynamics" : "Technical analysis and fundamental factors"}
- Risk assessment for investors
- ${enhancedInfo?.network ? `${enhancedInfo.network} network context` : "General market context"}
- ${surge.direction === "down" ? "Support levels and recovery potential" : "Resistance levels and continuation potential"}

Avoid:
- Financial advice or predictions
- Speculation without basis
- Overly promotional language
- Generic crypto jargon`;

    return basePrompt + enhancedContext + smartMoneyContext + guidelines;
  }

  /**
   * Parse AI response and validate structure
   * @param responseContent Raw AI response
   * @returns Parsed and validated AI analysis
   */
  private parseAIResponse(responseContent: string): AIAnalysis {
    try {
      const parsed = JSON.parse(responseContent);

      // Validate required fields
      if (
        !parsed.summary ||
        !parsed.potentialReasons ||
        !parsed.sentiment ||
        !parsed.riskLevel ||
        !parsed.keyTakeaways
      ) {
        throw new Error("Missing required fields in AI response");
      }

      // Validate field types and values
      if (typeof parsed.summary !== "string") {
        throw new Error("Summary must be a string");
      }

      if (
        !Array.isArray(parsed.potentialReasons) ||
        parsed.potentialReasons.length === 0
      ) {
        throw new Error("Potential reasons must be a non-empty array");
      }

      if (!["bullish", "bearish", "neutral"].includes(parsed.sentiment)) {
        throw new Error("Invalid sentiment value");
      }

      if (!["low", "medium", "high"].includes(parsed.riskLevel)) {
        throw new Error("Invalid risk level value");
      }

      if (
        !Array.isArray(parsed.keyTakeaways) ||
        parsed.keyTakeaways.length === 0
      ) {
        throw new Error("Key takeaways must be a non-empty array");
      }

      const confidence = parsed.confidence || 0.5;
      if (typeof confidence !== "number" || confidence < 0 || confidence > 1) {
        throw new Error("Confidence must be a number between 0 and 1");
      }

      return {
        summary: parsed.summary.trim(),
        potentialReasons: parsed.potentialReasons.map((reason: string) =>
          reason.trim(),
        ),
        sentiment: parsed.sentiment,
        riskLevel: parsed.riskLevel,
        keyTakeaways: parsed.keyTakeaways.map((takeaway: string) =>
          takeaway.trim(),
        ),
        confidence,
      };
    } catch (error) {
      logger.error("Failed to parse AI response:", responseContent);
      throw new OpenAIAPIError(
        `Failed to parse AI response: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }
  }

  /**
   * Generate a fallback analysis when AI is unavailable
   * @param surge The detected surge
   * @returns Basic fallback analysis
   */
  public generateFallbackAnalysis(surge: SurgeDetection): AIAnalysis {
    logger.warn(`Generating fallback analysis for ${surge.token.symbol}`);

    const percentageCategory =
      surge.surgePercentage > 20
        ? "significant"
        : surge.surgePercentage > 10
          ? "notable"
          : "moderate";

    return {
      summary: `${
        surge.token.symbol
      } experienced a ${percentageCategory} ${surge.surgePercentage.toFixed(
        2,
      )}% price increase in ${surge.timeframe}.`,
      potentialReasons: [
        "Increased market demand",
        "Positive market sentiment",
        "Technical breakout pattern",
      ],
      sentiment: "neutral",
      riskLevel:
        surge.surgePercentage > 30
          ? "high"
          : surge.surgePercentage > 15
            ? "medium"
            : "low",
      keyTakeaways: [
        "Monitor volume for confirmation",
        "Consider market volatility",
      ],
      confidence: 0.3,
    };
  }

  /**
   * Batch analyze multiple surges
   * @param surges Array of surges to analyze
   * @returns Array of analyses corresponding to each surge
   */
  public async batchAnalyzeSurges(
    surges: SurgeDetection[],
  ): Promise<AIAnalysis[]> {
    const analyses: AIAnalysis[] = [];

    for (const surge of surges) {
      try {
        const analysis = await this.analyzeSurge(surge);
        analyses.push(analysis);

        // Add delay between requests to respect rate limits
        await this.delay(1000);
      } catch (error) {
        logger.warn(`Failed to analyze ${surge.token.symbol}, using fallback`);
        analyses.push(this.generateFallbackAnalysis(surge));
      }
    }

    return analyses;
  }

  /**
   * Add delay between API requests
   * @param ms Milliseconds to wait
   */
  private async delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

// Singleton instance
export const aiAnalyzer = new AIAnalyzer();

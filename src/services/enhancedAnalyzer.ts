import OpenAI from "openai";
import { SurgeDetection, AIAnalysis } from "../types";
import { config } from "../config";
import { logger } from "../utils/logger";

export interface EnhancedAnalysis extends AIAnalysis {
  technicalAnalysis: {
    rsi: number;
    supportLevel: number;
    resistanceLevel: number;
    volumeProfile: "bullish" | "bearish" | "neutral";
    priceTarget: {
      conservative: number;
      optimistic: number;
      confidence: number;
    };
  };
  onChainMetrics: {
    whaleActivity: "increasing" | "decreasing" | "stable";
    exchangeFlows: "inflow" | "outflow" | "neutral";
    socialSentiment: number; // 0-100
  };
  threadContent: string[];
  chartRequests: {
    type: "price" | "volume" | "technical";
    timeframe: string;
    indicators: string[];
  }[];
}

export class EnhancedAnalyzer {
  private readonly openai: OpenAI;
  private readonly model: string;

  constructor() {
    this.openai = new OpenAI({ apiKey: config.openai.apiKey });
    this.model = config.openai.model;
  }

  /**
   * Generate enhanced analysis with multi-tweet thread content
   */
  public async generateEnhancedAnalysis(
    surge: SurgeDetection
  ): Promise<EnhancedAnalysis> {
    try {
      logger.info(`Generating enhanced analysis for ${surge.token.symbol}`);

      // Get comprehensive market data
      const marketContext = await this.getMarketContext(surge);

      // Generate technical analysis
      const technicalAnalysis = await this.generateTechnicalAnalysis(
        surge,
        marketContext
      );

      // Create thread content
      const threadContent = await this.generateThreadContent(
        surge,
        technicalAnalysis,
        marketContext
      );

      return {
        summary: technicalAnalysis.summary,
        potentialReasons: technicalAnalysis.potentialReasons,
        sentiment: technicalAnalysis.sentiment,
        riskLevel: technicalAnalysis.riskLevel,
        keyTakeaways: technicalAnalysis.keyTakeaways,
        confidence: technicalAnalysis.confidence,
        technicalAnalysis: {
          rsi: this.calculateRSI(surge),
          supportLevel: this.calculateSupport(surge),
          resistanceLevel: this.calculateResistance(surge),
          volumeProfile: this.analyzeVolumeProfile(surge),
          priceTarget: {
            conservative: surge.token.current_price * 1.1,
            optimistic: surge.token.current_price * 1.25,
            confidence: 0.75,
          },
        },
        onChainMetrics: {
          whaleActivity: "increasing", // Would integrate with whale tracking API
          exchangeFlows: "outflow", // Would integrate with exchange APIs
          socialSentiment: 75, // Would integrate with social sentiment APIs
        },
        threadContent,
        chartRequests: [
          {
            type: "price",
            timeframe: "4h",
            indicators: ["RSI", "Volume", "Support/Resistance"],
          },
        ],
      };
    } catch (error) {
      logger.error(
        `Enhanced analysis failed for ${surge.token.symbol}:`,
        error
      );
      throw error;
    }
  }

  /**
   * Generate comprehensive market context
   */
  private async getMarketContext(surge: SurgeDetection): Promise<any> {
    const prompt = `
    Analyze the current market context for ${
      surge.token.symbol
    } surge of ${surge.surgePercentage.toFixed(2)}%.

    Consider:
    1. Bitcoin and Ethereum market movements
    2. Overall crypto market sentiment
    3. Sector-specific trends (DeFi, AI, Gaming, etc.)
    4. Recent news and developments
    5. Macro economic factors
    6. Historical performance patterns

    Provide response in JSON format:
    {
      "marketSentiment": "bullish|bearish|neutral",
      "btcCorrelation": "high|medium|low",
      "sectorTrend": "description",
      "catalysts": ["catalyst1", "catalyst2"],
      "risks": ["risk1", "risk2"]
    }
    `;

    const completion = await this.openai.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: "system",
          content:
            "You are a professional crypto market analyst with deep knowledge of market dynamics, technical analysis, and fundamental factors.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.7,
      max_tokens: 500,
      response_format: { type: "json_object" },
    });

    return JSON.parse(completion.choices[0]?.message?.content || "{}");
  }

  /**
   * Generate detailed technical analysis
   */
  private async generateTechnicalAnalysis(
    surge: SurgeDetection,
    marketContext: any
  ): Promise<AIAnalysis> {
    const prompt = `
    Perform advanced technical analysis for ${surge.token.symbol} (${
      surge.token.name
    }).

    Current Data:
    - Price: $${surge.token.current_price}
    - Surge: +${surge.surgePercentage.toFixed(2)}% in ${surge.timeframe}
    - Volume: $${surge.token.volume_24h.toLocaleString()}
    - Market Cap: $${surge.token.market_cap.toLocaleString()}
    - Market Context: ${JSON.stringify(marketContext)}

    Provide comprehensive analysis including:
    1. Technical patterns and signals
    2. Support and resistance levels
    3. Volume analysis and confirmation
    4. Risk assessment and position sizing
    5. Entry and exit strategies
    6. Price targets with probabilities

    Format as JSON:
    {
      "summary": "2-sentence technical summary",
      "potentialReasons": ["reason1", "reason2", "reason3"],
      "sentiment": "bullish|bearish|neutral",
      "riskLevel": "low|medium|high",
      "keyTakeaways": ["actionable insight 1", "actionable insight 2"],
      "confidence": 0.85
    }
    `;

    const completion = await this.openai.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: "system",
          content:
            "You are a professional technical analyst specializing in cryptocurrency trading with 10+ years of experience.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.6,
      max_tokens: 600,
      response_format: { type: "json_object" },
    });

    return JSON.parse(completion.choices[0]?.message?.content || "{}");
  }

  /**
   * Generate multi-tweet thread content
   */
  private async generateThreadContent(
    surge: SurgeDetection,
    analysis: AIAnalysis,
    marketContext: any
  ): Promise<string[]> {
    const prompt = `
    Create a compelling 6-tweet thread about ${surge.token.symbol} surge.

    Data:
    - Token: ${surge.token.symbol} (${surge.token.name})
    - Surge: +${surge.surgePercentage.toFixed(2)}% in ${surge.timeframe}
    - Price: $${surge.token.current_price}
    - Analysis: ${JSON.stringify(analysis)}
    - Market Context: ${JSON.stringify(marketContext)}

    Thread Requirements:
    1. Tweet 1: Eye-catching alert with key stats
    2. Tweet 2: Technical analysis breakdown
    3. Tweet 3: Fundamental/catalyst analysis
    4. Tweet 4: Price targets and strategy
    5. Tweet 5: Risk management advice
    6. Tweet 6: Call-to-action and follow-up promise

    Each tweet must:
    - Be under 280 characters
    - Use relevant emojis
    - Include hashtags
    - Be engaging and informative
    - Provide unique value
    - Include automation disclaimer: "⚠️ Automated alert based on data. DYOR!" in the last tweet

    Return as JSON array: ["tweet1", "tweet2", ...]
    `;

    const completion = await this.openai.chat.completions.create({
      model: this.model,
      messages: [
        {
          role: "system",
          content:
            "You are a top crypto influencer known for high-quality, actionable trading insights that generate massive engagement.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.8,
      max_tokens: 800,
      response_format: { type: "json_object" },
    });

    const response = JSON.parse(
      completion.choices[0]?.message?.content || '{"tweets": []}'
    );
    return response.tweets || [];
  }

  // Technical analysis helper methods
  private calculateRSI(surge: SurgeDetection): number {
    // Simplified RSI calculation - in production, use historical price data
    const gain = Math.max(0, surge.surgePercentage);
    const loss = Math.max(0, -surge.surgePercentage);
    return gain > 0 ? 50 + gain * 2 : 50 - loss * 2;
  }

  private calculateSupport(surge: SurgeDetection): number {
    // Simplified support calculation
    return surge.token.current_price * 0.95;
  }

  private calculateResistance(surge: SurgeDetection): number {
    // Simplified resistance calculation
    return surge.token.current_price * 1.1;
  }

  private analyzeVolumeProfile(
    surge: SurgeDetection
  ): "bullish" | "bearish" | "neutral" {
    // Simplified volume analysis
    if (surge.volumeIncrease > 2) return "bullish";
    if (surge.volumeIncrease < 1) return "bearish";
    return "neutral";
  }
}

export const enhancedAnalyzer = new EnhancedAnalyzer();

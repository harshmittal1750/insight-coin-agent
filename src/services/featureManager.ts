import {
  Feature,
  FeatureType,
  PriceSurgeFeature,
  VolumeSpikeFeature,
  MarketTrendFeature,
  WhaleAlertFeature,
  SocialSentimentFeature,
  TechnicalPatternFeature,
  NewsImpactFeature,
  PriceData,
  FeatureAnalysis,
} from "../types";
import { config } from "../config";
import { logger } from "../utils/logger";
import { surgeDetector } from "./surgeDetector";
import { stateManager } from "./stateManager";

export class FeatureManager {
  /**
   * Get all enabled features for the current hour
   */
  public getEnabledFeaturesForHour(hour: number): FeatureType[] {
    const enabledFeatures: FeatureType[] = [];

    Object.entries(config.features).forEach(([featureType, featureConfig]) => {
      if (featureConfig.enabled && featureConfig.hours.includes(hour)) {
        enabledFeatures.push(featureType as FeatureType);
      }
    });

    // Sort by priority (higher priority first)
    return enabledFeatures.sort((a, b) => {
      const priorityA = config.features[a].priority;
      const priorityB = config.features[b].priority;
      return priorityB - priorityA;
    });
  }

  /**
   * Check if a feature can be posted today (hasn't exceeded daily limit)
   */
  public canPostFeatureToday(featureType: FeatureType): boolean {
    const featureConfig = config.features[featureType];
    const todayCount = stateManager.getFeatureCountToday(featureType);
    return todayCount < featureConfig.maxPerDay;
  }

  /**
   * Detect all features from the given price data
   */
  public async detectAllFeatures(priceData: PriceData[]): Promise<Feature[]> {
    const detectedFeatures: Feature[] = [];

    try {
      // Detect price surges (both positive and negative)
      if (config.features.price_surge.enabled) {
        const priceSurgeFeatures = await this.detectPriceSurges(priceData);
        detectedFeatures.push(...priceSurgeFeatures);
      }

      // Detect volume spikes
      if (config.features.volume_spike.enabled) {
        const volumeSpikeFeatures = await this.detectVolumeSpikes(priceData);
        detectedFeatures.push(...volumeSpikeFeatures);
      }

      // Detect market trends
      if (config.features.market_trend.enabled) {
        const marketTrendFeatures = await this.detectMarketTrends(priceData);
        detectedFeatures.push(...marketTrendFeatures);
      }

      // Detect whale alerts
      if (config.features.whale_alert.enabled) {
        const whaleAlertFeatures = await this.detectWhaleAlerts(priceData);
        detectedFeatures.push(...whaleAlertFeatures);
      }

      // Detect social sentiment changes
      if (config.features.social_sentiment.enabled) {
        const socialSentimentFeatures = await this.detectSocialSentiment(
          priceData
        );
        detectedFeatures.push(...socialSentimentFeatures);
      }

      // Detect technical patterns
      if (config.features.technical_pattern.enabled) {
        const technicalPatternFeatures = await this.detectTechnicalPatterns(
          priceData
        );
        detectedFeatures.push(...technicalPatternFeatures);
      }

      // Detect news impact
      if (config.features.news_impact.enabled) {
        const newsImpactFeatures = await this.detectNewsImpact(priceData);
        detectedFeatures.push(...newsImpactFeatures);
      }

      logger.info(
        `Detected ${detectedFeatures.length} features across ${priceData.length} tokens`
      );
      return this.prioritizeFeatures(detectedFeatures);
    } catch (error) {
      logger.error("Error detecting features:", error);
      return [];
    }
  }

  /**
   * Detect price surge features (both positive and negative)
   */
  private async detectPriceSurges(
    priceData: PriceData[]
  ): Promise<PriceSurgeFeature[]> {
    const surgeDetections = surgeDetector.detectSurges(priceData);

    return surgeDetections.map((surge) => ({
      id: `price_surge_${surge.token.symbol}_${Date.now()}`,
      name: `Price ${surge.direction === "up" ? "Surge" : "Drop"}: ${
        surge.token.symbol
      }`,
      type: "price_surge" as const,
      timestamp: surge.timestamp,
      significance: surge.significance,
      token: surge.token,
      surgePercentage: surge.surgePercentage,
      direction: surge.direction,
      timeframe: surge.timeframe,
      volumeIncrease: surge.volumeIncrease,
    }));
  }

  /**
   * Detect volume spike features
   */
  private async detectVolumeSpikes(
    priceData: PriceData[]
  ): Promise<VolumeSpikeFeature[]> {
    const features: VolumeSpikeFeature[] = [];
    const config_vs = config.features.volume_spike;

    for (const token of priceData) {
      // Calculate volume ratio (simplified - in real implementation, compare with historical average)
      const marketCapVolumeRatio = token.volume_24h / token.market_cap;

      // Check if volume is significantly higher than expected
      if (
        token.volume_24h > config_vs.minimumVolume &&
        marketCapVolumeRatio > 0.3
      ) {
        const volumeIncreasePercentage = marketCapVolumeRatio * 100; // Simplified calculation

        if (volumeIncreasePercentage >= config_vs.threshold) {
          features.push({
            id: `volume_spike_${token.symbol}_${Date.now()}`,
            name: `Volume Spike: ${token.symbol}`,
            type: "volume_spike",
            timestamp: new Date(),
            significance:
              volumeIncreasePercentage > 500
                ? "high"
                : volumeIncreasePercentage > 400
                ? "medium"
                : "low",
            token,
            volumeIncreasePercentage,
            averageVolume: token.volume_24h / 2, // Simplified
            currentVolume: token.volume_24h,
          });
        }
      }
    }

    return features;
  }

  /**
   * Detect market trend features
   */
  private async detectMarketTrends(
    priceData: PriceData[]
  ): Promise<MarketTrendFeature[]> {
    const features: MarketTrendFeature[] = [];
    const config_mt = config.features.market_trend;

    // Calculate overall market sentiment
    const positiveTokens = priceData.filter(
      (token) => token.price_change_24h > 5
    );
    const negativeTokens = priceData.filter(
      (token) => token.price_change_24h < -5
    );
    const totalMarketCap = priceData.reduce(
      (sum, token) => sum + token.market_cap,
      0
    );

    // Market trend conditions
    if (
      positiveTokens.length >= config_mt.minimumTokens &&
      totalMarketCap > config_mt.marketCapThreshold
    ) {
      const avgChange =
        positiveTokens.reduce((sum, token) => sum + token.price_change_24h, 0) /
        positiveTokens.length;

      if (avgChange > 15) {
        features.push({
          id: `market_trend_bull_${Date.now()}`,
          name: "Bull Run Detected",
          type: "market_trend",
          timestamp: new Date(),
          significance: avgChange > 25 ? "high" : "medium",
          trendType: "bull_run",
          affectedTokens: positiveTokens.slice(0, 10), // Top 10
          marketCapChange: avgChange,
          duration: "24h",
        });
      }
    } else if (negativeTokens.length >= config_mt.minimumTokens) {
      const avgChange =
        negativeTokens.reduce((sum, token) => sum + token.price_change_24h, 0) /
        negativeTokens.length;

      if (avgChange < -15) {
        features.push({
          id: `market_trend_bear_${Date.now()}`,
          name: "Market Downturn Detected",
          type: "market_trend",
          timestamp: new Date(),
          significance: avgChange < -25 ? "high" : "medium",
          trendType: "bear_market",
          affectedTokens: negativeTokens.slice(0, 10), // Top 10
          marketCapChange: avgChange,
          duration: "24h",
        });
      }
    }

    return features;
  }

  /**
   * Detect whale alert features (placeholder - would need real blockchain data)
   */
  private async detectWhaleAlerts(
    priceData: PriceData[]
  ): Promise<WhaleAlertFeature[]> {
    const features: WhaleAlertFeature[] = [];
    const config_wa = config.features.whale_alert;

    // This would typically integrate with whale alert APIs or blockchain scanners
    // For now, we'll create simulated whale alerts based on volume spikes

    for (const token of priceData) {
      if (config_wa.trackedTokens.includes(token.symbol)) {
        const volumeToMarketCapRatio = token.volume_24h / token.market_cap;

        // Simulate whale detection based on unusual volume
        if (
          volumeToMarketCapRatio > 0.5 &&
          token.volume_24h > config_wa.minimumAmount
        ) {
          features.push({
            id: `whale_alert_${token.symbol}_${Date.now()}`,
            name: `Whale Activity: ${token.symbol}`,
            type: "whale_alert",
            timestamp: new Date(),
            significance: "high",
            token,
            transactionAmount: token.volume_24h * 0.1, // Simulate large transaction
            transactionType: token.price_change_1h > 0 ? "buy" : "sell",
            walletAddress: "0x..." + Math.random().toString(16).substr(2, 8), // Simulated
          });
        }
      }
    }

    return features;
  }

  /**
   * Detect social sentiment features (placeholder)
   */
  private async detectSocialSentiment(
    priceData: PriceData[]
  ): Promise<SocialSentimentFeature[]> {
    const features: SocialSentimentFeature[] = [];

    // This would integrate with Twitter API, Reddit API, etc.
    // For now, we'll simulate based on price momentum

    const topMomentumTokens = priceData
      .filter((token) => Math.abs(token.price_change_24h) > 10)
      .slice(0, 3);

    for (const token of topMomentumTokens) {
      const sentimentScore = token.price_change_24h > 0 ? 0.7 : -0.6; // Simplified

      features.push({
        id: `social_sentiment_${token.symbol}_${Date.now()}`,
        name: `Social Buzz: ${token.symbol}`,
        type: "social_sentiment",
        timestamp: new Date(),
        significance: Math.abs(sentimentScore) > 0.6 ? "medium" : "low",
        token,
        sentimentScore,
        mentionsIncrease: Math.floor(Math.random() * 500) + 100,
        platforms: ["Twitter", "Reddit", "Telegram"],
      });
    }

    return features;
  }

  /**
   * Detect technical pattern features (placeholder)
   */
  private async detectTechnicalPatterns(
    priceData: PriceData[]
  ): Promise<TechnicalPatternFeature[]> {
    const features: TechnicalPatternFeature[] = [];

    // This would analyze price charts, RSI, MACD, etc.
    // For now, we'll simulate based on price patterns

    for (const token of priceData.slice(0, 5)) {
      const change1h = token.price_change_1h;
      const change24h = token.price_change_24h;

      // Simulate breakout pattern
      if (change1h > 5 && change24h > 10) {
        features.push({
          id: `technical_pattern_${token.symbol}_${Date.now()}`,
          name: `Breakout Pattern: ${token.symbol}`,
          type: "technical_pattern",
          timestamp: new Date(),
          significance: "medium",
          token,
          patternType: "breakout",
          confidence: 0.75,
        });
      }
    }

    return features;
  }

  /**
   * Detect news impact features (placeholder)
   */
  private async detectNewsImpact(
    priceData: PriceData[]
  ): Promise<NewsImpactFeature[]> {
    const features: NewsImpactFeature[] = [];

    // This would integrate with news APIs
    // For now, we'll simulate based on unusual price movements

    const unusualMovements = priceData.filter(
      (token) => Math.abs(token.price_change_1h) > 20
    );

    for (const token of unusualMovements.slice(0, 2)) {
      features.push({
        id: `news_impact_${token.symbol}_${Date.now()}`,
        name: `News Impact: ${token.symbol}`,
        type: "news_impact",
        timestamp: new Date(),
        significance: "high",
        token,
        newsType: "partnership", // Simulated
        impact: token.price_change_1h > 0 ? "positive" : "negative",
        relatedTokens: [token],
      });
    }

    return features;
  }

  /**
   * Prioritize features by significance and priority
   */
  private prioritizeFeatures(features: Feature[]): Feature[] {
    return features.sort((a, b) => {
      // First sort by significance
      const significanceOrder = { high: 3, medium: 2, low: 1 };
      const sigDiff =
        significanceOrder[b.significance] - significanceOrder[a.significance];

      if (sigDiff !== 0) return sigDiff;

      // Then by feature type priority
      const priorityA = config.features[a.type].priority;
      const priorityB = config.features[b.type].priority;

      return priorityB - priorityA;
    });
  }

  /**
   * Get feature by specific type and filter
   */
  public async getFeaturesByType(
    featureType: FeatureType,
    priceData: PriceData[],
    filters?: any
  ): Promise<Feature[]> {
    switch (featureType) {
      case "price_surge":
        return this.detectPriceSurges(priceData);
      case "volume_spike":
        return this.detectVolumeSpikes(priceData);
      case "market_trend":
        return this.detectMarketTrends(priceData);
      case "whale_alert":
        return this.detectWhaleAlerts(priceData);
      case "social_sentiment":
        return this.detectSocialSentiment(priceData);
      case "technical_pattern":
        return this.detectTechnicalPatterns(priceData);
      case "news_impact":
        return this.detectNewsImpact(priceData);
      default:
        return [];
    }
  }
}

// Singleton instance
export const featureManager = new FeatureManager();

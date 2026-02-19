import {
  Feature,
  FeatureType,
  PriceSurgeFeature,
  PriceData,
} from "../../types";
import { config } from "../../config";
import { logger } from "../../utils/logger";
import { surgeDetector } from "./surgeDetector";
import { stateManager } from "../state/stateManager";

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
      default:
        return [];
    }
  }
}

// Singleton instance
export const featureManager = new FeatureManager();

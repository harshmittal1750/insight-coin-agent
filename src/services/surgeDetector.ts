import { PriceData, SurgeDetection } from "../types";
import { config } from "../config";
import { logger, logSurgeDetected } from "../utils/logger";

export class SurgeDetector {
  private readonly positiveThresholds = {
    "10min": config.features.price_surge.positiveThreshold10Min,
    "30min": config.features.price_surge.positiveThreshold30Min,
    "1hour": config.features.price_surge.positiveThreshold1Hour,
  };

  private readonly negativeThresholds = {
    "10min": config.features.price_surge.negativeThreshold10Min,
    "30min": config.features.price_surge.negativeThreshold30Min,
    "1hour": config.features.price_surge.negativeThreshold1Hour,
  };

  private readonly volumeThresholdMultiplier = 2.0; // Default volume multiplier

  /**
   * Detect price surges in the given price data
   * @param priceData Array of current price data
   * @returns Array of detected surges
   */
  public detectSurges(priceData: PriceData[]): SurgeDetection[] {
    const surges: SurgeDetection[] = [];

    for (const token of priceData) {
      // Check 1-hour surge (using 24h data as proxy for longer timeframes)
      const hourSurge = this.checkTimeframeSurge(
        token,
        "1hour",
        token.price_change_1h
      );
      if (hourSurge) {
        surges.push(hourSurge);
        logSurgeDetected(token.symbol, token.price_change_1h, "1hour");
        continue; // Don't double-count the same token
      }

      // For shorter timeframes, we'll use 1h data as a proxy
      // In a real implementation, you'd want historical minute-by-minute data
      const thirtyMinSurge = this.checkTimeframeSurge(
        token,
        "30min",
        token.price_change_1h * 0.5
      );
      if (thirtyMinSurge) {
        surges.push(thirtyMinSurge);
        logSurgeDetected(token.symbol, token.price_change_1h * 0.5, "30min");
        continue;
      }

      const tenMinSurge = this.checkTimeframeSurge(
        token,
        "10min",
        token.price_change_1h * 0.2
      );
      if (tenMinSurge) {
        surges.push(tenMinSurge);
        logSurgeDetected(token.symbol, token.price_change_1h * 0.2, "10min");
      }
    }

    logger.info(
      `Detected ${surges.length} price surges from ${priceData.length} tokens`
    );
    return surges;
  }

  /**
   * Check if a token has surged within a specific timeframe (positive or negative)
   * @param token Price data for the token
   * @param timeframe Timeframe to check
   * @param priceChange Price change percentage for the timeframe
   * @returns SurgeDetection object if surge detected, null otherwise
   */
  private checkTimeframeSurge(
    token: PriceData,
    timeframe: "10min" | "30min" | "1hour",
    priceChange: number
  ): SurgeDetection | null {
    // Check if this is a CoinGecko token (established tokens without underscores in ID)
    const isCoinGeckoToken = !token.id.includes("_");

    // Use different thresholds for CoinGecko vs DEX tokens
    let positiveThreshold: number;
    let negativeThreshold: number;

    if (isCoinGeckoToken) {
      // Lower thresholds for established CoinGecko tokens
      positiveThreshold =
        timeframe === "1hour" ? 5 : timeframe === "30min" ? 3 : 2;
      negativeThreshold =
        timeframe === "1hour" ? -5 : timeframe === "30min" ? -3 : -2;
    } else {
      // Higher thresholds for DEX tokens (original values)
      positiveThreshold = this.positiveThresholds[timeframe];
      negativeThreshold = this.negativeThresholds[timeframe];
    }

    let direction: "up" | "down" | null = null;
    let threshold = 0;

    // Check for positive surge (price increase)
    if (priceChange >= positiveThreshold) {
      direction = "up";
      threshold = positiveThreshold;
    }
    // Check for negative surge (price decrease/crash)
    else if (priceChange <= negativeThreshold) {
      direction = "down";
      threshold = Math.abs(negativeThreshold); // Convert to positive for calculations
    }

    // No significant surge detected
    if (!direction) {
      return null;
    }

    // Check if volume is significant (optional but recommended)
    const hasSignificantVolume = this.hasSignificantVolume(token);

    // Determine significance level
    const significance = this.calculateSignificance(
      Math.abs(priceChange), // Use absolute value for significance calculation
      threshold,
      hasSignificantVolume
    );

    // Only return surges that meet minimum criteria
    if (significance === "low" && !hasSignificantVolume) {
      return null;
    }

    return {
      token,
      surgePercentage: priceChange,
      direction,
      timeframe,
      volumeIncrease: this.calculateVolumeIncrease(token),
      timestamp: new Date(),
      significance,
    };
  }

  /**
   * Calculate the significance level of a surge
   * @param priceChange Actual price change percentage
   * @param threshold Minimum threshold for this timeframe
   * @param hasSignificantVolume Whether volume is significant
   * @returns Significance level
   */
  private calculateSignificance(
    priceChange: number,
    threshold: number,
    hasSignificantVolume: boolean
  ): "low" | "medium" | "high" {
    const multiplier = priceChange / threshold;

    if (multiplier >= 3 && hasSignificantVolume) {
      return "high";
    } else if (multiplier >= 2 || hasSignificantVolume) {
      return "medium";
    } else {
      return "low";
    }
  }

  /**
   * Check if the token has significant trading volume
   * @param token Price data for the token
   * @returns True if volume is considered significant
   */
  private hasSignificantVolume(token: PriceData): boolean {
    // Consider volume significant if it's above a certain threshold relative to market cap
    const volumeToMarketCapRatio = token.volume_24h / token.market_cap;

    // Also check if volume is above a minimum absolute threshold
    const minimumVolume = 1000000; // $1M minimum volume

    return token.volume_24h > minimumVolume && volumeToMarketCapRatio > 0.1;
  }

  /**
   * Calculate volume increase (simplified - in real implementation you'd compare with historical data)
   * @param token Price data for the token
   * @returns Estimated volume increase multiplier
   */
  private calculateVolumeIncrease(token: PriceData): number {
    // Simplified calculation - in reality you'd compare with historical average
    // For now, we'll estimate based on market cap ratio
    const volumeToMarketCapRatio = token.volume_24h / token.market_cap;

    if (volumeToMarketCapRatio > 0.3) return 3;
    if (volumeToMarketCapRatio > 0.2) return 2;
    if (volumeToMarketCapRatio > 0.1) return 1.5;
    return 1;
  }

  /**
   * Filter surges by minimum market cap to avoid extremely low-liquidity tokens
   * @param surges Array of detected surges
   * @param minMarketCap Minimum market cap in USD (default: $500K for gem hunting)
   * @returns Filtered surges
   */
  public filterByMarketCap(
    surges: SurgeDetection[],
    minMarketCap: number = 500000
  ): SurgeDetection[] {
    const filtered = surges.filter(
      (surge) => surge.token.market_cap >= minMarketCap
    );

    if (filtered.length !== surges.length) {
      logger.info(
        `Filtered ${
          surges.length - filtered.length
        } surges below minimum market cap of $${minMarketCap.toLocaleString()}`
      );
    }

    return filtered;
  }

  /**
   * Sort surges by priority (significance and percentage)
   * @param surges Array of detected surges
   * @returns Sorted surges (highest priority first)
   */
  public prioritizeSurges(surges: SurgeDetection[]): SurgeDetection[] {
    return surges.sort((a, b) => {
      // First sort by significance
      const significanceOrder = { high: 3, medium: 2, low: 1 };
      const sigDiff =
        significanceOrder[b.significance] - significanceOrder[a.significance];

      if (sigDiff !== 0) return sigDiff;

      // Then by surge percentage
      return b.surgePercentage - a.surgePercentage;
    });
  }
}

// Singleton instance
export const surgeDetector = new SurgeDetector();

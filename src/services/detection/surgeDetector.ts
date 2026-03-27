import { PriceData, SurgeDetection } from "../../types";
import { config } from "../../config";
import { logger, logSurgeDetected } from "../../utils/logger";
import {
  isLikelyWrappedToken,
  isLikelyLST,
} from "../../utils/tokenUtils";

// Minimum token age in hours before we include it in surge detection
const MIN_TOKEN_AGE_HOURS = parseInt(
  process.env.MIN_TOKEN_AGE_HOURS || "24"
);

export class SurgeDetector {
  private readonly positiveThresholds = {
    "5min": config.features.price_surge.positiveThreshold5Min,
    "1hour": config.features.price_surge.positiveThreshold1Hour,
    "6hour": config.features.price_surge.positiveThreshold6Hour,
  };

  private readonly negativeThresholds = {
    "5min": config.features.price_surge.negativeThreshold5Min,
    "1hour": config.features.price_surge.negativeThreshold1Hour,
    "6hour": config.features.price_surge.negativeThreshold6Hour,
  };

  private readonly volumeThresholdMultiplier = 2.0;

  /**
   * Detect price surges using real timeframe data only.
   * Uses 5min data from GeckoTerminal when available, 1h from CoinGecko,
   * and 6h from GeckoTerminal when available. No fake proxies.
   */
  public detectSurges(priceData: PriceData[]): SurgeDetection[] {
    const surges: SurgeDetection[] = [];

    for (const token of priceData) {
      // Skip wrapped tokens — they mirror the underlying asset
      if (isLikelyWrappedToken(token.symbol, token.name)) {
        continue;
      }

      // For LSTs, apply 2x threshold (small deviations from underlying are normal)
      const isLst = isLikelyLST(token.symbol, token.name);
      const thresholdMultiplier = isLst ? 2 : 1;

      // Check timeframes from longest to shortest — first match wins (no double-counting)
      // 1. Check 6-hour surge (real data from GeckoTerminal, if available)
      if (token.price_change_6h !== undefined) {
        const sixHourSurge = this.checkTimeframeSurge(
          token,
          "6hour",
          token.price_change_6h,
          thresholdMultiplier
        );
        if (sixHourSurge) {
          surges.push(sixHourSurge);
          logSurgeDetected(token.symbol, token.price_change_6h, "6hour");
          continue;
        }
      }

      // 2. Check 1-hour surge (real data from CoinGecko/GeckoTerminal)
      const hourSurge = this.checkTimeframeSurge(
        token,
        "1hour",
        token.price_change_1h,
        thresholdMultiplier
      );
      if (hourSurge) {
        surges.push(hourSurge);
        logSurgeDetected(token.symbol, token.price_change_1h, "1hour");
        continue;
      }

      // 3. Check 5-min surge (real data from GeckoTerminal, if available)
      if (token.price_change_5m !== undefined) {
        const fiveMinSurge = this.checkTimeframeSurge(
          token,
          "5min",
          token.price_change_5m,
          thresholdMultiplier
        );
        if (fiveMinSurge) {
          surges.push(fiveMinSurge);
          logSurgeDetected(token.symbol, token.price_change_5m, "5min");
        }
      }
    }

    logger.info(
      `Detected ${surges.length} price surges from ${priceData.length} tokens`
    );
    return surges;
  }

  /**
   * Check if a token has surged within a specific timeframe
   */
  private checkTimeframeSurge(
    token: PriceData,
    timeframe: "5min" | "1hour" | "6hour",
    priceChange: number,
    thresholdMultiplier: number = 1
  ): SurgeDetection | null {
    const MINIMUM_SURGE_THRESHOLD = 10 * thresholdMultiplier;

    let direction: "up" | "down" | null = null;
    const threshold = MINIMUM_SURGE_THRESHOLD;

    if (priceChange >= MINIMUM_SURGE_THRESHOLD) {
      direction = "up";
    } else if (priceChange <= -MINIMUM_SURGE_THRESHOLD) {
      direction = "down";
    }

    if (!direction) {
      return null;
    }

    const hasSignificantVolume = this.hasSignificantVolume(token);
    const significance = this.calculateSignificance(
      Math.abs(priceChange),
      threshold,
      hasSignificantVolume
    );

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
   * Filter surges by token age — skip tokens younger than MIN_TOKEN_AGE_HOURS
   */
  public filterByTokenAge(surges: SurgeDetection[]): SurgeDetection[] {
    const now = Date.now();
    const filtered = surges.filter((surge) => {
      const createdAt = surge.token.pool_created_at;
      if (!createdAt) return true; // No age data = CoinGecko token (established), keep it

      const ageHours =
        (now - new Date(createdAt).getTime()) / (1000 * 60 * 60);

      if (ageHours < MIN_TOKEN_AGE_HOURS) {
        logger.info(
          `⏳ Skipping ${surge.token.symbol} — token is only ${ageHours.toFixed(1)}h old (min: ${MIN_TOKEN_AGE_HOURS}h)`
        );
        return false;
      }

      return true;
    });

    if (filtered.length !== surges.length) {
      logger.info(
        `Filtered ${surges.length - filtered.length} surges due to token age < ${MIN_TOKEN_AGE_HOURS}h`
      );
    }

    return filtered;
  }

  /**
   * Cluster correlated surges to prevent posting BTC+ETH+SOL for same market move.
   * If 3+ large-cap tokens (>$1B) move in the same direction, keep only the leader.
   * Smaller-cap tokens that outperform the leader by 2x are kept as independent signals.
   */
  public clusterCorrelatedSurges(
    surges: SurgeDetection[]
  ): SurgeDetection[] {
    if (surges.length <= 2) return surges;

    const LARGE_CAP_THRESHOLD = 1_000_000_000; // $1B
    const MIN_CLUSTER_SIZE = 3;
    const OUTPERFORMANCE_MULTIPLIER = 2;

    // Group by direction
    const upSurges = surges.filter((s) => s.direction === "up");
    const downSurges = surges.filter((s) => s.direction === "down");

    const decluster = (group: SurgeDetection[]): SurgeDetection[] => {
      const largeCaps = group.filter(
        (s) => s.token.market_cap >= LARGE_CAP_THRESHOLD
      );
      const smallCaps = group.filter(
        (s) => s.token.market_cap < LARGE_CAP_THRESHOLD
      );

      // Not enough large-caps moving together = no market-wide move
      if (largeCaps.length < MIN_CLUSTER_SIZE) {
        return group;
      }

      // Market-wide move detected — keep only the leader (highest market cap)
      const leader = largeCaps.reduce((a, b) =>
        a.token.market_cap > b.token.market_cap ? a : b
      );

      const leaderMagnitude = Math.abs(leader.surgePercentage);

      logger.info(
        `🔗 Market-wide move detected: ${largeCaps.length} large-caps moving ${leader.direction}. ` +
          `Leader: ${leader.token.symbol} (${leader.surgePercentage.toFixed(1)}%). ` +
          `Suppressing: ${largeCaps
            .filter((s) => s !== leader)
            .map((s) => s.token.symbol)
            .join(", ")}`
      );

      // Keep small-caps that outperform the leader by 2x
      const outperformers = smallCaps.filter(
        (s) =>
          Math.abs(s.surgePercentage) >=
          leaderMagnitude * OUTPERFORMANCE_MULTIPLIER
      );

      return [leader, ...outperformers];
    };

    return [...decluster(upSurges), ...decluster(downSurges)];
  }

  /**
   * Calculate the significance level of a surge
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
   */
  private hasSignificantVolume(token: PriceData): boolean {
    const volumeToMarketCapRatio = token.volume_24h / token.market_cap;
    const minimumVolume = 1000000; // $1M minimum volume
    return token.volume_24h > minimumVolume && volumeToMarketCapRatio > 0.1;
  }

  /**
   * Calculate volume increase estimate
   */
  private calculateVolumeIncrease(token: PriceData): number {
    const volumeToMarketCapRatio = token.volume_24h / token.market_cap;

    if (volumeToMarketCapRatio > 0.3) return 3;
    if (volumeToMarketCapRatio > 0.2) return 2;
    if (volumeToMarketCapRatio > 0.1) return 1.5;
    return 1;
  }

  /**
   * Filter surges by minimum market cap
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
   */
  public prioritizeSurges(surges: SurgeDetection[]): SurgeDetection[] {
    return surges.sort((a, b) => {
      const significanceOrder = { high: 3, medium: 2, low: 1 };
      const sigDiff =
        significanceOrder[b.significance] - significanceOrder[a.significance];

      if (sigDiff !== 0) return sigDiff;

      return Math.abs(b.surgePercentage) - Math.abs(a.surgePercentage);
    });
  }
}

// Singleton instance
export const surgeDetector = new SurgeDetector();

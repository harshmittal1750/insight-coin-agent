import { PriceData, VolumeSpikeAlert } from "../../types";
import { logger } from "../../utils/logger";

const SPIKE_MULTIPLIER_THRESHOLD = 3; // Volume must be 3x the average
const MIN_VOLUME_USD = 5_000_000; // Minimum $5M 24h volume to be noteworthy
const COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 hours between alerts for same token
const MAX_HISTORY_ENTRIES = 7; // Keep 7 readings for rolling average

export class VolumeSpikeDetector {
  /**
   * Detect volume spikes by comparing current volume to rolling average.
   * Updates volumeHistory in-place and returns any spike alerts.
   */
  detectSpikes(
    tokens: PriceData[],
    volumeHistory: Record<string, number[]>,
    lastAlerts: Record<string, number>
  ): { alerts: VolumeSpikeAlert[]; updatedHistory: Record<string, number[]> } {
    const alerts: VolumeSpikeAlert[] = [];
    const now = Date.now();

    for (const token of tokens) {
      if (!token.volume_24h || token.volume_24h < MIN_VOLUME_USD) continue;

      const history = volumeHistory[token.id] || [];

      // Need at least 3 readings to compute a meaningful average
      if (history.length >= 3) {
        const avgVolume =
          history.reduce((sum, v) => sum + v, 0) / history.length;

        if (avgVolume > 0) {
          const multiplier = token.volume_24h / avgVolume;

          if (multiplier >= SPIKE_MULTIPLIER_THRESHOLD) {
            // Check cooldown
            const lastAlert = lastAlerts[token.id];
            if (lastAlert && now - lastAlert < COOLDOWN_MS) {
              // Still in cooldown, skip
            } else {
              alerts.push({
                token,
                currentVolume: token.volume_24h,
                averageVolume: avgVolume,
                spikeMultiplier: multiplier,
                priceChange24h: token.price_change_24h,
              });

              logger.info(
                `VOLUME SPIKE: ${token.symbol.toUpperCase()} volume $${this.formatVolume(token.volume_24h)} is ${multiplier.toFixed(1)}x average ($${this.formatVolume(avgVolume)})`
              );
            }
          }
        }
      }

      // Update history — keep last N entries
      const updated = [...history, token.volume_24h];
      if (updated.length > MAX_HISTORY_ENTRIES) {
        volumeHistory[token.id] = updated.slice(-MAX_HISTORY_ENTRIES);
      } else {
        volumeHistory[token.id] = updated;
      }
    }

    return { alerts, updatedHistory: volumeHistory };
  }

  private formatVolume(volume: number): string {
    if (volume >= 1e9) return `${(volume / 1e9).toFixed(1)}B`;
    if (volume >= 1e6) return `${(volume / 1e6).toFixed(1)}M`;
    if (volume >= 1e3) return `${(volume / 1e3).toFixed(1)}K`;
    return volume.toFixed(0);
  }
}

export const volumeSpikeDetector = new VolumeSpikeDetector();

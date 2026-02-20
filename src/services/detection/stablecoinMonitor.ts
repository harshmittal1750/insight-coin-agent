import axios from "axios";
import { DepegAlert } from "../../types";
import { logger } from "../../utils/logger";
import { config } from "../../config";

const STABLECOINS = [
  { id: "tether", symbol: "USDT", name: "Tether" },
  { id: "usd-coin", symbol: "USDC", name: "USD Coin" },
  { id: "dai", symbol: "DAI", name: "Dai" },
  { id: "first-digital-usd", symbol: "FDUSD", name: "First Digital USD" },
];

const DEPEG_THRESHOLD_PERCENT = 0.5; // Alert when >0.5% deviation from $1.00
const COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes between alerts for the same stablecoin

export class StablecoinMonitor {
  /**
   * Fetch stablecoin prices from CoinGecko and check for depegs
   */
  async checkForDepegs(
    lastAlerts: Record<string, number>
  ): Promise<DepegAlert[]> {
    try {
      const ids = STABLECOINS.map((s) => s.id).join(",");
      const apiKey = config.crypto.apiKey;

      const response = await axios.get(
        `https://api.coingecko.com/api/v3/simple/price`,
        {
          params: {
            ids,
            vs_currencies: "usd",
            include_24hr_change: "true",
          },
          headers: {
            Accept: "application/json",
            "User-Agent": "InsightCoin-AI/1.0",
            ...(apiKey && { "X-CG-Demo-API-Key": apiKey }),
          },
          timeout: 10000,
        }
      );

      const alerts: DepegAlert[] = [];
      const now = Date.now();

      for (const stablecoin of STABLECOINS) {
        const data = response.data[stablecoin.id];
        if (!data || !data.usd) continue;

        const price = data.usd as number;
        const deviationPercent = ((price - 1.0) / 1.0) * 100;

        if (Math.abs(deviationPercent) >= DEPEG_THRESHOLD_PERCENT) {
          // Check cooldown
          const lastAlert = lastAlerts[stablecoin.id];
          if (lastAlert && now - lastAlert < COOLDOWN_MS) {
            logger.debug(
              `${stablecoin.symbol} depeg still active but in cooldown`
            );
            continue;
          }

          const direction = deviationPercent > 0 ? "above" : "below";
          alerts.push({
            symbol: stablecoin.symbol,
            name: stablecoin.name,
            coinId: stablecoin.id,
            currentPrice: price,
            deviationPercent,
            direction,
          });

          logger.info(
            `DEPEG DETECTED: ${stablecoin.symbol} at $${price.toFixed(4)} (${deviationPercent > 0 ? "+" : ""}${deviationPercent.toFixed(2)}% from peg)`
          );
        }
      }

      return alerts;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        logger.error("Failed to check stablecoin prices:", error.message);
      } else {
        logger.error("Unexpected error checking stablecoins:", error);
      }
      return [];
    }
  }
}

export const stablecoinMonitor = new StablecoinMonitor();

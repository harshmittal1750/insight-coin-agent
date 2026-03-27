import axios from "axios";
import { DepegAlert } from "../../types";
import { logger } from "../../utils/logger";
import { config } from "../../config";

const STABLECOINS = [
  { id: "tether", symbol: "USDT", name: "Tether" },
  { id: "usd-coin", symbol: "USDC", name: "USD Coin" },
  { id: "dai", symbol: "DAI", name: "Dai" },
  { id: "first-digital-usd", symbol: "FDUSD", name: "First Digital USD" },
  { id: "binance-usd", symbol: "BUSD", name: "Binance USD" },
  { id: "true-usd", symbol: "TUSD", name: "TrueUSD" },
  { id: "pax-dollar", symbol: "USDP", name: "Pax Dollar" },
  { id: "gemini-dollar", symbol: "GUSD", name: "Gemini Dollar" },
  { id: "frax", symbol: "FRAX", name: "Frax" },
  { id: "liquity-usd", symbol: "LUSD", name: "Liquity USD" },
  { id: "nusd", symbol: "SUSD", name: "sUSD" },
  { id: "magic-internet-money", symbol: "MIM", name: "Magic Internet Money" },
  { id: "usdd", symbol: "USDD", name: "USDD" },
  { id: "crvusd", symbol: "CRVUSD", name: "crvUSD" },
  { id: "gho", symbol: "GHO", name: "GHO" },
  { id: "paypal-usd", symbol: "PYUSD", name: "PayPal USD" },
  { id: "usual-usd", symbol: "USD0", name: "Usual USD" },
  { id: "ethena-usde", symbol: "USDE", name: "Ethena USDe" },
  { id: "resolv-usr", symbol: "USR", name: "Resolv USR" },
  { id: "sky-dollar", symbol: "USDS", name: "Sky Dollar" },
  { id: "dola-usd", symbol: "DOLA", name: "DOLA" },
  { id: "alchemix-usd", symbol: "ALUSD", name: "Alchemix USD" },
  { id: "origin-dollar", symbol: "OUSD", name: "Origin Dollar" },
];

const DEPEG_THRESHOLD_PERCENT = 2.0; // Alert when >2% deviation from $1.00
const FIRST_COOLDOWN_MS = 2 * 24 * 60 * 60 * 1000; // 2 days cooldown after first alert
const REPEAT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 1 week cooldown after repeated alerts

export class StablecoinMonitor {
  /**
   * Fetch stablecoin prices from CoinGecko and check for depegs
   */
  async checkForDepegs(
    lastAlerts: Record<string, number>,
    alertCounts: Record<string, number> = {}
  ): Promise<{ alerts: DepegAlert[]; repeggedCoinIds: string[] }> {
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
      const repeggedCoinIds: string[] = [];
      const now = Date.now();

      for (const stablecoin of STABLECOINS) {
        const data = response.data[stablecoin.id];
        if (!data || !data.usd) continue;

        const price = data.usd as number;
        const deviationPercent = ((price - 1.0) / 1.0) * 100;

        // If price is back within peg threshold, mark for reset so future depegs start fresh
        if (Math.abs(deviationPercent) < DEPEG_THRESHOLD_PERCENT) {
          if (alertCounts[stablecoin.id]) {
            repeggedCoinIds.push(stablecoin.id);
            logger.info(`${stablecoin.symbol} has re-pegged, marking for alert count reset`);
          }
          continue;
        }

        // Only alert when price drops below peg (negative deviation)
        if (deviationPercent < 0 && Math.abs(deviationPercent) >= DEPEG_THRESHOLD_PERCENT) {
          // Check cooldown - escalates from 2 days to 1 week after first alert
          const lastAlert = lastAlerts[stablecoin.id];
          const priorAlerts = alertCounts[stablecoin.id] || 0;
          const cooldown = priorAlerts >= 1 ? REPEAT_COOLDOWN_MS : FIRST_COOLDOWN_MS;
          if (lastAlert && now - lastAlert < cooldown) {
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

      return { alerts, repeggedCoinIds };
    } catch (error) {
      if (axios.isAxiosError(error)) {
        logger.error("Failed to check stablecoin prices:", error.message);
      } else {
        logger.error("Unexpected error checking stablecoins:", error);
      }
      return { alerts: [], repeggedCoinIds: [] };
    }
  }
}

export const stablecoinMonitor = new StablecoinMonitor();

import * as dotenv from "dotenv";

dotenv.config();

const num = (key: string, fallback: number): number => {
  const v = parseFloat(process.env[key] ?? "");
  return Number.isFinite(v) ? v : fallback;
};

export const config = {
  logLevel: process.env.LOG_LEVEL || "info",
  crypto: {
    apiUrl: process.env.CRYPTO_API_URL || "https://api.coingecko.com/api/v3",
    apiKey: process.env.CRYPTO_API_KEY,
  },
  etherscan: {
    apiKey: process.env.ETHERSCAN_API_KEY,
  },
  openai: {
    apiKey: process.env.OPENAI_API_KEY || "",
    model: process.env.OPENAI_MODEL || "gpt-4o-mini",
  },
  mongodb: {
    uri: process.env.MONGODB_URI || "",
  },
  nansen: {
    enabled: process.env.NANSEN_ENRICHMENT_ENABLED === "true",
    cliPath: process.env.NANSEN_CLI_PATH || "nansen",
    timeoutMs: num("NANSEN_TIMEOUT_MS", 15000),
    enrichHighSignificanceOnly:
      process.env.NANSEN_HIGH_SIGNIFICANCE_ONLY !== "false",
  },
  // Price-move thresholds (%) used by surgeDetector
  surge: {
    positiveThreshold5Min: num("SURGE_POSITIVE_THRESHOLD_5MIN", 5),
    positiveThreshold1Hour: num("SURGE_POSITIVE_THRESHOLD_1HOUR", 10),
    positiveThreshold6Hour: num("SURGE_POSITIVE_THRESHOLD_6HOUR", 15),
    negativeThreshold5Min: num("SURGE_NEGATIVE_THRESHOLD_5MIN", -5),
    negativeThreshold1Hour: num("SURGE_NEGATIVE_THRESHOLD_1HOUR", -10),
    negativeThreshold6Hour: num("SURGE_NEGATIVE_THRESHOLD_6HOUR", -15),
  },
};

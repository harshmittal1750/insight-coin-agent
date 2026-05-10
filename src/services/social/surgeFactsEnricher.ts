import type { PriceData, SurgeDetection } from "../../types";
import { logger } from "../../utils/logger";
import { fundingRateService } from "../market-data/fundingRateService";
import { priceFetcher } from "../market-data";

/**
 * Build a verified `metrics` dict for a surge tweet. The polisher trusts
 * whatever we put here — so this enricher is paranoid about correctness:
 *
 *   • Only emits a field when the underlying value is confirmed by the source
 *     (CoinGecko / GeckoTerminal `PriceData`, or the funding-rate service).
 *   • Skips silently when data is missing — never substitutes a default.
 *   • Validates every number with `Number.isFinite` before emitting.
 *
 * INTENTIONALLY NOT EMITTED (would be hallucination risk):
 *   - "X× avg volume" — `surge.volumeIncrease` is a 1/1.5/2/3 bucket from
 *     volume/market_cap ratio, NOT a real historical multiple. Including it
 *     as "× avg" would be a lie.
 *   - "broke 30d high" / "ATH break" — no per-token historical OHLCV in the
 *     current pipeline; can't be verified.
 *   - "5m BTC change" — not exposed by the standard CoinGecko markets endpoint.
 */

interface BtcContext {
  fetched_at: number;
  pct_1h?: number;
  pct_24h?: number;
  pct_7d?: number;
}

let btcContextCache: BtcContext | null = null;
const BTC_CACHE_TTL_MS = 60_000; // 1 minute — surges fire in batches

function isSafeNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

async function getBtcContext(): Promise<BtcContext | null> {
  const now = Date.now();
  if (btcContextCache && now - btcContextCache.fetched_at < BTC_CACHE_TTL_MS) {
    return btcContextCache;
  }
  try {
    const result = await priceFetcher.fetchSpecificCoins(["bitcoin"]);
    const btc = result[0];
    if (!btc) return btcContextCache;
    const next: BtcContext = { fetched_at: now };
    if (isSafeNumber(btc.price_change_1h)) next.pct_1h = btc.price_change_1h;
    if (isSafeNumber(btc.price_change_24h)) next.pct_24h = btc.price_change_24h;
    if (isSafeNumber(btc.price_change_7d)) next.pct_7d = btc.price_change_7d;
    btcContextCache = next;
    return btcContextCache;
  } catch (err) {
    logger.warn(
      `[surge-facts] BTC fetch failed, using stale cache: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return btcContextCache;
  }
}

interface FundingFact {
  annualized_pct: number;
  venue: string;
}

async function getFundingFact(symbol: string): Promise<FundingFact | null> {
  try {
    const data = await fundingRateService.getFundingRates(symbol);
    if (!data || !data.sources?.length) return null;

    // Pick the source with the largest |annualized funding| — that's the
    // most newsworthy signal. Ignore sources without a parseable rate.
    let best: FundingFact | null = null;
    for (const s of data.sources) {
      if (!s.annualized_funding_rate) continue;
      try {
        const rate = fundingRateService.parseAnnualizedFundingRate(
          s.annualized_funding_rate
        );
        if (!Number.isFinite(rate)) continue;
        if (!best || Math.abs(rate) > Math.abs(best.annualized_pct)) {
          best = { annualized_pct: rate, venue: s.source };
        }
      } catch {
        continue;
      }
    }
    return best;
  } catch (err) {
    logger.warn(
      `[surge-facts] funding fetch failed for ${symbol}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}

function tokenAgeDays(token: PriceData): number | undefined {
  if (!token.pool_created_at) return undefined;
  const ms = Date.now() - new Date(token.pool_created_at).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.round(ms / 86_400_000);
}

export async function enrichSurgeFacts(
  surge: SurgeDetection
): Promise<Record<string, unknown>> {
  const t = surge.token;
  const facts: Record<string, unknown> = {};

  // --- Core size / price (direct from PriceData) ---
  if (isSafeNumber(t.current_price)) facts.price_usd = t.current_price;
  if (isSafeNumber(t.market_cap) && t.market_cap > 0) {
    facts.market_cap_usd = t.market_cap;
  }
  if (isSafeNumber(t.volume_24h) && t.volume_24h > 0) {
    facts.volume_24h_usd = t.volume_24h;
  }

  // --- Volume turnover (real ratio, NOT × avg volume) ---
  if (
    isSafeNumber(t.volume_24h) &&
    t.volume_24h > 0 &&
    isSafeNumber(t.market_cap) &&
    t.market_cap > 0
  ) {
    facts.volume_to_mcap_pct = +((t.volume_24h / t.market_cap) * 100).toFixed(1);
  }

  // --- Multi-timeframe price changes (only what's confirmed) ---
  if (isSafeNumber(t.price_change_5m)) facts.pct_5m = +t.price_change_5m.toFixed(2);
  if (isSafeNumber(t.price_change_1h)) facts.pct_1h = +t.price_change_1h.toFixed(2);
  if (isSafeNumber(t.price_change_6h)) facts.pct_6h = +t.price_change_6h.toFixed(2);
  if (isSafeNumber(t.price_change_24h)) facts.pct_24h = +t.price_change_24h.toFixed(2);
  if (isSafeNumber(t.price_change_7d)) facts.pct_7d = +t.price_change_7d.toFixed(2);

  // --- Surge metadata ---
  if (isSafeNumber(surge.surgePercentage)) {
    facts.surge_pct = +surge.surgePercentage.toFixed(2);
  }
  facts.surge_timeframe = surge.timeframe;
  facts.surge_direction = surge.direction;

  // --- Network (chain) ---
  if (typeof t.network === "string" && t.network.length > 0) {
    facts.network = t.network;
  }

  // --- Token age ---
  const ageDays = tokenAgeDays(t);
  if (typeof ageDays === "number") facts.token_age_days = ageDays;

  // --- Smart money (Nansen, only when present and not neutral) ---
  if (surge.smartMoney?.signal && surge.smartMoney.signal !== "neutral") {
    facts.smart_money_signal = surge.smartMoney.signal;
    if (
      typeof surge.smartMoney.summary === "string" &&
      surge.smartMoney.summary.length > 0 &&
      surge.smartMoney.summary.length <= 200
    ) {
      facts.smart_money_summary = surge.smartMoney.summary;
    }
  }

  // --- BTC market context (cached, best-effort) ---
  const btc = await getBtcContext();
  if (btc) {
    if (isSafeNumber(btc.pct_1h)) facts.btc_pct_1h = +btc.pct_1h.toFixed(2);
    if (isSafeNumber(btc.pct_24h)) facts.btc_pct_24h = +btc.pct_24h.toFixed(2);
  }

  // --- Funding rate (best-effort, null for tokens without perp listing) ---
  const funding = await getFundingFact(t.symbol);
  if (funding) {
    facts.funding_rate_annualized_pct = +funding.annualized_pct.toFixed(1);
    facts.funding_rate_venue = funding.venue;
  }

  return facts;
}

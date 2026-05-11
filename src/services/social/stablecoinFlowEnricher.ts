import axios, { AxiosError } from "axios";
import { logger } from "../../utils/logger";

/**
 * Enrich a stablecoin volume-spike event with supply-change context from
 * DefiLlama's free stablecoins API. Returns ONLY verified fields — never
 * extrapolated. Falls back to nothing on any failure.
 *
 * RATE-LIMIT STRATEGY (paranoid because DefiLlama's documented limits are
 * vague — "Standard tier"):
 *
 *   1. In-memory cache per symbol, TTL = 1 hour. Supply changes daily, so
 *      an hour of staleness is irrelevant to tweet quality.
 *   2. Stale-cache-fallback: if a fresh fetch fails AND we have any cached
 *      value (even >1h old, up to 24h), return the stale one rather than
 *      nothing. We log it as stale so it's visible in metrics.
 *   3. Per-host concurrency cap of 1 — surge batches don't pound DefiLlama
 *      with parallel requests.
 *   4. Short timeout (5s).
 *   5. Single retry on 429 / 5xx with 1s backoff, then fail-soft.
 *   6. No-data sentinel: if a stablecoin has no DefiLlama mapping, return {}
 *      immediately — no network call.
 */

const DEFI_LLAMA_BASE = "https://stablecoins.llama.fi";
const REQUEST_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 60 * 60 * 1_000; // 1 hour
const STALE_FALLBACK_MAX_AGE_MS = 24 * 60 * 60 * 1_000; // 24 hours
const RETRY_DELAY_MS = 1_000;

// Symbol → DefiLlama stablecoin ID. Verified via /stablecoins endpoint on
// 2026-05-05. Only the high-cap stablecoins worth tweeting about. If a
// symbol isn't here, we skip — better than guessing the wrong ID.
const DEFI_LLAMA_STABLECOIN_IDS: Readonly<Record<string, number>> = Object.freeze({
  USDT: 1,
  USDC: 2,
  DAI: 5,
  USDE: 146, // Ethena
  USDS: 209, // Sky Dollar (Maker rebrand)
  // FRAX, TUSD, PYUSD, etc. — add when verified
});

interface SupplyPoint {
  date: number; // unix seconds
  total_usd: number;
}

interface CacheEntry {
  fetched_at: number;
  // null = we tried, got no usable data, don't retry until TTL expires
  data: { current: SupplyPoint; prev24h: SupplyPoint } | null;
}

const cache = new Map<string, CacheEntry>();

// Naive per-host serializer — DefiLlama gets one outstanding request at a time.
let inflight: Promise<unknown> = Promise.resolve();
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = inflight.then(fn, fn);
  // Don't propagate errors into the chain — they're handled per-call.
  inflight = next.catch(() => undefined);
  return next;
}

async function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

interface ChartEntry {
  date: number | string;
  totalCirculatingUSD?: { peggedUSD?: number };
}

async function fetchSupplyChart(id: number): Promise<ChartEntry[]> {
  // The per-stablecoin chart endpoint returns daily snapshots.
  // We aggregate across all chains by passing no chain.
  const url = `${DEFI_LLAMA_BASE}/stablecoincharts/all?stablecoin=${id}`;
  const response = await axios.get<ChartEntry[]>(url, {
    timeout: REQUEST_TIMEOUT_MS,
    validateStatus: (status) => status === 200,
    headers: { Accept: "application/json" },
  });
  if (!Array.isArray(response.data)) {
    throw new Error("DefiLlama chart endpoint returned non-array body");
  }
  return response.data;
}

async function fetchSupplyChartWithRetry(id: number): Promise<ChartEntry[]> {
  try {
    return await fetchSupplyChart(id);
  } catch (err) {
    const status = err instanceof AxiosError ? err.response?.status : undefined;
    const retryable = status === 429 || (typeof status === "number" && status >= 500);
    if (!retryable) throw err;
    logger.warn(
      `[stablecoin-flow] DefiLlama ${status} on stablecoin=${id}, retrying in ${RETRY_DELAY_MS}ms`
    );
    await sleep(RETRY_DELAY_MS);
    return fetchSupplyChart(id);
  }
}

function pickRecentTwoPoints(
  chart: ChartEntry[]
): { current: SupplyPoint; prev24h: SupplyPoint } | null {
  if (chart.length < 2) return null;

  // Normalize + filter to entries we can use.
  const points: SupplyPoint[] = [];
  for (const e of chart) {
    const dateNum =
      typeof e.date === "number" ? e.date : Number.parseInt(String(e.date), 10);
    const total = e.totalCirculatingUSD?.peggedUSD;
    if (!Number.isFinite(dateNum) || typeof total !== "number" || !Number.isFinite(total)) {
      continue;
    }
    points.push({ date: dateNum, total_usd: total });
  }
  if (points.length < 2) return null;
  points.sort((a, b) => a.date - b.date);

  // The most recent entry, vs the one ~24h before it (closest preceding day).
  const current = points[points.length - 1]!;
  // Find the first entry with date <= current.date - 23h. (Use 23h margin so a
  // ~24h spacing always matches.)
  const targetDate = current.date - 23 * 3600;
  let prev: SupplyPoint | null = null;
  for (let i = points.length - 2; i >= 0; i--) {
    if (points[i]!.date <= targetDate) {
      prev = points[i]!;
      break;
    }
  }
  if (!prev) {
    // Fall back to the immediately-previous point if no 23h-old point exists.
    prev = points[points.length - 2]!;
  }
  return { current, prev24h: prev };
}

export interface StablecoinFlowFacts {
  supply_current_usd?: number;
  supply_prev_usd?: number;
  supply_change_usd?: number;
  supply_change_pct_24h?: number;
  supply_data_age_hours?: number;
  supply_source?: string;
  supply_cache_stale?: boolean;
}

/**
 * Get verified flow facts for a stablecoin volume spike. Returns {} if the
 * symbol isn't in our verified ID map, or if all fetches + stale-cache
 * fallback fail. Safe to call unconditionally — never throws.
 */
export async function enrichStablecoinFacts(
  symbol: string
): Promise<StablecoinFlowFacts> {
  const id = DEFI_LLAMA_STABLECOIN_IDS[symbol.toUpperCase()];
  if (typeof id !== "number") {
    logger.debug(`[stablecoin-flow] ${symbol}: no verified DefiLlama ID, skipping`);
    return {};
  }

  const cacheKey = String(id);
  const now = Date.now();
  const cached = cache.get(cacheKey);

  // Fresh cache hit — use it.
  if (cached && now - cached.fetched_at < CACHE_TTL_MS) {
    if (cached.data) {
      return buildFacts(cached.data, now - cached.fetched_at, false);
    }
    // We previously tried and got nothing; suppress re-tries within TTL.
    return {};
  }

  try {
    const chart = await serialized(() => fetchSupplyChartWithRetry(id));
    const picked = pickRecentTwoPoints(chart);
    cache.set(cacheKey, { fetched_at: now, data: picked });
    if (!picked) {
      logger.warn(`[stablecoin-flow] ${symbol}: chart had no usable points`);
      return {};
    }
    return buildFacts(picked, 0, false);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.warn(`[stablecoin-flow] ${symbol} fetch failed: ${msg}`);

    // Stale-cache fallback — better an hour-old supply than no signal.
    if (cached && cached.data && now - cached.fetched_at < STALE_FALLBACK_MAX_AGE_MS) {
      logger.info(
        `[stablecoin-flow] ${symbol}: using stale cache (age ${
          Math.round((now - cached.fetched_at) / 60_000)
        }m)`
      );
      return buildFacts(cached.data, now - cached.fetched_at, true);
    }
    return {};
  }
}

function buildFacts(
  data: { current: SupplyPoint; prev24h: SupplyPoint },
  cacheAgeMs: number,
  isStale: boolean
): StablecoinFlowFacts {
  const { current, prev24h } = data;
  const change = current.total_usd - prev24h.total_usd;
  if (!Number.isFinite(change)) return {};

  const pctChange =
    prev24h.total_usd > 0 ? (change / prev24h.total_usd) * 100 : 0;

  // Data freshness: the chart point is daily, so age = now - chart-point-time
  const dataAgeHours = Math.max(
    0,
    Math.round((Date.now() / 1000 - current.date) / 3600)
  );

  const facts: StablecoinFlowFacts = {
    supply_current_usd: Math.round(current.total_usd),
    supply_prev_usd: Math.round(prev24h.total_usd),
    supply_change_usd: Math.round(change),
    supply_change_pct_24h: +pctChange.toFixed(2),
    supply_data_age_hours: dataAgeHours,
    supply_source: "defillama",
  };
  if (isStale) facts.supply_cache_stale = true;
  void cacheAgeMs; // reserved for future logging; not surfaced to polisher
  return facts;
}

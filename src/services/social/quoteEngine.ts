import axios from "axios";
import { TwitterApi } from "twitter-api-v2";
import { config } from "../../config";
import { logger } from "../../utils/logger";
import { databaseService } from "../database";
import {
  QuoteActivityModel,
  QuoteCursorModel,
} from "../database/models";
import { generateQuoteTweet } from "./rareEventPolisher";
import { fundingRateService } from "../market-data/fundingRateService";

/**
 * Quote-tweet engine. Attaches our hard data to viral crypto tweets to ride
 * their reach (a quote inherits the source tweet's engagement graph, bypassing
 * the out-of-network penalty in the X ranker).
 *
 * THE ENTIRE DESIGN IS ANTI-BAN. X suspends for spammy automation, so every
 * gate below exists to keep behavior indistinguishable from a careful human:
 *
 *   - Curated source allowlist (never quote randoms)
 *   - Hard daily + global-min-gap caps (≤5/day, ≥90m apart, with jitter)
 *   - Per-account cooldown (never hit the same account >1×/24h)
 *   - Source must be recent-but-not-instant (3–45m old — not bot-fast)
 *   - Source must already have traction (≥ min likes) — we add to real convos
 *   - Value gate: we MUST have a real number to add, or we skip
 *   - Quality gate: polisher must pass strict Bier validators (no cringe)
 *   - Quiet-hours skip, circuit-breaker aware, dedup, dry-run default
 *
 * Default DRY_RUN=true: it logs exactly what it WOULD post so you can audit
 * quality for a few days before letting it post for real.
 */

const CURSOR_KEY = "default";

// ─── Config (env-overridable) ───────────────────────────────────────────────

function envNum(key: string, dflt: number): number {
  const v = parseFloat(process.env[key] || "");
  return Number.isFinite(v) ? v : dflt;
}
function envBool(key: string, dflt: boolean): boolean {
  const v = process.env[key];
  if (v === undefined) return dflt;
  return v === "true";
}

interface QuoteConfig {
  enabled: boolean;
  dryRun: boolean;
  sourceHandles: string[];        // lowercased, no @
  maxPerDay: number;
  minGapMinutes: number;          // global min gap between quotes
  perAccountCooldownHours: number;
  minSourceAgeMin: number;
  maxSourceAgeMin: number;
  minSourceLikes: number;
  quietHoursUtc: Set<number>;     // hours (UTC) to never post in
  maxReadsPerDay: number;         // cost guard
  attachChart: boolean;
}

// A conservative default allowlist of high-signal crypto accounts. EDIT via
// QUOTE_SOURCE_HANDLES (comma-separated, no @). These are public figures whose
// posts frequently warrant a data footnote.
const DEFAULT_SOURCE_HANDLES = [
  "KobeissiLetter",
  "WatcherGuru",
  "Cointelegraph",
  "tier10k",
  "DeItaone",
];

function loadConfig(): QuoteConfig {
  const handles = (process.env.QUOTE_SOURCE_HANDLES || DEFAULT_SOURCE_HANDLES.join(","))
    .split(",")
    .map((h) => h.trim().replace(/^@/, "").toLowerCase())
    .filter(Boolean);

  const quietRaw = process.env.QUOTE_QUIET_HOURS_UTC || "1,2,3,4,5"; // dead hours
  const quietHours = new Set(
    quietRaw
      .split(",")
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 23)
  );

  return {
    enabled: envBool("QUOTE_ENGINE_ENABLED", false), // OFF until explicitly enabled
    dryRun: envBool("QUOTE_DRY_RUN", true),           // DRY-RUN by default
    sourceHandles: handles,
    maxPerDay: envNum("QUOTE_MAX_PER_DAY", 5),
    minGapMinutes: envNum("QUOTE_MIN_GAP_MINUTES", 90),
    perAccountCooldownHours: envNum("QUOTE_PER_ACCOUNT_COOLDOWN_HOURS", 24),
    minSourceAgeMin: envNum("QUOTE_MIN_SOURCE_AGE_MIN", 3),
    maxSourceAgeMin: envNum("QUOTE_MAX_SOURCE_AGE_MIN", 45),
    minSourceLikes: envNum("QUOTE_MIN_SOURCE_LIKES", 25),
    quietHoursUtc: quietHours,
    maxReadsPerDay: envNum("QUOTE_MAX_READS_PER_DAY", 200),
    attachChart: envBool("QUOTE_ATTACH_CHART", true),
  };
}

// ─── Twitter client ─────────────────────────────────────────────────────────

let cachedClient: TwitterApi | null = null;
function getClient(): TwitterApi {
  if (cachedClient) return cachedClient;
  cachedClient = new TwitterApi({
    appKey: config.twitter.consumerKey,
    appSecret: config.twitter.consumerSecret,
    accessToken: config.twitter.accessToken,
    accessSecret: config.twitter.accessSecret,
  });
  return cachedClient;
}

// ─── Source spam filter ─────────────────────────────────────────────────────

const SOURCE_SPAM_RE =
  /(giveaway|airdrop is live|claim now|free \$|1000x|guaranteed|join (my|the) (channel|group|telegram)|dm me|pump|presale)/i;

function looksSpammy(text: string): boolean {
  if (SOURCE_SPAM_RE.test(text)) return true;
  // Excessive cashtags = list spam, not a thesis worth annotating
  const cashtags = text.match(/\$[A-Za-z]{2,10}\b/g) ?? [];
  if (cashtags.length > 4) return true;
  // Excessive emoji
  const emoji = text.match(/\p{Extended_Pictographic}/gu) ?? [];
  if (emoji.length > 6) return true;
  return false;
}

function extractCashtags(text: string): string[] {
  const matches = text.match(/\$([A-Za-z]{2,10})\b/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const sym = m.slice(1).toUpperCase();
    if (!seen.has(sym)) {
      seen.add(sym);
      out.push(sym);
    }
  }
  return out;
}

// ─── Value gate: do we have real, fresh data on this symbol? ─────────────────

interface BinanceTicker {
  lastPrice: number;
  priceChangePercent: number;
  quoteVolume: number; // 24h volume in quote (USDT) terms
}

async function fetchBinance24h(symbol: string): Promise<BinanceTicker | null> {
  try {
    const resp = await axios.get("https://api.binance.com/api/v3/ticker/24hr", {
      params: { symbol: `${symbol}USDT` },
      timeout: 8000,
      validateStatus: (s) => s === 200,
    });
    const d = resp.data;
    const lastPrice = parseFloat(d.lastPrice);
    const priceChangePercent = parseFloat(d.priceChangePercent);
    const quoteVolume = parseFloat(d.quoteVolume);
    if (![lastPrice, priceChangePercent, quoteVolume].every(Number.isFinite)) {
      return null;
    }
    return { lastPrice, priceChangePercent, quoteVolume };
  } catch {
    return null; // no Binance pair → not a liquid token → we skip (good)
  }
}

interface QuoteFactsResult {
  symbol: string;
  metrics: Record<string, unknown>;
}

/**
 * Build verified facts for a symbol, or null if we have nothing real to add.
 * Only liquid, Binance-listed tokens pass — which also keeps us away from
 * quoting about scam tokens.
 */
async function buildFactsForSymbol(symbol: string): Promise<QuoteFactsResult | null> {
  const ticker = await fetchBinance24h(symbol);
  if (!ticker) return null;

  const metrics: Record<string, unknown> = {
    price_usd: ticker.lastPrice,
    price_change_24h: +ticker.priceChangePercent.toFixed(2),
    volume_24h_usd: Math.round(ticker.quoteVolume),
  };

  // Funding (best-effort; only adds when the token has a perp listing)
  try {
    const funding = await fundingRateService.getFundingRates(symbol);
    if (funding?.sources?.length) {
      let best: number | null = null;
      for (const s of funding.sources) {
        if (!s.annualized_funding_rate) continue;
        try {
          const rate = fundingRateService.parseAnnualizedFundingRate(
            s.annualized_funding_rate
          );
          if (Number.isFinite(rate) && (best === null || Math.abs(rate) > Math.abs(best))) {
            best = rate;
          }
        } catch {
          /* ignore unparseable */
        }
      }
      if (best !== null) metrics.funding_annualized_pct = +best.toFixed(1);
    }
  } catch {
    /* funding is optional */
  }

  // Require at least a meaningful move OR notable funding to be worth quoting.
  const movePct = Math.abs(ticker.priceChangePercent);
  const funding = metrics.funding_annualized_pct as number | undefined;
  const worthwhile =
    movePct >= 3 || (funding !== undefined && Math.abs(funding) >= 50);
  if (!worthwhile) return null;

  return { symbol, metrics };
}

// ─── Cursor + activity helpers ───────────────────────────────────────────────

async function getSinceId(): Promise<string | undefined> {
  if (!databaseService.isDbConnected()) return undefined;
  const doc = await QuoteCursorModel.findOne({ key: CURSOR_KEY }).lean();
  return doc?.sinceId;
}
async function setSinceId(sinceId: string): Promise<void> {
  if (!databaseService.isDbConnected()) return;
  await QuoteCursorModel.updateOne(
    { key: CURSOR_KEY },
    { $set: { sinceId } },
    { upsert: true }
  );
}

async function quotesLast24h(): Promise<number> {
  if (!databaseService.isDbConnected()) return 0;
  const since = new Date(Date.now() - 24 * 3600_000);
  return QuoteActivityModel.countDocuments({
    dryRun: false,
    quotedAt: { $gte: since },
  });
}

async function lastQuoteAt(): Promise<Date | null> {
  if (!databaseService.isDbConnected()) return null;
  const doc = await QuoteActivityModel.findOne({ dryRun: false })
    .sort({ quotedAt: -1 })
    .lean();
  return doc ? new Date(doc.quotedAt) : null;
}

async function accountInCooldown(authorId: string, hours: number): Promise<boolean> {
  if (!databaseService.isDbConnected()) return false;
  const since = new Date(Date.now() - hours * 3600_000);
  const doc = await QuoteActivityModel.findOne({
    sourceAuthorId: authorId,
    quotedAt: { $gte: since },
  }).lean();
  return !!doc;
}

async function alreadyQuoted(sourceTweetId: string): Promise<boolean> {
  if (!databaseService.isDbConnected()) return false;
  const doc = await QuoteActivityModel.findOne({ sourceTweetId }).lean();
  return !!doc;
}

// ─── Source fetch ────────────────────────────────────────────────────────────

interface SourceTweet {
  id: string;
  text: string;
  authorId: string;
  authorHandle: string;
  createdAt: string;
  likes: number;
}

async function fetchCandidateTweets(cfg: QuoteConfig): Promise<SourceTweet[]> {
  const client = getClient();

  // Build an OR query of the source handles. Recent search caps at 512 chars.
  const fromClause = cfg.sourceHandles.map((h) => `from:${h}`).join(" OR ");
  const query = `(${fromClause}) has:cashtags -is:retweet -is:reply lang:en`;
  if (query.length > 512) {
    logger.warn(
      `[quote] query is ${query.length} chars (>512) — trim QUOTE_SOURCE_HANDLES`
    );
  }

  const sinceId = await getSinceId();
  const startTime = new Date(
    Date.now() - cfg.maxSourceAgeMin * 60_000
  ).toISOString();

  const params: Record<string, string | number> = {
    query: query.slice(0, 512),
    max_results: 25,
    "tweet.fields": "public_metrics,created_at,author_id",
    expansions: "author_id",
    "user.fields": "username",
  };
  if (sinceId) params.since_id = sinceId;
  else params.start_time = startTime;

  let resp: any;
  try {
    resp = await (client.v2 as any).get("tweets/search/recent", params);
  } catch (err) {
    logger.warn(
      `[quote] recent search failed: ${err instanceof Error ? err.message : err}`
    );
    return [];
  }

  const tweets = Array.isArray(resp?.data) ? resp.data : [];
  const users: Record<string, string> = {};
  for (const u of resp?.includes?.users ?? []) users[u.id] = u.username;

  // Advance the cursor to the newest id we saw (search returns newest first).
  if (resp?.meta?.newest_id) await setSinceId(resp.meta.newest_id);

  const out: SourceTweet[] = [];
  for (const t of tweets) {
    out.push({
      id: t.id,
      text: t.text ?? "",
      authorId: t.author_id ?? "",
      authorHandle: (users[t.author_id] ?? "").toLowerCase(),
      createdAt: t.created_at ?? new Date().toISOString(),
      likes: t.public_metrics?.like_count ?? 0,
    });
  }
  return out;
}

// ─── Main scan ───────────────────────────────────────────────────────────────

export interface QuoteScanResult {
  scanned: number;
  eligible: number;
  posted: number;
  dryRun: boolean;
  reason?: string;
}

export async function runQuoteScan(): Promise<QuoteScanResult> {
  const cfg = loadConfig();
  const base: QuoteScanResult = {
    scanned: 0,
    eligible: 0,
    posted: 0,
    dryRun: cfg.dryRun,
  };

  if (!cfg.enabled) return { ...base, reason: "disabled" };
  if (cfg.sourceHandles.length === 0) return { ...base, reason: "no source handles" };

  // Circuit breaker (shared with the rest of the posting paths)
  const { twitterCircuitBreaker } = await import("./twitterBot");
  if (twitterCircuitBreaker.isOpen()) {
    return { ...base, reason: "circuit open" };
  }

  // Quiet hours
  const hourUtc = new Date().getUTCHours();
  if (cfg.quietHoursUtc.has(hourUtc)) {
    return { ...base, reason: `quiet hour ${hourUtc} UTC` };
  }

  // Daily cap
  const today = await quotesLast24h();
  if (today >= cfg.maxPerDay) {
    return { ...base, reason: `daily cap (${today}/${cfg.maxPerDay})` };
  }

  // Global min-gap (with ±20% jitter so timing isn't robotic)
  const last = await lastQuoteAt();
  if (last) {
    const jitterFactor = 0.8 + Math.random() * 0.4;
    const requiredGapMs = cfg.minGapMinutes * 60_000 * jitterFactor;
    const sinceLast = Date.now() - last.getTime();
    if (sinceLast < requiredGapMs) {
      return {
        ...base,
        reason: `min-gap (${Math.round(sinceLast / 60_000)}m < ~${cfg.minGapMinutes}m)`,
      };
    }
  }

  // Fetch new source tweets
  const candidates = await fetchCandidateTweets(cfg);
  base.scanned = candidates.length;
  if (candidates.length === 0) return { ...base, reason: "no new source tweets" };

  // Rank by source engagement (attach to tweets with real traction)
  candidates.sort((a, b) => b.likes - a.likes);

  const now = Date.now();
  for (const c of candidates) {
    // ── Gate: allowlist ──
    if (!cfg.sourceHandles.includes(c.authorHandle)) continue;
    // ── Gate: dedup ──
    if (await alreadyQuoted(c.id)) continue;
    // ── Gate: spam-looking source ──
    if (looksSpammy(c.text)) continue;
    // ── Gate: source age window ──
    const ageMin = (now - new Date(c.createdAt).getTime()) / 60_000;
    if (ageMin < cfg.minSourceAgeMin || ageMin > cfg.maxSourceAgeMin) continue;
    // ── Gate: source traction ──
    if (c.likes < cfg.minSourceLikes) continue;
    // ── Gate: per-account cooldown ──
    if (await accountInCooldown(c.authorId, cfg.perAccountCooldownHours)) continue;

    // ── Value gate: do we have real data on a token it mentions? ──
    const cashtags = extractCashtags(c.text);
    let facts: QuoteFactsResult | null = null;
    for (const sym of cashtags) {
      facts = await buildFactsForSymbol(sym);
      if (facts) break;
    }
    if (!facts) continue;

    base.eligible++;

    // ── Quality gate: polisher must produce a clean, additive quote ──
    const quoteText = await generateQuoteTweet(c.text, {
      asset: facts.symbol,
      metrics: facts.metrics,
    });
    if (!quoteText) {
      logger.info(`[quote] no valid quote for $${facts.symbol} on ${c.id} — skip`);
      continue;
    }

    // Optional chart
    let mediaIds: string[] | undefined;
    if (cfg.attachChart) {
      try {
        const { generateChartImage } = await import("../chartGenerator");
        const handle = process.env.TWITTER_HANDLE?.replace(/^@?/, "@");
        const buf = await generateChartImage(
          facts.symbol,
          360,
          handle ? { watermark: handle } : {}
        );
        if (buf) {
          const id = await getClient().v1.uploadMedia(buf, { mimeType: "image/png" });
          mediaIds = [id];
        }
      } catch (err) {
        logger.warn(`[quote] chart attach failed (posting without): ${err}`);
      }
    }

    // ── Post (or dry-run) ──
    if (cfg.dryRun) {
      logger.info(
        `[quote] 🟡 DRY-RUN would quote @${c.authorHandle} (${c.likes} likes, ${Math.round(ageMin)}m old) ` +
          `re $${facts.symbol}:\n  THEIR: ${c.text.slice(0, 120)}\n  OURS:  ${quoteText}`
      );
      await recordQuote(c, facts.symbol, quoteText, undefined, true);
      base.posted++; // counts as an action for this run
      return base; // one per run, even in dry-run
    }

    try {
      const tweetOpts: any = {
        text: quoteText.slice(0, 280),
        quote_tweet_id: c.id,
      };
      if (mediaIds?.length) tweetOpts.media = { media_ids: mediaIds };
      const result = await getClient().v2.tweet(tweetOpts);
      const ourId = result.data?.id;
      if (!ourId) {
        logger.warn(`[quote] no id returned quoting ${c.id}`);
        continue;
      }
      await recordQuote(c, facts.symbol, quoteText, ourId, false);
      logger.info(
        `[quote] ✅ quoted @${c.authorHandle} re $${facts.symbol} → ${ourId}`
      );
      base.posted++;
      return base; // strictly one quote per run
    } catch (err) {
      // Reuse the circuit breaker on auth-class errors
      const { twitterCircuitBreaker: cb } = await import("./twitterBot");
      const code = (err as any)?.code;
      if (code === 401 || code === 402 || code === 403) {
        cb.open(`HTTP ${code} on quote-tweet`);
      }
      logger.warn(
        `[quote] post failed for ${c.id}: ${err instanceof Error ? err.message : err}`
      );
      continue;
    }
  }

  return base;
}

async function recordQuote(
  source: SourceTweet,
  symbol: string,
  quoteText: string,
  ourTweetId: string | undefined,
  dryRun: boolean
): Promise<void> {
  if (!databaseService.isDbConnected()) return;
  try {
    await QuoteActivityModel.create({
      sourceTweetId: source.id,
      sourceAuthorId: source.authorId,
      sourceAuthorHandle: source.authorHandle,
      sourceText: source.text.slice(0, 500),
      symbol,
      quoteText,
      ourTweetId,
      dryRun,
      quotedAt: new Date(),
    });
  } catch (err) {
    logger.warn(`[quote] failed to record activity: ${err}`);
  }
}

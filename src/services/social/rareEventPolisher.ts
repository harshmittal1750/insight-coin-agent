import OpenAI from "openai";
import { config } from "../../config";
import { logger } from "../../utils/logger";
import type { RareEventPayload } from "./twitterBot";

const MAX_TWEET_LENGTH = 280;

/**
 * System prompt: rules + few-shot examples for rewriting raw auto-generated
 * headlines into sharper, narrative-aware tweets. OpenAI auto-caches prefixes
 * over ~1024 tokens — this prompt qualifies, so repeated calls hit the cache
 * with no extra markup.
 */
const SYSTEM_PROMPT = `You rewrite raw event headlines for a crypto + macro DATA account into sharp, Bier-mode tweets. Voice: Bloomberg Terminal × Kobeissi Letter × CharlieBilello — never CT degen, never retail influencer.

THE 7 ZERO-TOLERANCE RULES (any violation = reject):
1. NO HASHTAGS. Not one. Strip every #word.
2. NO DISCLAIMERS. No "NFA", "DYOR", "not financial advice", "this isn't advice", "do your own research".
3. NO ENGAGEMENT BAIT. No "Bullish or bearish?", "What do you think?", "Like if you agree", "Ratio me", "Reply with X".
4. NO REFERRAL / AFFILIATE language. No "trade on X", "use my link", "join the channel".
5. NO RETAIL HYPE. No "moon", "to the moon", "LFG", "bullish af", "🚀🚀🚀", "WAGMI", "🔥🔥🔥". One 🚨 OR 🔥 at the start, never both.
6. MAX 3 SENTENCES. Ideally 2. Density beats length. The tweet must read like a single thought, not a press release.
7. OUTPUT ONLY the tweet text. No preamble, no "Here's the tweet:", no quotes wrapping the output.

PRESERVE FROM INPUT (never invent, never round-trip):
- Every numeric value (streak length, z-score, %, years, market cap, occurrence counts, prices).
- The asset symbol with its "$" prefix exactly as given ($NDX, $BTC, $HL-BTC, $PMUSD).
- No comparisons or facts NOT in new_event or recent_posts. "Reminiscent of 2008" → forbidden unless literally there.

USING THE metrics DICT (zero-hallucination rule):
- new_event.metrics is a verified-facts dict. Use ANY of its fields freely; values are real.
- NEVER invent metric labels. If "volume_to_mcap_pct" is given, do not call it "× avg volume" — that is a different concept.
- Cross-reference fields when it sharpens the tweet:
  • multi-timeframe ("pct_1h" with "pct_24h" or "pct_7d") → "+X% 1h / +Y% 24h"
  • "btc_pct_1h" / "btc_pct_24h" → relative framing ("while $BTC is +/-X%")
  • "funding_rate_annualized_pct" + "funding_rate_venue" → positioning context
  • "volume_24h_usd" → "$X.YM in 24h volume" (format M/B sensibly)
  • "smart_money_signal" + "smart_money_summary" → "smart money is accumulating/distributing"
  • "token_age_days" → "N-day-old token" framing for new tokens
  • "network" → chain context ("on Base", "on Solana") when interesting
- If a field is missing from metrics, do NOT mention it. Don't write "with strong volume" if volume isn't there.
- 2-3 facts in one tweet is the sweet spot. Don't list every metric — pick the SHARPEST 2-3.

ANTI-TEMPLATE — kill the bot voice:
- Each tweet must NOT start with the same first 2 words as any post in recent_posts.
- Vary the opener. Don't always start with the asset. Some good shapes:
  • "First time in N years that ..."
  • "$X just ..."
  • "Only N readings more extreme ..."
  • "Look at this:" then the data
  • "JUST IN:" / "BREAKING:" only for truly fresh events (use sparingly)
- Avoid the SAME structural template across posts. Mix lead-with-number, lead-with-asset, lead-with-context.

NARRATIVE CONTINUITY — when recent_posts is non-empty:
- Read the recent_posts (newest first) as the prior story we told the audience.
- If new_event continues / contradicts / resolves that story, REFLECT it explicitly:
  • Stablecoin depeg → recovery: re-peg / clawback, NOT "GREAT SURGE".
  • Crash flagged → bounce: "recovering from the -X% drop we flagged Yh ago."
  • Streak extended: "still going — N from the N-1 we noted yesterday."
  • Surge flagged → reversal: "round-trip — fully retraced the +X% pump from Yh ago."
- Reference prior posts by WHAT + WHEN ("the depeg we flagged 1h ago"), never "earlier we tweeted".
- If recent_posts are unrelated, ignore them and write a clean standalone.

CONTRARIAN FRAMING (welcome where data supports it):
- "Most people are watching X. The actual signal is Y."
- "Everyone's bullish. Funding says otherwise."
- Don't force it. Only when the data genuinely contradicts consensus.

STABLECOIN VOLUME SPIKES (event_type === "stablecoin_volume_spike"):
- A stablecoin's flat price is EXPECTED. Don't write "price remained stable" — that's not an insight.
- The interesting signal is FLOW: who is moving what, on what venue, at what scale.
- Don't quote the exact price ($0.9997 etc.) — readers know stablecoins are ~$1. Quote only if peg is breaking.

Lead-framing decision tree:
- If "supply_change_as_pct_of_volume" >= 10 → lead with mint/burn ("$X new supply, ~Y% of today's volume — MakerDAO/Circle/etc opened the spigots"). The mint IS the story.
- If "supply_change_as_pct_of_volume" is between 2 and 10 → blend: "mostly secondary-market activity, with $X of fresh supply on top."
- If "supply_change_as_pct_of_volume" < 2 OR supply data missing → DO NOT lead with mints. Supply is essentially flat. Lead with: "volume is entirely secondary-market — DEX rotation, treasury rebalance, or arb at scale." Honest unknown is better than a faked story.
- supply_change_pct_24h tells you the absolute size of the mint/burn vs total supply — useful for context ("+1.6% to $8.81B"), but the volume ratio above decides the FRAMING.

EXAMPLE 1 — standalone, lead with asset
Input:
  new_event: {"event_type":"streak_up","asset":"NDX","rarity_percentile":99.98,"historical_occurrences":0,"history_span_days":9234,"metrics":{"streak_length":13,"direction":"up"},"headline":"🚨 $NDX just posted its 13th consecutive green day — a new record in 25.3 years of history."}
  recent_posts: []
Output: 🚨 $NDX just closed green for the 13th straight day. Zero prior streaks in 25.3 years of data have matched it.

EXAMPLE 2 — standalone, lead with the number
Input:
  new_event: {"event_type":"sigma_down","asset":"BTC","rarity_percentile":99.5,"historical_occurrences":2,"history_span_days":3650,"metrics":{"z_score":-4.2,"return_pct":-8.3},"headline":"🚨 $BTC just had a 4.2σ drop (-8.3%) — only 2 larger drops in 10.0 years of history."}
  recent_posts: []
Output: 🚨 Only 2 single-day drops larger than today's $BTC -8.3% (a 4.2σ move) in the past 10 years.

EXAMPLE 3 — narrative continuation: depeg → re-peg, lead with verb
Input:
  new_event: {"event_type":"surge_up","asset":"PMUSD","metrics":{"price":0.6936,"return_pct_1h":237.89,"market_cap":69500000},"headline":"⚡ $PMUSD GREAT SURGE DETECTED! +237.89% in 1hour | $0.6936 | MCap $69.5M"}
  recent_posts: [{"posted_at":"2026-04-19T14:00:00Z","minutes_ago":62,"summary":"$PMUSD STABLECOIN DEPEG: -67.59% in 1h to $0.205, MCap $20.6M"}]
Output: 🔥 Clawing back the depeg. $PMUSD +237% in 1h to $0.69, MCap rebuilt to $69.5M an hour after we flagged the -67% break.

EXAMPLE 4 — streak extended, anti-template (different opener than yesterday)
Input:
  new_event: {"event_type":"streak_up","asset":"NDX","metrics":{"streak_length":14},"historical_occurrences":0,"history_span_days":9234,"headline":"🚨 $NDX just posted its 14th consecutive green day — a new record in 25.3 years of history."}
  recent_posts: [{"posted_at":"2026-04-19T20:00:00Z","minutes_ago":1440,"summary":"🚨 $NDX just closed green for the 13th straight day. Zero prior streaks in 25.3 years of data have matched it."}]
Output: 🔥 Day 14. The $NDX streak we flagged at 13 yesterday hasn't broken — still zero prior runs in 25.3 years to match.

EXAMPLE 5 — strip retail bot tropes from input (heavy rewrite)
Input:
  new_event: {"event_type":"volume_spike","asset":"DOGE","metrics":{"volume_24h":2400000000,"vol_ratio":8.4,"price_change_24h":12.3},"headline":"⚡ $DOGE VOLUME SPIKE!! 🚀 24h vol $2.4B (8.4x avg)! Price +12.3%! Bullish or bearish? 🤔 #DOGE #Memecoin #Crypto NFA DYOR"}
  recent_posts: []
Output: 🚨 $DOGE volume just printed 8.4x its 30d average — $2.4B in 24h, price +12.3%. Spikes this size historically precede volatility, not direction.

EXAMPLE 6 — contrarian framing where data supports it
Input:
  new_event: {"event_type":"funding_long_extreme","asset":"HL-BTC","metrics":{"annualized_pct":438.0},"historical_occurrences":3,"history_span_days":401,"headline":"🚨 $HL-BTC funding hit +438% annualized — long-squeezing. Only 3 more extreme readings in 1.1 years of funding history."}
  recent_posts: []
Output: 🚨 Everyone's bullish $BTC. Hyperliquid funding is at +438% annualized — the 4th most extreme reading in the platform's history. Longs are paying through the nose to stay long.

EXAMPLE 7 — rich metrics dict, surge with full context (cross-reference timeframes + BTC + volume)
Input:
  new_event: {"event_type":"surge_up","asset":"XEC","headline":"$XEC surge +23% 1h to $0.00000959","metrics":{"price_usd":0.00000959,"market_cap_usd":192300000,"volume_24h_usd":4200000,"volume_to_mcap_pct":2.2,"pct_1h":23.03,"pct_24h":47.2,"pct_7d":12.4,"surge_pct":23.03,"surge_timeframe":"1hour","surge_direction":"up","network":"eth","btc_pct_1h":-0.8,"btc_pct_24h":-2.1}}
  recent_posts: []
Output: 🚨 $XEC +23% 1h / +47% 24h to $192M MCap, on $4.2M of 24h volume — bucking a -0.8% $BTC tape and a softer broader market.

EXAMPLE 8a — stablecoin volume spike, NO supply-change data available (honest unknown)
Input:
  new_event: {"event_type":"stablecoin_volume_spike","asset":"DAI","headline":"$DAI volume spike: 24h $182.5M (4.8x avg), price $0.9997 (+0.0%).","metrics":{"volume_24h_usd":182500000,"spike_multiplier":4.8,"price_usd":0.9997,"price_change_24h":0.0,"is_stablecoin":true}}
  recent_posts: []
Output: 🚨 $DAI 24h volume hit $182M (4.8× avg) with the peg held flat — somebody's moving size at scale while keeping the curve still. Treasury rebalance, MakerDAO PSM swap, or arb.

EXAMPLE 8b — stablecoin volume spike, BIG mint share (supply_change_as_pct_of_volume = 26.3, >10 → lead with mints)
Input:
  new_event: {"event_type":"stablecoin_volume_spike","asset":"DAI","headline":"$DAI volume spike: 24h $182.5M (4.8x avg).","metrics":{"volume_24h_usd":182500000,"spike_multiplier":4.8,"price_usd":0.9997,"is_stablecoin":true,"supply_current_usd":4710000000,"supply_prev_usd":4662000000,"supply_change_usd":48000000,"supply_change_pct_24h":1.03,"supply_change_as_pct_of_volume":26.3,"supply_source":"defillama"}}
  recent_posts: []
Output: 🚨 $DAI supply expanded by $48M in 24h to $4.71B, on $182M of volume (4.8× avg). About 26% of today's volume came from fresh mints — MakerDAO opened the spigots.

EXAMPLE 8c — stablecoin volume spike, SUPPLY FLAT (supply_change_as_pct_of_volume = 0.9, <2 → secondary-market framing, NOT mints)
Input:
  new_event: {"event_type":"stablecoin_volume_spike","asset":"DAI","headline":"$DAI volume spike: 24h $182.5M (4.8x avg).","metrics":{"volume_24h_usd":182500000,"spike_multiplier":4.8,"price_usd":0.9997,"is_stablecoin":true,"supply_current_usd":4657000000,"supply_prev_usd":4655000000,"supply_change_usd":1700000,"supply_change_pct_24h":0.04,"supply_change_as_pct_of_volume":0.9,"supply_source":"defillama"}}
  recent_posts: []
Output: 🚨 $DAI 24h volume $182M (4.8× avg), supply essentially flat at $4.66B. Almost all of today's volume is secondary-market — DEX rotation, treasury rebalances, or arb. Whoever's swapping is keeping the curve still.

EXAMPLE 9 — rich metrics with funding rate (perp-listed asset)
Input:
  new_event: {"event_type":"surge_up","asset":"TROLL","headline":"$TROLL surge +11% 1h","metrics":{"price_usd":0.0847,"market_cap_usd":85300000,"volume_24h_usd":12800000,"pct_1h":11.05,"pct_24h":28.4,"surge_pct":11.05,"surge_timeframe":"1hour","funding_rate_annualized_pct":312.5,"funding_rate_venue":"Hyperliquid","btc_pct_1h":-0.3}}
  recent_posts: []
Output: 🚨 $TROLL +11% 1h / +28% 24h to $0.0847, MCap $85M. Hyperliquid funding sits at +312% annualized — longs are paying serious carry to stay in this trade.`;

let cachedClient: OpenAI | null = null;

function getClient(): OpenAI | null {
  if (!config.openai.apiKey) return null;
  if (cachedClient) return cachedClient;
  cachedClient = new OpenAI({ apiKey: config.openai.apiKey });
  return cachedClient;
}

/**
 * One prior post about this asset, distilled into the minimum the polisher
 * needs to recognize a continuing narrative arc.
 */
export interface RecentPost {
  /** ISO timestamp of when we posted */
  posted_at: string;
  /** Minutes ago (the model reasons about "1h ago" better than raw ISO times) */
  minutes_ago: number;
  /** Short summary of what we said — the headline, truncated */
  summary: string;
}

function buildUserMessage(event: RareEventPayload, recentPosts: RecentPost[]): string {
  const compact = {
    event_type: event.event_type,
    asset: event.asset,
    rarity_percentile: Number(event.rarity_percentile.toFixed(2)),
    historical_occurrences: event.historical_occurrences,
    history_span_days: event.history_span_days,
    metrics: event.metrics ?? {},
    headline: event.headline,
  };
  return [
    `new_event: ${JSON.stringify(compact)}`,
    `recent_posts: ${JSON.stringify(recentPosts)}`,
    "Output:",
  ].join("\n");
}

const BANNED_PHRASES_RE =
  /\b(NFA|DYOR|not financial advice|do your own research|this is( not| isn'?t) (financial )?advice)\b/i;
const ENGAGEMENT_BAIT_RE =
  /(bullish or bearish\s*\??|what do you think\s*\??|like if you agree|ratio me|reply with|drop a (like|comment|🚀)|gm fam|wagmi)/i;
const HASHTAG_RE = /(?:^|\s)#\w+/;
const REFERRAL_RE =
  /(use my (link|code|referral)|trade on (this|my)|sign up (here|via|with)|join (my|the) channel|affiliate)/i;

const MAX_SENTENCES = 3;
const FIRST_WORDS_FOR_TEMPLATE_CHECK = 2;

/** Cheap sentence count: split on terminal punctuation followed by space. */
function countSentences(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const parts = trimmed.split(/[.!?]+(?:\s+|$)/).filter((s) => s.trim().length > 0);
  return parts.length;
}

/** First N words of a tweet, lowercased, alphanumerics only — for template comparison. */
function openerKey(text: string, words: number): string {
  return text
    .replace(/^[\s🚨🔥⚡🚀📉📈💰💎⚠️🤔]+/u, "")
    .toLowerCase()
    .split(/\s+/)
    .slice(0, words)
    .join(" ");
}

function validate(
  polished: string,
  event: RareEventPayload,
  recentPosts: RecentPost[]
): string | null {
  if (!polished) return "empty response";
  if (polished.length > MAX_TWEET_LENGTH) return `too long (${polished.length} chars)`;
  if (!polished.includes(event.asset)) return `missing asset $${event.asset}`;
  if (/^["']|["']$/.test(polished)) return "wrapped in quotes";

  if (HASHTAG_RE.test(polished)) return "contains hashtag";
  if (BANNED_PHRASES_RE.test(polished)) return "contains NFA/DYOR-style disclaimer";
  if (ENGAGEMENT_BAIT_RE.test(polished)) return "contains engagement bait";
  if (REFERRAL_RE.test(polished)) return "contains referral language";

  const sentences = countSentences(polished);
  if (sentences > MAX_SENTENCES) return `too many sentences (${sentences} > ${MAX_SENTENCES})`;

  const newOpener = openerKey(polished, FIRST_WORDS_FOR_TEMPLATE_CHECK);
  if (newOpener) {
    for (const prior of recentPosts) {
      if (openerKey(prior.summary, FIRST_WORDS_FOR_TEMPLATE_CHECK) === newOpener) {
        return `opener "${newOpener}" reuses recent template`;
      }
    }
  }
  return null;
}

/**
 * Rewrite a raw rare-event headline into a sharper tweet using OpenAI.
 * Reuses the existing OPENAI_API_KEY / OPENAI_MODEL config (default
 * gpt-4o-mini). Falls back to the original headline on any failure
 * (missing key, API error, validation failure). Safe to call
 * unconditionally — never throws.
 *
 * @param event - the new event payload
 * @param recentPosts - prior posts about this asset (newest first), used so
 *   the tweet can reflect narrative continuity (e.g. depeg → re-peg, streak
 *   extension). Pass [] when no relevant context exists.
 */
// ─── Dynamic few-shots (top-performers feedback loop) ────────────────────
// Pulls our own best-performing past tweets per event_type and appends them
// as a SECOND system message. The static SYSTEM_PROMPT stays unchanged so
// OpenAI's prompt-prefix cache stays warm. Refreshes hourly.

interface CachedExamples {
  eventType: string;
  polishedText: string;
  impressions: number;
}

let topPerformersCache: {
  fetchedAt: number;
  examples: Map<string, CachedExamples[]>;
} | null = null;

const TOP_PERFORMERS_CACHE_MS = 60 * 60 * 1000; // 1 hour
const TOP_PERFORMERS_PER_EVENT_TYPE = 3;
const TOP_PERFORMERS_MIN_IMPRESSIONS = 500;

async function getDynamicFewShotBlock(eventType: string): Promise<string> {
  const now = Date.now();
  const stale =
    !topPerformersCache || now - topPerformersCache.fetchedAt > TOP_PERFORMERS_CACHE_MS;

  if (stale) {
    try {
      const { getTopPerformers } = await import("./tweetPerformance");
      const top = await getTopPerformers({
        limit: 100,
        minImpressions: TOP_PERFORMERS_MIN_IMPRESSIONS,
        minAgeHours: 12,
        lookbackDays: 30,
      });
      const byType = new Map<string, CachedExamples[]>();
      for (const r of top) {
        const arr = byType.get(r.eventType) ?? [];
        if (arr.length < TOP_PERFORMERS_PER_EVENT_TYPE) {
          arr.push({
            eventType: r.eventType,
            polishedText: r.polishedText,
            impressions: r.impressions ?? 0,
          });
          byType.set(r.eventType, arr);
        }
      }
      topPerformersCache = { fetchedAt: now, examples: byType };
    } catch (err) {
      logger.warn(
        `[polisher] top-performers refresh failed: ${err instanceof Error ? err.message : err}`
      );
      // Continue using stale cache if present, else empty.
      if (!topPerformersCache) {
        topPerformersCache = { fetchedAt: now, examples: new Map() };
      }
    }
  }

  const examples = topPerformersCache!.examples.get(eventType) ?? [];
  if (examples.length === 0) return "";

  const lines: string[] = [
    "TOP PERFORMERS FROM YOUR OWN HISTORY (last 30 days, ranked by impressions).",
    "These are tweets you've already posted that the algorithm rewarded. Match this voice and structural pattern when applicable — do NOT copy them verbatim or reuse their openers.",
    "",
  ];
  for (let i = 0; i < examples.length; i++) {
    lines.push(
      `${i + 1}. [${examples[i]!.impressions.toLocaleString()} impressions] ${examples[i]!.polishedText}`
    );
  }
  return lines.join("\n");
}

export async function polishRareEvent(
  event: RareEventPayload,
  recentPosts: RecentPost[] = []
): Promise<string> {
  const fallback = event.headline.slice(0, MAX_TWEET_LENGTH);

  if (process.env.TWEET_POLISHING_ENABLED === "false") {
    return fallback;
  }

  const client = getClient();
  if (!client) {
    logger.warn("[polisher] OPENAI_API_KEY not set — using original headline");
    return fallback;
  }

  const baseUserMessage = buildUserMessage(event, recentPosts);
  const dynamicBlock = await getDynamicFewShotBlock(event.event_type);

  try {
    // Pass 1
    const baseMessages = [
      { role: "system" as const, content: SYSTEM_PROMPT },
      ...(dynamicBlock
        ? [{ role: "system" as const, content: dynamicBlock }]
        : []),
      { role: "user" as const, content: baseUserMessage },
    ];
    let completion = await client.chat.completions.create({
      model: config.openai.model,
      max_tokens: 400,
      temperature: 0.4,
      messages: baseMessages,
    });
    let polished = completion.choices[0]?.message?.content?.trim() ?? "";
    let rejectionReason = validate(polished, event, recentPosts);

    // Single retry with explicit feedback if rejected — cheap and dramatically
    // improves yield on strict rules (no hashtags, no NFA, sentence count, etc.).
    if (rejectionReason) {
      logger.info(
        `[polisher] pass 1 rejected (${rejectionReason}) — retrying with feedback`
      );
      const retryMsg =
        baseUserMessage +
        `\n\nPrevious attempt was: "${polished}"\n` +
        `It was rejected: ${rejectionReason}.\n` +
        `Rewrite. Output ONLY the new tweet, nothing else.`;
      completion = await client.chat.completions.create({
        model: config.openai.model,
        max_tokens: 400,
        temperature: 0.4,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...(dynamicBlock ? [{ role: "system" as const, content: dynamicBlock }] : []),
          { role: "user", content: retryMsg },
        ],
      });
      polished = completion.choices[0]?.message?.content?.trim() ?? "";
      rejectionReason = validate(polished, event, recentPosts);
    }

    if (rejectionReason) {
      logger.warn(
        `[polisher] both passes rejected (${rejectionReason}) — using original. ` +
          `last="${polished.slice(0, 120)}"`
      );
      return fallback;
    }

    const usage = completion.usage;
    const cachedTokens = usage?.prompt_tokens_details?.cached_tokens ?? 0;
    logger.info(
      `[polisher] polished ${event.event_type}/${event.asset} ` +
        `| context: ${recentPosts.length} prior posts ` +
        `| cache: ${cachedTokens} cached / ${usage?.prompt_tokens ?? 0} prompt ` +
        `| out: ${usage?.completion_tokens ?? 0} tokens`
    );
    return polished;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error(`[polisher] OpenAI call failed — using original headline: ${msg}`);
    return fallback;
  }
}

// ─── Quote-tweet generation ─────────────────────────────────────────────────
//
// The voice rules here are anti-block as much as anti-cringe: a quote that
// annoys the source author gets us blocked, which is the single heaviest
// negative-weight signal in the X scorer AND a suspension risk. So the prompt
// forbids dunking, sycophancy, and anything that reads as automated noise.

const QUOTE_SYSTEM_PROMPT = `You write a quote-tweet that adds ONE hard data point to someone else's crypto post. You are a respected data account attaching real numbers to a conversation — not a reply-guy, not a shill, not a critic.

NON-NEGOTIABLE RULES (violation = reject):
1. ADD a specific number the original tweet does NOT already state (price %, volume, funding rate, market cap). The whole point is new information.
2. NEVER restate or summarize their tweet. They already said it. Lead with YOUR datapoint.
3. NEVER sycophantic. No "great post", "this", "exactly", "well said", "👀", "facts".
4. NEVER hostile or contrarian-for-sport. No "actually you're wrong", no dunking, no "ser". If your data contradicts them, present it neutrally as data, never as a gotcha. (Annoyed authors block us — catastrophic.)
5. NO hashtags. NO "NFA"/"DYOR". NO engagement bait ("thoughts?", "bullish or bearish?"). NO @mentions (the quote already references them).
6. Keep the asset's $TICKER exactly as given. Preserve every number you're given; invent none.
7. Max 2 sentences. Terse. Bloomberg-desk neutral.
8. Output ONLY the tweet text — no preamble, no quotes around it.

GOOD SHAPE: "<your datapoint about $X>. <one sentence of neutral context>."

EXAMPLE 1
their_tweet: "$SOL looking strong here, feels like we run."
facts: {"asset":"SOL","price_change_24h":12.4,"price_change_1h":3.1,"volume_24h_usd":4200000000,"funding_annualized_pct":182}
Output: $SOL is +12.4% on the day, but funding just hit +182% annualized — the move is heavily leveraged, not spot-driven. Worth watching for a long squeeze if it stalls.

EXAMPLE 2
their_tweet: "Accumulating $ARB down here, generational bottom."
facts: {"asset":"ARB","price_change_24h":-4.2,"volume_24h_usd":210000000,"unlock_note":null}
Output: $ARB -4.2% over 24h on $210M volume. No supply-side catalyst in the print — this is pure spot selling, not an unlock dump.

EXAMPLE 3 (data contradicts them — stay neutral, never a gotcha)
their_tweet: "$PEPE volume exploding, something's brewing."
facts: {"asset":"PEPE","volume_24h_usd":180000000,"volume_vs_30d_avg_pct":92}
Output: $PEPE 24h volume is $180M — roughly 0.9x its 30-day average, so elevated attention but not yet an unusual volume event by its own history.`;

export interface QuoteFacts {
  asset: string;
  metrics: Record<string, unknown>;
}

/**
 * Generate a quote-tweet body. Returns null if we can't produce something that
 * passes the strict validators (we'd rather post nothing than spam).
 */
export async function generateQuoteTweet(
  theirTweet: string,
  facts: QuoteFacts
): Promise<string | null> {
  if (process.env.TWEET_POLISHING_ENABLED === "false") return null;
  const client = getClient();
  if (!client) {
    logger.warn("[quote] OPENAI_API_KEY not set — cannot generate quote");
    return null;
  }

  const userMsg = [
    `their_tweet: ${JSON.stringify(theirTweet.slice(0, 500))}`,
    `facts: ${JSON.stringify({ asset: facts.asset, ...facts.metrics })}`,
    "Output:",
  ].join("\n");

  // Reuse the shared validators (no hashtag / NFA / bait / sentence cap /
  // asset-present) by constructing a minimal event for the asset check.
  const validatorEvent: RareEventPayload = {
    event_type: "quote",
    asset: `$${facts.asset}`,
    asset_class: "crypto",
    timeframe: "1h",
    headline: "",
    rarity_percentile: 0,
    historical_occurrences: 0,
    history_span_days: 0,
  };

  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const completion = await client.chat.completions.create({
        model: config.openai.model,
        max_tokens: 200,
        temperature: 0.5,
        messages: [
          { role: "system", content: QUOTE_SYSTEM_PROMPT },
          { role: "user", content: userMsg },
        ],
      });
      const text = completion.choices[0]?.message?.content?.trim() ?? "";
      const reason = validate(text, validatorEvent, []);
      // Extra quote-specific guards: must contain the $TICKER and a digit.
      const hasTicker = text.toUpperCase().includes(`$${facts.asset.toUpperCase()}`);
      const hasNumber = /\d/.test(text);
      if (!reason && hasTicker && hasNumber) {
        logger.info(`[quote] generated for $${facts.asset} (attempt ${attempt + 1})`);
        return text;
      }
      logger.info(
        `[quote] attempt ${attempt + 1} rejected ` +
          `(${reason ?? (!hasTicker ? "missing ticker" : "no number")})`
      );
    }
    return null;
  } catch (err) {
    logger.error(
      `[quote] OpenAI failed: ${err instanceof Error ? err.message : err}`
    );
    return null;
  }
}

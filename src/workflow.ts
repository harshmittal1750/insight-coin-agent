import { promises as fs } from "fs";
import { join } from "path";
import { RULES } from "./config/rules";
import { scan, TokenRow } from "./scanner";
import { DexToken, getDexTokens } from "./services/market-data/dexScreener";
import { checkToken } from "./services/security/checkToken";
import { deepCheck } from "./services/security/deepCheck";
import { SecurityCheckResult } from "./services/security/tokenSecurityChecker";
import { formatMarketCap, normAddr } from "./utils/tokenUtils";

// One cycle of the workflow:
//   1. held positions (state/positions.json) -> exit triggers
//   2. every RULES.scanEveryMin -> full scan -> entry matches
//   3. journal: follow every entry match for RULES.journalHours to score the rules
// Reports only. It never trades.

const STATE_DIR = join(process.cwd(), "state");
const STATE_FILE = join(STATE_DIR, "workflow.json");
export const POSITIONS_FILE = join(STATE_DIR, "positions.json");

/** What you hold. You (or Claude, when you say so) edit state/positions.json. */
export interface Position {
  chain: string; // DexScreener chain id, see config/chains.ts
  address: string;
  entryPrice?: number; // USD; defaults to the price when first seen
  note?: string;
}

export interface Tracked {
  entryPrice: number;
  peakPrice: number;
  lastLiquidity: number;
  sellTax?: number | undefined; // sell tax % when first seen, to catch it being raised
}

interface JournalEntry {
  chain: string;
  address: string;
  symbol: string;
  at: number;
  price: number;
  liquidity: number;
  peak: number;
  last: number;
  lastLiquidity: number;
}

interface State {
  lastScanAt: number;
  alerted: Record<string, number>;
  positions: Record<string, Tracked>;
  journal: JournalEntry[];
}

export interface Alert {
  kind: "entry" | "exit";
  chain: string;
  symbol: string;
  address: string;
  reasons: string[];
  facts: string;
  url: string;
  codeFile?: string | undefined; // flagged contract functions to read
}

const key = (chain: string, address: string): string => `${chain}:${normAddr(address)}`;
const pct = (now: number, base: number): number => (base ? (now / base - 1) * 100 : 0);
const fmt = (n: number): string => `${n > 0 ? "+" : ""}${n.toFixed(0)}%`;
const usd = formatMarketCap;
const sellable = (s: SecurityCheckResult | null): s is SecurityCheckResult =>
  !!s && s.scores.honeypot < 100;

/** Why the token matches the entry rules, or null. */
export function entryMatch(t: TokenRow, r = RULES.entry): string[] | null {
  const s = t.security;
  const buySell = t.sells1h ? t.buys1h / t.sells1h : t.buys1h;
  if (
    !sellable(s) ||
    !(s.riskLevel === "low" || (r.maxRisk === "medium" && s.riskLevel === "medium")) ||
    t.liquidityUsd < r.minLiquidityUsd ||
    t.ageHours === null ||
    t.ageHours < r.minAgeHours ||
    t.ageHours > r.maxAgeHours ||
    t.marketCap > r.maxMarketCap ||
    t.volume1h < r.minVolume1hUsd ||
    buySell < r.minBuySellRatio1h ||
    t.change1h < r.minChange1h ||
    t.change1h > r.maxChange1h
  ) return null;

  return [
    `sellable, risk ${s.riskLevel} (${s.source})${s.warnings[0] ? `: ${s.warnings[0]}` : ""}`,
    `${t.buys1h} buys / ${t.sells1h} sells in 1h`,
    `${fmt(t.change1h)} 1h on ${usd(t.volume1h)} volume`,
  ];
}

/** Which exit rules fire for a held token ([] = none). */
export function exitTriggers(
  now: DexToken | undefined,
  tracked: Tracked,
  security: SecurityCheckResult | null,
  r = RULES.exit
): string[] {
  if (!now || now.liquidityUsd <= 0) return ["🚨 No live pair found - liquidity may be gone"];

  const out: string[] = [];
  if (security && security.scores.honeypot >= 100) out.push(`🚨 Sell check now fails: ${security.warnings[0] ?? ""}`);
  const tax = security?.sellTaxPct;
  if (tax !== undefined && tracked.sellTax !== undefined && tax >= tracked.sellTax + r.sellTaxRisePct) {
    out.push(`🚨 Sell tax raised: ${tracked.sellTax}% -> ${tax}%`);
  }
  const liq = pct(now.liquidityUsd, tracked.lastLiquidity);
  if (liq <= r.liquidityDropPct) {
    out.push(`🚨 Liquidity ${fmt(liq)} since last check (${usd(now.liquidityUsd)} left)`);
  }
  const pnl = pct(now.priceUsd, tracked.entryPrice);
  const fromPeak = pct(now.priceUsd, tracked.peakPrice);
  if (pnl >= r.takeProfitPct) out.push(`Take-profit rule: ${fmt(pnl)} from entry`);
  if (pnl <= r.stopLossPct) out.push(`Stop-loss rule: ${fmt(pnl)} from entry`);
  else if (fromPeak <= r.trailingStopPct) out.push(`Trailing-stop rule: ${fmt(fromPeak)} from peak (${fmt(pnl)} from entry)`);
  const sellBuy = now.buys1h ? now.sells1h / now.buys1h : now.sells1h;
  if (sellBuy >= r.maxSellBuyRatio1h) out.push(`Sell pressure: ${now.sells1h} sells vs ${now.buys1h} buys in 1h`);
  return out;
}

async function load<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    // A typo in positions.json must not silently switch off exit monitoring.
    throw new Error(`Cannot read ${file}: ${(error as Error).message}`);
  }
}

async function fetchMarket(items: Array<{ chain: string; address: string }>): Promise<Map<string, DexToken>> {
  const byChain = new Map<string, string[]>();
  for (const { chain, address } of items) byChain.set(chain, [...(byChain.get(chain) ?? []), address]);
  const out = new Map<string, DexToken>();
  for (const [chain, addresses] of byChain) {
    for (const [addr, t] of await getDexTokens(chain, addresses)) out.set(`${chain}:${addr}`, t);
  }
  return out;
}

function journalSummary(journal: JournalEntry[]): string {
  if (!journal.length) return `Journal (${RULES.journalHours}h): no entry matches yet`;
  const peaks = journal.map((j) => pct(j.peak, j.price)).sort((a, b) => a - b);
  const median = peaks[Math.floor(peaks.length / 2)] ?? 0;
  const hit50 = peaks.filter((p) => p >= 50).length;
  const above = journal.filter((j) => j.last > j.price).length;
  const rugged = journal.filter((j) => j.lastLiquidity < j.liquidity * 0.2).length;
  return (
    `Journal (${RULES.journalHours}h): ${journal.length} matches | median peak ${fmt(median)} | ` +
    `${hit50} reached +50% | ${above} above alert price now | ${rugged} rugged (liquidity -80%)`
  );
}

export async function runCycle(): Promise<{
  alerts: Alert[];
  blocked: string[]; // matched the market rules, rejected by the contract check
  scannedTokens: number | null;
  journal: string;
  positions: number;
}> {
  const state = await load<State>(STATE_FILE, { lastScanAt: 0, alerted: {}, positions: {}, journal: [] });
  const positions = await load<Position[]>(POSITIONS_FILE, []);
  const now = Date.now();
  const alerts: Alert[] = [];
  const due = (k: string, hours: number): boolean => now - (state.alerted[k] ?? 0) >= hours * 3_600_000;

  // 1. Exit triggers on what you hold
  const held = new Set(positions.map((p) => key(p.chain, p.address)));
  const market = await fetchMarket(positions);
  for (const p of positions) {
    const k = key(p.chain, p.address);
    const t = market.get(k);
    const isNew = !state.positions[k];
    const tracked = (state.positions[k] ??= {
      entryPrice: p.entryPrice ?? t?.priceUsd ?? 0,
      peakPrice: 0,
      lastLiquidity: t?.liquidityUsd ?? 0,
    });
    if (p.entryPrice) tracked.entryPrice = p.entryPrice;
    tracked.peakPrice = Math.max(tracked.peakPrice, tracked.entryPrice, t?.priceUsd ?? 0);

    const security = await checkToken(p.chain, p.address);
    tracked.sellTax ??= security?.sellTaxPct;
    const reasons = exitTriggers(t, tracked, security);
    if (t) tracked.lastLiquidity = t.liquidityUsd;
    let codeFile: string | undefined;
    if (isNew) {
      // First time we see this position: full contract check, report anything alarming
      const deep = await deepCheck(p.chain, p.address);
      codeFile = deep.codeFile;
      reasons.push(...deep.findings.filter((f) => f.startsWith("🚨") || f.startsWith("Owner can")));
      reasons.push(...deep.blocking.map((b) => `🚨 Entry rules would reject this: ${b}`));
    }
    // Urgent ones every cycle; the rest at most hourly per position
    if (reasons.length && (reasons.some((r) => r.startsWith("🚨")) || due(`exit:${k}`, 1))) {
      state.alerted[`exit:${k}`] = now;
      alerts.push({
        kind: "exit",
        chain: p.chain,
        symbol: t?.symbol ?? p.note ?? "?",
        address: p.address,
        reasons,
        facts: t
          ? `price $${t.priceUsd} (${fmt(pct(t.priceUsd, tracked.entryPrice))} from entry), liq ${usd(t.liquidityUsd)}`
          : "no market data",
        url: t?.url ?? "",
        codeFile,
      });
    }
  }
  for (const k of Object.keys(state.positions)) if (!held.has(k)) delete state.positions[k];

  // 2. Entry matches from a full scan
  let scannedTokens: number | null = null;
  const blocked: string[] = [];
  if (now - state.lastScanAt >= RULES.scanEveryMin * 60_000) {
    const { tokens } = await scan();
    state.lastScanAt = Date.now();
    scannedTokens = tokens.length;
    for (const t of tokens) {
      const k = key(t.chain, t.address);
      const reasons = entryMatch(t);
      if (!reasons || held.has(k) || !due(`entry:${k}`, RULES.realertAfterHours)) continue;
      state.alerted[`entry:${k}`] = now; // also stops re-checking a rejected token every scan
      const deep = await deepCheck(t.chain, t.address);
      if (deep.blocking.length) {
        blocked.push(`${t.symbol} (${t.chain}): ${deep.blocking.join(", ")}`);
        continue;
      }
      reasons.push(...deep.findings);
      alerts.push({
        kind: "entry",
        chain: t.chain,
        symbol: t.symbol,
        address: t.address,
        reasons,
        facts: `age ${t.ageHours!.toFixed(0)}h, mcap ${usd(t.marketCap)}, liq ${usd(t.liquidityUsd)}, price $${t.priceUsd}`,
        url: t.url,
        codeFile: deep.codeFile,
      });
      state.journal.push({
        chain: t.chain, address: t.address, symbol: t.symbol, at: now,
        price: t.priceUsd, liquidity: t.liquidityUsd,
        peak: t.priceUsd, last: t.priceUsd, lastLiquidity: t.liquidityUsd,
      });
    }
  }

  // 3. Journal: how did past entry matches do?
  state.journal = state.journal.filter((j) => now - j.at < RULES.journalHours * 3_600_000);
  const jm = await fetchMarket(state.journal);
  for (const j of state.journal) {
    const t = jm.get(key(j.chain, j.address));
    j.last = t?.priceUsd ?? 0;
    j.lastLiquidity = t?.liquidityUsd ?? 0;
    j.peak = Math.max(j.peak, j.last);
  }

  for (const [k, at] of Object.entries(state.alerted)) {
    if (now - at > Math.max(RULES.journalHours, RULES.realertAfterHours) * 3_600_000) delete state.alerted[k];
  }
  await fs.mkdir(STATE_DIR, { recursive: true });
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2));

  return { alerts, blocked, scannedTokens, journal: journalSummary(state.journal), positions: positions.length };
}

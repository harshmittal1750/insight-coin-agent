import { promises as fs } from "fs";
import { join } from "path";
import { RULES } from "./config/rules";
import { TokenRow } from "./scanner";
import { DexToken, getDexTokensMulti } from "./services/market-data/dexScreener";
import { exitTriggers, Tracked } from "./signals";
import { tokenKey } from "./utils/tokenUtils";

// Paper evaluation of the workflow. Nothing here trades.
//  - every listed token: price + liquidity when listed, then once a day, for RULES.paper.trackDays
//  - every entry match: a paper trade at the alert price, closed by the same exit rules you get
//    alerts for. Liquidity already pulled when the exit fires = total loss.

const FILE = join(process.cwd(), "state", "tracker.json");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type Point = [ts: number, price: number, liquidity: number];

export interface TrackedToken {
  chain: string;
  address: string;
  symbol: string;
  firstAt: number;
  matched: boolean; // passed entry rules + contract check at least once
  risk: string | null; // risk level when first listed (null = unchecked)
  series: Point[]; // [0] = when listed, then ~daily
}

export interface PaperTrade {
  chain: string;
  address: string;
  symbol: string;
  openedAt: number;
  pending: boolean; // entry price gets refreshed at the end of the alert's cycle
  entryPrice: number;
  entryLiquidity: number;
  lastPrice: number;
  tracked: Tracked;
  closedAt?: number;
  exitReason?: string;
  returnPct?: number; // after costs; -100 = could not get out
  migrated?: boolean; // carried over from the old 48h journal (exit timing approximate)
}

export interface TrackerState {
  tokens: Record<string, TrackedToken>;
  paper: PaperTrade[];
  lastDailyAt: number;
}

export async function loadTracker(): Promise<TrackerState> {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { tokens: {}, paper: [], lastDailyAt: 0 };
    throw new Error(`Cannot read ${FILE}: ${(error as Error).message}`);
  }
}

export async function saveTracker(s: TrackerState): Promise<void> {
  await fs.mkdir(join(process.cwd(), "state"), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(s));
}

/** Register every listed token; mark the ones that produced an entry alert. */
export function recordListed(s: TrackerState, tokens: TokenRow[], matched: Set<string>, now: number): void {
  for (const t of tokens) {
    const k = tokenKey(t.chain, t.address);
    const existing = s.tokens[k];
    if (existing) {
      existing.matched ||= matched.has(k);
      continue;
    }
    s.tokens[k] = {
      chain: t.chain,
      address: t.address,
      symbol: t.symbol,
      firstAt: now,
      matched: matched.has(k),
      risk: t.security?.riskLevel ?? null,
      series: [[now, t.priceUsd, t.liquidityUsd]],
    };
  }
}

/** Open a paper trade for an entry alert, unless one is already open for that token. */
export function openPaper(s: TrackerState, t: TokenRow, now: number): void {
  const k = tokenKey(t.chain, t.address);
  if (s.paper.some((p) => !p.closedAt && tokenKey(p.chain, p.address) === k)) return;
  s.paper.push({
    chain: t.chain,
    address: t.address,
    symbol: t.symbol,
    openedAt: now,
    pending: true,
    entryPrice: t.priceUsd,
    entryLiquidity: t.liquidityUsd,
    lastPrice: t.priceUsd,
    tracked: { entryPrice: t.priceUsd, peakPrice: t.priceUsd, lastLiquidity: t.liquidityUsd },
  });
}

/** Close at the current market, after costs. Liquidity below rugLiquidityPct of entry = -100%. */
export function closeTrade(p: PaperTrade, now: DexToken | undefined, reason: string, at: number, r = RULES.paper): void {
  const liq = now?.liquidityUsd ?? 0;
  const gone = liq < (p.entryLiquidity * r.rugLiquidityPct) / 100;
  p.closedAt = at;
  p.exitReason = reason;
  p.lastPrice = now?.priceUsd ?? 0;
  p.returnPct = gone || !p.entryPrice ? -100 : ((p.lastPrice / p.entryPrice) * (1 - r.roundTripCostPct / 100) - 1) * 100;
}

/** Each cycle: refresh pending entries, then run the exit rules on every open paper trade. */
export async function updatePaper(s: TrackerState, now: number): Promise<void> {
  const open = s.paper.filter((p) => !p.closedAt);
  const market = await getDexTokensMulti(open);
  for (const p of open) {
    const t = market.get(tokenKey(p.chain, p.address));
    if (p.pending) {
      // Price at alert time (scan data can be many minutes old by then)
      if (t) {
        p.entryPrice = p.lastPrice = t.priceUsd;
        p.entryLiquidity = t.liquidityUsd;
        p.tracked = { entryPrice: t.priceUsd, peakPrice: t.priceUsd, lastLiquidity: t.liquidityUsd };
      }
      p.pending = false;
      continue;
    }
    // ponytail: no sell re-check here (GoPlus is throttled), so "tax raised" exits aren't simulated
    p.tracked.peakPrice = Math.max(p.tracked.peakPrice, t?.priceUsd ?? 0);
    const reasons = exitTriggers(t, p.tracked, null);
    if (t) {
      p.tracked.lastLiquidity = t.liquidityUsd;
      p.lastPrice = t.priceUsd;
    }
    if (reasons.length) closeTrade(p, t, reasons[0]!, now);
    else if (now - p.openedAt >= RULES.paper.trackDays * DAY) closeTrade(p, t, `${RULES.paper.trackDays}-day mark`, now);
  }
}

/** Once a day per token, for trackDays (+1 so day 30 gets its point). At most `limit` tokens per call. */
export async function snapshotDaily(s: TrackerState, now: number, limit = 600): Promise<number> {
  const due = Object.values(s.tokens)
    .filter((t) => now - t.firstAt <= (RULES.paper.trackDays + 1) * DAY && now - t.series[t.series.length - 1]![0] >= DAY - HOUR)
    .sort((a, b) => a.series[a.series.length - 1]![0] - b.series[b.series.length - 1]![0])
    .slice(0, limit);
  const market = await getDexTokensMulti(due);
  for (const t of due) {
    const m = market.get(tokenKey(t.chain, t.address));
    t.series.push([now, m?.priceUsd ?? 0, m?.liquidityUsd ?? 0]); // 0/0 = pair gone
  }
  return due.length;
}

/** Buy-and-hold return `days` after listing; null if that day isn't recorded yet. -100 if rugged. */
export function horizonReturn(t: TrackedToken, days: number, r = RULES.paper): number | null {
  const [t0, p0, l0] = t.series[0]!;
  const point = t.series.find(([ts]) => ts >= t0 + days * DAY - 12 * HOUR);
  if (!point) return null;
  const [, price, liq] = point;
  if (liq < (l0 * r.rugLiquidityPct) / 100 || !p0) return -100;
  return ((price / p0) * (1 - r.roundTripCostPct / 100) - 1) * 100;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : 0;
};
const f = (n: number): string => `${n > 0 ? "+" : ""}${n.toFixed(0)}%`;
const money = (n: number): string => `${n < 0 ? "-" : n > 0 ? "+" : ""}$${Math.abs(n).toFixed(0)}`;

export interface GroupStats {
  n: number;
  median: number;
  positive: number; // share > 0
  rugged: number; // share at -100
}

export interface Evaluation {
  line: string;
  trades: { total: number; closed: number; won: number; lost: number; rugged: number; open: number };
  pnl: { realized: number; unrealized: number; total: number; avgPct: number };
  horizons: Array<{ days: number; matched: GroupStats; others: GroupStats }>;
}

export function evaluate(s: TrackerState, r = RULES.paper): Evaluation {
  const closed = s.paper.filter((p) => p.closedAt);
  const open = s.paper.filter((p) => !p.closedAt);
  const unrealizedPct = (p: PaperTrade): number =>
    p.entryPrice ? ((p.lastPrice / p.entryPrice) * (1 - r.roundTripCostPct / 100) - 1) * 100 : 0;
  const realized = closed.reduce((sum, p) => sum + (r.stakeUsd * (p.returnPct ?? 0)) / 100, 0);
  const unrealized = open.reduce((sum, p) => sum + (r.stakeUsd * unrealizedPct(p)) / 100, 0);
  const trades = {
    total: s.paper.length,
    closed: closed.length,
    won: closed.filter((p) => (p.returnPct ?? 0) > 0).length,
    lost: closed.filter((p) => (p.returnPct ?? 0) <= 0 && p.returnPct !== -100).length,
    rugged: closed.filter((p) => p.returnPct === -100).length,
    open: open.length,
  };
  const total = realized + unrealized;
  const pnl = { realized, unrealized, total, avgPct: s.paper.length ? (total / (r.stakeUsd * s.paper.length)) * 100 : 0 };

  const tokens = Object.values(s.tokens);
  const stats = (group: TrackedToken[], days: number): GroupStats => {
    const rets = group.map((t) => horizonReturn(t, days, r)).filter((x): x is number => x !== null);
    return {
      n: rets.length,
      median: median(rets),
      positive: rets.length ? rets.filter((x) => x > 0).length / rets.length : 0,
      rugged: rets.length ? rets.filter((x) => x === -100).length / rets.length : 0,
    };
  };
  const horizons = [1, 7, 30].map((days) => ({
    days,
    matched: stats(tokens.filter((t) => t.matched), days),
    others: stats(tokens.filter((t) => !t.matched), days),
  }));

  const d1 = horizons[0]!;
  const line =
    `Paper: ${trades.total} trades (${trades.closed} closed: ${trades.won} won, ${trades.lost} lost, ${trades.rugged} rugged; ${trades.open} open) | ` +
    `P&L ${money(total)} on $${r.stakeUsd}/trade (${f(pnl.avgPct)} avg) | ` +
    `Tracking ${tokens.length} tokens` +
    (d1.matched.n || d1.others.n
      ? ` | day-1 hold: matched ${f(d1.matched.median)} (n=${d1.matched.n}) vs others ${f(d1.others.median)} (n=${d1.others.n})`
      : "");
  return { line, trades, pnl, horizons };
}

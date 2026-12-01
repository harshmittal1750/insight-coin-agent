import { promises as fs } from "fs";
import { join } from "path";
import { RULES } from "./config/rules";
import { writeEvaluationReport } from "./evaluationReport";
import { writeScanReport } from "./report";
import { scan } from "./scanner";
import { getDexTokensMulti } from "./services/market-data/dexScreener";
import { checkToken } from "./services/security/checkToken";
import { deepCheck } from "./services/security/deepCheck";
import { entryFailures, entryMatch, exitTriggers, fmt, pct, Tracked } from "./signals";
import {
  evaluate, Evaluation, loadTracker, openPaper, recordListed, saveTracker, snapshotDaily, TrackerState, updatePaper,
} from "./tracker";
import { formatMarketCap, tokenKey } from "./utils/tokenUtils";

// One cycle of the workflow:
//   1. held positions (state/positions.json) -> exit triggers
//   2. every RULES.scanEveryMin -> full scan -> entry matches (+ paper trade for each)
//   3. tracker: paper trades through the exit rules, daily price of every listed token,
//      daily evaluation of whether the rules make money
// Reports only. It never trades.

const STATE_DIR = join(process.cwd(), "state");
const STATE_FILE = join(STATE_DIR, "workflow.json");
export const POSITIONS_FILE = join(STATE_DIR, "positions.json");
const DAY = 86_400_000;

/** What you hold. You (or Claude, when you say so) edit state/positions.json. */
export interface Position {
  chain: string; // DexScreener chain id, see config/chains.ts
  address: string;
  entryPrice?: number; // USD; defaults to the price when first seen
  note?: string;
}

// Old 48h journal (pre-tracker); migrated into the tracker on first run.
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
  journal?: JournalEntry[];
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

const usd = formatMarketCap;

async function load<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    // A typo in positions.json must not silently switch off exit monitoring.
    throw new Error(`Cannot read ${file}: ${(error as Error).message}`);
  }
}

function migrateJournal(state: State, tracker: TrackerState, now: number): void {
  for (const j of state.journal ?? []) {
    const k = tokenKey(j.chain, j.address);
    tracker.tokens[k] ??= {
      chain: j.chain, address: j.address, symbol: j.symbol, firstAt: j.at, matched: true, risk: null,
      series: [[j.at, j.price, j.liquidity], [now, j.last, j.lastLiquidity]],
    };
    // One paper trade per token, like openPaper (the journal kept repeat alerts)
    if (tracker.paper.some((p) => tokenKey(p.chain, p.address) === k)) continue;
    tracker.paper.push({
      chain: j.chain, address: j.address, symbol: j.symbol, openedAt: j.at, pending: false,
      entryPrice: j.price, entryLiquidity: j.liquidity, lastPrice: j.last, migrated: true,
      tracked: { entryPrice: j.price, peakPrice: j.peak, lastLiquidity: j.lastLiquidity },
    });
  }
  delete state.journal;
}

export async function runCycle(): Promise<{
  alerts: Alert[];
  blocked: string[]; // matched the market rules, rejected by the contract check
  scannedTokens: number | null;
  paper: string; // one-line paper result
  daily: { evaluation: Evaluation; page: string; snapshots: number } | null; // once a day
  positions: number;
}> {
  const state = await load<State>(STATE_FILE, { lastScanAt: 0, alerted: {}, positions: {} });
  const tracker = await loadTracker();
  const positions = await load<Position[]>(POSITIONS_FILE, []);
  const now = Date.now();
  const alerts: Alert[] = [];
  const due = (k: string, hours: number): boolean => now - (state.alerted[k] ?? 0) >= hours * 3_600_000;
  if (state.journal) migrateJournal(state, tracker, now);

  // 1. Exit triggers on what you hold
  const held = new Set(positions.map((p) => tokenKey(p.chain, p.address)));
  const market = await getDexTokensMulti(positions);
  for (const p of positions) {
    const k = tokenKey(p.chain, p.address);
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
    const { chains, tokens } = await scan();
    state.lastScanAt = Date.now();
    scannedTokens = tokens.length;
    await writeScanReport(chains, tokens.map((t) => ({ ...t, failures: entryFailures(t) })));
    const matched = new Set<string>();
    for (const t of tokens) {
      const k = tokenKey(t.chain, t.address);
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
      matched.add(k);
      openPaper(tracker, t, Date.now());
    }
    recordListed(tracker, tokens, matched, now);
  }

  // 3. Tracker: paper trades every cycle, token prices + evaluation once a day
  await updatePaper(tracker, Date.now());
  let daily: { evaluation: Evaluation; page: string; snapshots: number } | null = null;
  const snapshots = await snapshotDaily(tracker, Date.now());
  const evaluation = evaluate(tracker);
  if (Date.now() - tracker.lastDailyAt >= DAY) {
    tracker.lastDailyAt = Date.now();
    daily = { evaluation, page: await writeEvaluationReport(tracker, evaluation), snapshots };
  }

  for (const [k, at] of Object.entries(state.alerted)) {
    if (now - at > 2 * RULES.realertAfterHours * 3_600_000) delete state.alerted[k];
  }
  await fs.mkdir(STATE_DIR, { recursive: true });
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2));
  await saveTracker(tracker);

  return { alerts, blocked, scannedTokens, paper: evaluation.line, daily, positions: positions.length };
}

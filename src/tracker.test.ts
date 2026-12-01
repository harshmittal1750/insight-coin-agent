// Run: npm test   (offline: paper-trade + evaluation math only)
import assert from "node:assert/strict";
import { closeTrade, evaluate, horizonReturn, PaperTrade, TrackerState, TrackedToken } from "./tracker";
import { DexToken } from "./services/market-data/dexScreener";

const DAY = 86_400_000;
const r = { stakeUsd: 100, roundTripCostPct: 3, rugLiquidityPct: 20, trackDays: 30 };
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 0.01, `${a} != ${b}`);

const trade = (over: Partial<PaperTrade> = {}): PaperTrade => ({
  chain: "solana", address: "A", symbol: "T", openedAt: 0, pending: false,
  entryPrice: 1, entryLiquidity: 100_000, lastPrice: 1,
  tracked: { entryPrice: 1, peakPrice: 1, lastLiquidity: 100_000 },
  ...over,
});
const market = (priceUsd: number, liquidityUsd: number): DexToken => ({ priceUsd, liquidityUsd } as DexToken);

// Exit at 2x with liquidity intact: +100% minus 3% round-trip cost
let p = trade();
closeTrade(p, market(2, 90_000), "Take-profit", 1, r);
near(p.returnPct!, 94);
// Exit after liquidity was pulled (<20% of entry): you can't get out -> -100%
p = trade();
closeTrade(p, market(0.3, 10_000), "Liquidity -90%", 1, r);
assert.equal(p.returnPct, -100);
// Pair gone entirely
p = trade();
closeTrade(p, undefined, "No live pair", 1, r);
assert.equal(p.returnPct, -100);

// Buy & hold from first listing
const tok: TrackedToken = {
  chain: "solana", address: "A", symbol: "T", firstAt: 0, matched: true, risk: "low",
  series: [[0, 1, 100_000], [DAY, 1.5, 80_000], [7 * DAY, 0.5, 10_000]],
};
near(horizonReturn(tok, 1, r)!, 45.5);
assert.equal(horizonReturn(tok, 7, r), -100); // liquidity pulled by day 7
assert.equal(horizonReturn(tok, 30, r), null); // not recorded yet

// Totals: +94 (won) - 100 (rugged) + open at 1.1 (+6.7) = +0.7 on 3 trades
const won = trade(); closeTrade(won, market(2, 90_000), "TP", 1, r);
const rug = trade(); closeTrade(rug, market(0.1, 1_000), "rug", 1, r);
const open = trade({ lastPrice: 1.1 });
const s: TrackerState = {
  tokens: { a: tok, b: { ...tok, matched: false, series: [[0, 1, 100_000], [DAY, 0.8, 90_000]] } },
  paper: [won, rug, open],
  lastDailyAt: 0,
};
const e = evaluate(s, r);
assert.deepEqual(e.trades, { total: 3, closed: 2, won: 1, lost: 0, rugged: 1, open: 1 });
near(e.pnl.total, 94 - 100 + 6.7);
near(e.horizons[0]!.matched.median, 45.5);
near(e.horizons[0]!.others.median, (0.8 * 0.97 - 1) * 100);
assert.ok(e.line.startsWith("Paper: 3 trades"));

console.log("tracker math: ok");

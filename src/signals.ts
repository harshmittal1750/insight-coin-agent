import { RULES } from "./config/rules";
import { TokenRow } from "./scanner";
import { DexToken } from "./services/market-data/dexScreener";
import { SecurityCheckResult } from "./services/security/tokenSecurityChecker";
import { formatMarketCap } from "./utils/tokenUtils";

// Your entry and exit rules as pure functions. Thresholds live in config/rules.ts.
// Used by the live workflow (alerts) and the tracker (paper trades) alike.

export interface Tracked {
  entryPrice: number;
  peakPrice: number;
  lastLiquidity: number;
  sellTax?: number | undefined; // sell tax % when first seen, to catch it being raised
}

export const pct = (now: number, base: number): number => (base ? (now / base - 1) * 100 : 0);
export const fmt = (n: number): string => `${n > 0 ? "+" : ""}${n.toFixed(0)}%`;
const usd = formatMarketCap;
const sellable = (s: SecurityCheckResult | null): s is SecurityCheckResult =>
  !!s && s.scores.honeypot < 100;

/** Which entry rules the token fails ([] = it matches). */
export function entryFailures(t: TokenRow, r = RULES.entry): string[] {
  const f: string[] = [];
  const s = t.security;
  if (!s) f.push("unchecked");
  else if (!sellable(s)) f.push("can't sell");
  else if (!(s.riskLevel === "low" || (r.maxRisk === "medium" && s.riskLevel === "medium"))) f.push(`risk ${s.riskLevel}`);
  if (t.liquidityUsd < r.minLiquidityUsd) f.push(`liq < ${usd(r.minLiquidityUsd)}`);
  if (t.ageHours === null) f.push("age unknown");
  else if (t.ageHours < r.minAgeHours) f.push(`age < ${r.minAgeHours}h`);
  else if (t.ageHours > r.maxAgeHours) f.push(`age > ${r.maxAgeHours}h`);
  if (t.marketCap > r.maxMarketCap) f.push(`mcap > ${usd(r.maxMarketCap)}`);
  if (t.volume1h < r.minVolume1hUsd) f.push(`1h vol < ${usd(r.minVolume1hUsd)}`);
  if ((t.sells1h ? t.buys1h / t.sells1h : t.buys1h) < r.minBuySellRatio1h) f.push(`buys/sells < ${r.minBuySellRatio1h}`);
  if (t.change1h < r.minChange1h) f.push(`1h < +${r.minChange1h}%`);
  else if (t.change1h > r.maxChange1h) f.push(`1h > +${r.maxChange1h}%`);
  return f;
}

/** Why the token matches the entry rules, or null. */
export function entryMatch(t: TokenRow, r = RULES.entry): string[] | null {
  const s = t.security;
  if (!sellable(s) || entryFailures(t, r).length) return null;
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

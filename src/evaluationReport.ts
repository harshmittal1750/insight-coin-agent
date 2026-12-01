import { promises as fs } from "fs";
import { join } from "path";
import { RULES } from "./config/rules";
import { esc, SORTABLE_JS } from "./report";
import { Evaluation, GroupStats, TrackerState } from "./tracker";

const pctTxt = (n: number): string => `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
const money = (n: number): string => `${n < 0 ? "-" : "+"}$${Math.abs(n).toFixed(0)}`;
const share = (x: number): string => `${(x * 100).toFixed(0)}%`;
const day = (ts: number): string => new Date(ts).toISOString().slice(0, 16).replace("T", " ");

/** state/evaluation.html: is the workflow making money (on paper)? Returns the path. */
export async function writeEvaluationReport(s: TrackerState, e: Evaluation): Promise<string> {
  const r = RULES.paper;

  const group = (x: GroupStats): string =>
    x.n
      ? `<td>${x.n}</td><td class="${x.median > 0 ? "up" : "down"}">${pctTxt(x.median)}</td><td>${share(x.positive)}</td><td>${share(x.rugged)}</td>`
      : `<td colspan="4" class="dim">not enough history yet</td>`;
  const horizonRows = e.horizons
    .map((h) => `<tr><td>Day ${h.days}</td>${group(h.matched)}${group(h.others)}</tr>`)
    .join("");

  const tradeRows = [...s.paper]
    .sort((a, b) => b.openedAt - a.openedAt)
    .map((p) => {
      const ret = p.closedAt
        ? (p.returnPct ?? 0)
        : p.entryPrice ? ((p.lastPrice / p.entryPrice) * (1 - r.roundTripCostPct / 100) - 1) * 100 : 0;
      const url = `https://dexscreener.com/${encodeURIComponent(p.chain)}/${encodeURIComponent(p.address)}`;
      const status = p.closedAt
        ? `closed ${day(p.closedAt)}: ${esc(p.exitReason ?? "")}`
        : `<span class="up">open</span>`;
      return `<tr>
<td data-v="${p.openedAt}">${day(p.openedAt)}</td><td>${esc(p.chain)}</td>
<td><a href="${esc(url)}" target="_blank" rel="noopener"><b>${esc(p.symbol)}</b></a>${p.migrated ? ' <span class="dim">(approx.)</span>' : ""}</td>
<td data-v="${p.entryPrice}">$${esc(p.entryPrice.toPrecision(4))}</td>
<td data-v="${p.lastPrice}">$${esc(p.lastPrice.toPrecision(4))}</td>
<td data-v="${ret}" class="${ret > 0 ? "up" : ret < 0 ? "down" : ""}">${ret === -100 ? "-100% (rugged)" : pctTxt(ret)}</td>
<td data-v="${(r.stakeUsd * ret) / 100}">${money((r.stakeUsd * ret) / 100)}</td>
<td>${status}</td>
</tr>`;
    })
    .join("");

  const t = e.trades;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Workflow Evaluation</title>
<style>
:root{--bg:#fff;--fg:#1a1a1a;--dim:#6b6b6b;--line:#e3e3e3;--head:#f5f5f5;--up:#0a7d32;--down:#c0262d;--chip:#f0f0f0}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#e8e8e8;--dim:#9a9a9a;--line:#2c2c2c;--head:#1d1d1d;--up:#4cc27a;--down:#f0636a;--chip:#222}}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:13px/1.4 system-ui,sans-serif}
h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:20px 0 8px}
.dim{color:var(--dim)}.up{color:var(--up)}.down{color:var(--down)}
.big{font-size:22px;font-weight:600;margin:12px 0 4px}.big small{font-size:13px;font-weight:400;color:var(--dim)}
.wrap{overflow-x:auto;border:1px solid var(--line);border-radius:6px}
table{border-collapse:collapse;width:100%}th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}
th{background:var(--head)}table.sortable th{cursor:pointer}a{color:inherit}
.chips span{display:inline-block;background:var(--chip);border-radius:10px;padding:2px 8px;margin:4px 4px 0 0}
</style></head><body>
<h1>Workflow evaluation</h1>
<div class="dim">${esc(day(Date.now()))} UTC · paper only, nothing was traded · not advice</div>
<p class="big ${e.pnl.total >= 0 ? "up" : "down"}">${money(e.pnl.total)} <small>total P&amp;L at $${r.stakeUsd} per entry match (${pctTxt(e.pnl.avgPct)} per trade on average)</small></p>
<div class="chips"><span>${t.total} paper trades</span><span>${t.won} won</span><span>${t.lost} lost</span><span>${t.rugged} rugged (total loss)</span><span>${t.open} still open</span><span>realized ${money(e.pnl.realized)}</span><span>open ${money(e.pnl.unrealized)}</span><span>${Object.keys(s.tokens).length} tokens tracked</span></div>
<div class="dim" style="margin-top:6px">Assumes ${r.roundTripCostPct}% round-trip fees + slippage. Exiting with liquidity under ${r.rugLiquidityPct}% of entry counts as -100%. Exits follow your exit rules, checked once per cycle.</div>
<h2>Do the rules pick better than other trending tokens? (buy &amp; hold from first listing)</h2>
<div class="wrap"><table><thead><tr><th></th><th colspan="4">Matched your entry rules</th><th colspan="4">Listed, didn't match</th></tr>
<tr><th>Horizon</th><th>n</th><th>Median</th><th>Positive</th><th>Rugged</th><th>n</th><th>Median</th><th>Positive</th><th>Rugged</th></tr></thead><tbody>${horizonRows}</tbody></table></div>
<h2>Paper trades</h2>
<div class="wrap"><table class="sortable"><thead><tr><th>Opened (UTC)</th><th>Chain</th><th>Token</th><th>Entry</th><th>Exit / now</th><th>Return</th><th>P&amp;L</th><th>Status</th></tr></thead><tbody>${tradeRows}</tbody></table></div>
<script>${SORTABLE_JS}</script></body></html>`;

  const file = join(process.cwd(), "state", "evaluation.html");
  await fs.writeFile(file, page);
  return file;
}

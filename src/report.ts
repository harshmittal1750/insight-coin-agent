import { promises as fs } from "fs";
import { join } from "path";
import { ChainRow, TokenRow } from "./scanner";
import { formatMarketCap } from "./utils/tokenUtils";

export interface ReportRow extends TokenRow {
  failures: string[]; // entry rules this token fails ([] = match)
}

// Token names/warnings come from strangers on-chain: escape everything, allow only DexScreener links.
export const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const safeUrl = (u: string): string => (/^https:\/\/dexscreener\.com\//.test(u) ? u : "");
const usd = formatMarketCap;
const pctCell = (n: number): string =>
  `<td data-v="${n}" class="${n > 0 ? "up" : n < 0 ? "down" : ""}">${n > 0 ? "+" : ""}${n.toFixed(1)}%</td>`;
const RISK = ["low", "medium", "high", "critical"];

/** Writes state/last-scan.json (raw) and state/last-scan.html (sortable table). Returns the HTML path. */
export async function writeScanReport(chains: ChainRow[], tokens: ReportRow[]): Promise<string> {
  const dir = join(process.cwd(), "state");
  await fs.mkdir(dir, { recursive: true });
  const at = new Date();
  await fs.writeFile(join(dir, "last-scan.json"), JSON.stringify({ at, chains, tokens }, null, 2));
  const file = join(dir, "last-scan.html");
  await fs.writeFile(file, html(at, chains, tokens));
  return file;
}

function html(at: Date, chains: ChainRow[], tokens: ReportRow[]): string {
  const matches = tokens.filter((t) => !t.failures.length).length;
  const unchecked = tokens.filter((t) => !t.security).length;

  const chainRows = chains
    .slice(0, 20)
    .map(
      (c) => `<tr><td>${esc(c.chain ?? `${c.llama} (unmapped)`)}</td><td data-v="${c.vol24h}">${usd(c.vol24h)}</td>` +
        `<td data-v="${c.momentum}" class="${c.momentum >= 1.5 ? "up" : ""}">${c.momentum.toFixed(2)}x</td><td>${c.scanned ? "yes" : ""}</td></tr>`
    )
    .join("");

  const tokenRows = tokens
    .map((t) => {
      const s = t.security;
      const canSell = !s ? "?" : s.scores.honeypot >= 100 ? "NO" : "yes";
      const ratio = t.sells1h ? t.buys1h / t.sells1h : t.buys1h;
      const url = safeUrl(t.url);
      const name = `<b>${esc(t.symbol)}</b><br><span class="dim">${esc(t.name)}</span>`;
      return `<tr>
<td>${esc(t.chain)}</td>
<td data-v="${esc(t.symbol)}">${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${name}</a>` : name}</td>
<td data-v="${t.ageHours ?? -1}">${t.ageHours === null ? "?" : t.ageHours < 48 ? `${t.ageHours.toFixed(0)}h` : `${(t.ageHours / 24).toFixed(0)}d`}</td>
<td data-v="${t.marketCap}">${usd(t.marketCap)}</td>
<td data-v="${t.liquidityUsd}">${usd(t.liquidityUsd)}</td>
<td data-v="${t.volume24h}">${usd(t.volume24h)}</td>
<td data-v="${t.volume1h}">${usd(t.volume1h)}</td>
${pctCell(t.change5m)}${pctCell(t.change1h)}${pctCell(t.change24h)}
<td data-v="${ratio}">${t.buys1h} / ${t.sells1h}</td>
<td data-v="${canSell}" class="${canSell === "NO" ? "bad" : canSell === "?" ? "dim" : "good"}">${canSell}</td>
<td data-v="${s ? RISK.indexOf(s.riskLevel) : 9}" class="risk-${esc(s?.riskLevel ?? "none")}">${esc(s?.riskLevel ?? "unchecked")}</td>
<td>${esc(s?.source ?? "")}</td>
<td class="warn">${(s?.warnings ?? []).map(esc).join("<br>")}</td>
<td data-v="${t.failures.length}">${t.failures.length ? `<span class="dim">${t.failures.map(esc).join("<br>")}</span>` : `<b class="good">match</b>`}</td>
<td class="addr">${esc(t.address)}</td>
</tr>`;
    })
    .join("");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Memecoin Scan</title>
<style>
:root{--bg:#fff;--fg:#1a1a1a;--dim:#6b6b6b;--line:#e3e3e3;--head:#f5f5f5;--up:#0a7d32;--down:#c0262d;--warn:#8a5a00;--chip:#f0f0f0}
@media (prefers-color-scheme:dark){:root{--bg:#141414;--fg:#e8e8e8;--dim:#9a9a9a;--line:#2c2c2c;--head:#1d1d1d;--up:#4cc27a;--down:#f0636a;--warn:#e0b050;--chip:#222}}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:13px/1.4 system-ui,sans-serif}
h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:20px 0 8px}
.dim{color:var(--dim)}.up,.good{color:var(--up)}.down,.bad{color:var(--down);font-weight:600}.warn{color:var(--warn);min-width:240px}
.wrap{overflow-x:auto;border:1px solid var(--line);border-radius:6px}
table{border-collapse:collapse;width:100%}th,td{padding:6px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;white-space:nowrap}
td.warn{white-space:normal}th{position:sticky;top:0;background:var(--head);cursor:pointer;user-select:none}th:hover{text-decoration:underline}
a{color:inherit}.addr{font:11px ui-monospace,monospace;color:var(--dim)}
.risk-low{color:var(--up)}.risk-medium{color:var(--warn)}.risk-high,.risk-critical{color:var(--down);font-weight:600}
.chips span{display:inline-block;background:var(--chip);border-radius:10px;padding:2px 8px;margin:4px 4px 0 0}
</style></head><body>
<h1>Memecoin scan</h1>
<div class="dim">${esc(at.toISOString().replace("T", " ").slice(0, 16))} UTC · data only, not advice · click a column to sort</div>
<div class="chips"><span>${tokens.length} tokens</span><span>${matches} match your entry rules</span><span>${unchecked} unchecked</span></div>
<h2>Hot chains (DefiLlama DEX volume)</h2>
<div class="wrap"><table class="sortable"><thead><tr><th>Chain</th><th>24h volume</th><th>vs 30d avg</th><th>Scanned</th></tr></thead><tbody>${chainRows}</tbody></table></div>
<h2>Tokens</h2>
<div class="wrap"><table class="sortable"><thead><tr><th>Chain</th><th>Token</th><th>Age</th><th>Mcap</th><th>Liquidity</th><th>Vol 24h</th><th>Vol 1h</th><th>5m</th><th>1h</th><th>24h</th><th>Buys / sells 1h</th><th>Can sell</th><th>Risk</th><th>Checked by</th><th>Warnings</th><th>Entry rules</th><th>Address</th></tr></thead><tbody>${tokenRows}</tbody></table></div>
<script>${SORTABLE_JS}</script></body></html>`;
}

/** Click a <th> of any table.sortable to sort by it (uses data-v when present). */
export const SORTABLE_JS = `document.querySelectorAll("table.sortable").forEach(function(t){t.querySelectorAll("th").forEach(function(th,i){var asc=false;th.addEventListener("click",function(){asc=!asc;var b=t.tBodies[0];Array.from(b.rows).sort(function(x,y){var a=x.cells[i],c=y.cells[i];var va=a.dataset.v!==undefined?a.dataset.v:a.textContent,vc=c.dataset.v!==undefined?c.dataset.v:c.textContent;var na=parseFloat(va),nc=parseFloat(vc);var r=(!isNaN(na)&&!isNaN(nc))?na-nc:String(va).localeCompare(String(vc));return asc?r:-r}).forEach(function(r){b.appendChild(r)})})})});`;

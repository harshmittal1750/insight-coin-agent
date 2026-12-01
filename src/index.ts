import { writeScanReport } from "./report";
import { scan } from "./scanner";
import { entryFailures } from "./signals";
import { formatMarketCap } from "./utils/tokenUtils";

const usd = (n: number): string => formatMarketCap(n);
const pct = (n: number): string => `${n > 0 ? "+" : ""}${n.toFixed(1)}`;
const age = (h: number | null): string =>
  h === null ? "?" : h < 48 ? `${h.toFixed(0)}h` : `${(h / 24).toFixed(0)}d`;

// One-shot scan: hot chains -> trending tokens -> market data -> honeypot/rug checks.
async function main(): Promise<void> {
  const { chains, tokens } = await scan();

  console.log("\nHot chains (DefiLlama DEX volume)");
  console.table(
    chains.slice(0, 20).map((c) => ({
      chain: c.chain ?? `${c.llama} (unmapped)`,
      vol24h: usd(c.vol24h),
      "vs 30d avg": `${c.momentum.toFixed(2)}x`,
      scanned: c.scanned ? "yes" : "",
    }))
  );

  console.log(`\nTrending tokens (${tokens.length})`);
  console.table(
    tokens.map((t) => ({
      chain: t.chain,
      symbol: t.symbol,
      age: age(t.ageHours),
      mcap: usd(t.marketCap),
      liq: usd(t.liquidityUsd),
      vol24h: usd(t.volume24h),
      "1h%": pct(t.change1h),
      "24h%": pct(t.change24h),
      "buys/sells 1h": `${t.buys1h}/${t.sells1h}`,
      canSell: !t.security ? "?" : t.security.scores.honeypot >= 100 ? "NO" : "yes",
      risk: t.security?.riskLevel ?? "unchecked",
      by: t.security?.source ?? "",
      top: (t.security?.warnings[0] ?? "").slice(0, 48),
      address: t.address,
    }))
  );

  const report = await writeScanReport(chains, tokens.map((t) => ({ ...t, failures: entryFailures(t) })));
  console.log(`\nFull report: ${report}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { geckoTerminalAPI } from "./services/market-data";
import { tokenSecurityChecker } from "./services/security";
import { formatMarketCap } from "./utils/tokenUtils";

// One-shot scan: trending + new pools across chains -> GoPlus contract check -> table.
// Starting point for the trading agent.
async function main(): Promise<void> {
  const found = await geckoTerminalAPI.getMultiChainTrendingTokens();
  const tokens = [...new Map(found.map((t) => [t.id, t])).values()];

  const security = await tokenSecurityChecker.checkMultipleTokens(
    tokens.map((t) => ({ network: t.network, address: t.address })),
  );

  console.table(
    tokens.map((t) => {
      const sec = security.get(`${t.network}:${t.address}`);
      return {
        chain: t.network,
        symbol: t.symbol,
        address: t.address,
        mcap: formatMarketCap(t.market_cap),
        liq: formatMarketCap(t.reserve_in_usd ?? 0),
        "5m%": t.price_change_5m?.toFixed(1),
        "1h%": t.price_change_1h.toFixed(1),
        "24h%": t.price_change_24h.toFixed(1),
        risk: sec?.riskLevel ?? "unchecked",
        warnings: sec?.warnings.length ?? 0,
      };
    }),
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

// Run: npm test   (offline: rule logic only)
import assert from "node:assert/strict";
import { entryMatch, exitTriggers, Tracked } from "./workflow";
import { TokenRow } from "./scanner";
import { SecurityCheckResult } from "./services/security/tokenSecurityChecker";

const sec = (riskLevel: SecurityCheckResult["riskLevel"], honeypot = 0): SecurityCheckResult => ({
  isScam: riskLevel === "high" || riskLevel === "critical",
  riskLevel,
  warnings: [],
  scores: { honeypot, buyTax: 0, sellTax: 0, ownershipRisk: 0, liquidityRisk: 0 },
  source: "rugcheck",
});

const token: TokenRow = {
  chain: "solana", address: "Mint111", symbol: "TEST", name: "Test",
  priceUsd: 0.001, liquidityUsd: 80_000, marketCap: 2_000_000,
  volume24h: 900_000, volume1h: 60_000, buys1h: 600, sells1h: 400,
  change5m: 2, change1h: 25, change24h: 80,
  ageHours: 10, socials: 2, boosted: false, url: "",
  security: sec("low"),
};

// Passes every entry rule
assert.ok(entryMatch(token));
// Each gate blocks on its own
assert.equal(entryMatch({ ...token, security: null }), null); // unchecked
assert.equal(entryMatch({ ...token, security: sec("low", 100) }), null); // can't sell
assert.equal(entryMatch({ ...token, security: sec("high") }), null);
assert.equal(entryMatch({ ...token, liquidityUsd: 5_000 }), null);
assert.equal(entryMatch({ ...token, ageHours: 0.2 }), null);
assert.equal(entryMatch({ ...token, ageHours: null }), null);
assert.equal(entryMatch({ ...token, buys1h: 300, sells1h: 400 }), null); // more sells than buys
assert.equal(entryMatch({ ...token, change1h: 400 }), null); // already vertical

const tracked: Tracked = { entryPrice: 0.001, peakPrice: 0.002, lastLiquidity: 80_000 };
const live = { ...token, priceUsd: 0.0011 };
assert.deepEqual(exitTriggers(live, { ...tracked, peakPrice: 0.0012 }, sec("low")), []);
// Rug: liquidity pulled since last check
assert.ok(exitTriggers({ ...live, liquidityUsd: 20_000 }, tracked, sec("low"))[0]!.startsWith("🚨 Liquidity"));
// Pair gone
assert.ok(exitTriggers(undefined, tracked, null)[0]!.startsWith("🚨 No live pair"));
// Sell check started failing after entry (tax raised / blacklist)
assert.ok(exitTriggers(live, tracked, sec("critical", 100)).some((r) => r.startsWith("🚨 Sell check")));
// Price rules
assert.ok(exitTriggers({ ...live, priceUsd: 0.0021 }, { ...tracked, peakPrice: 0.0021 }, null).some((r) => r.startsWith("Take-profit")));
assert.ok(exitTriggers({ ...live, priceUsd: 0.0006 }, tracked, null).some((r) => r.startsWith("Stop-loss")));
assert.ok(exitTriggers({ ...live, priceUsd: 0.0014 }, tracked, null).some((r) => r.startsWith("Trailing-stop")));
assert.ok(exitTriggers({ ...live, buys1h: 100, sells1h: 300 }, { ...tracked, peakPrice: 0.0011 }, null).some((r) => r.startsWith("Sell pressure")));

// Owner raised the sell tax after entry
const taxed = { ...sec("medium"), sellTaxPct: 12 };
assert.ok(exitTriggers(live, { ...tracked, peakPrice: 0.0011, sellTax: 0 }, taxed).some((r) => r.includes("Sell tax raised: 0% -> 12%")));
assert.ok(!exitTriggers(live, { ...tracked, peakPrice: 0.0011, sellTax: 10 }, taxed).some((r) => r.includes("Sell tax")));

console.log("workflow rules: ok");

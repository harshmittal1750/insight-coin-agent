// Run: npm test   (offline: exercises scoring only, no API calls)
import assert from "node:assert/strict";
import {
  tokenSecurityChecker as c,
  TokenSecurityData,
  SolanaTokenSecurityData,
} from "./tokenSecurityChecker";
import { analyzeHoneypotIs } from "./honeypotIs";
import { analyzeRugCheck } from "./rugCheck";
import { normAddr } from "../../utils/tokenUtils";
import { scanSource } from "./contractSource";

const off = { authority: [], status: "0" };
// Shape of a real graduated pump.fun token: every authority revoked
const clean: SolanaTokenSecurityData = {
  mintable: off,
  freezable: off,
  closable: off,
  balance_mutable_authority: off,
  non_transferable: "0",
  default_account_state: "1",
  default_account_state_upgradable: off,
  transfer_fee: {},
  transfer_fee_upgradable: off,
  transfer_hook: [],
  transfer_hook_upgradable: off,
  metadata_mutable: off,
  holders: [{ percent: "0.05", is_locked: 0 }],
  trusted_token: 0,
};

let r = c.analyzeSolanaData(clean);
assert.equal(r.riskLevel, "low");
assert.ok(c.isTokenSafe(r));

// Freeze authority = dev can freeze buyers => honeypot
r = c.analyzeSolanaData({ ...clean, freezable: { status: "1" } });
assert.equal(r.riskLevel, "critical");
assert.equal(r.scores.honeypot, 100);
assert.ok(!c.isTokenSafe(r));

// Frozen-by-default accounts => honeypot
r = c.analyzeSolanaData({ ...clean, default_account_state: "2" });
assert.equal(r.scores.honeypot, 100);

// Live mint authority alone: risky but still sellable
r = c.analyzeSolanaData({ ...clean, mintable: { status: "1" } });
assert.equal(r.riskLevel, "medium");
assert.ok(c.isTokenSafe(r));

// Whale concentration counts only unlocked holders
r = c.analyzeSolanaData({
  ...clean,
  holders: [{ percent: "0.9", is_locked: 1 }, { percent: "0.4", is_locked: 0 }],
});
assert.ok(r.warnings.some((w) => w.includes("40.0%")));

// Trusted tokens (e.g. USDC has freeze authority) are not flagged
r = c.analyzeSolanaData({ ...clean, freezable: { status: "1" }, trusted_token: 1 });
assert.equal(r.riskLevel, "low");

// Unchecked is never safe
assert.ok(!c.isTokenSafe(null));

// EVM honeypot flag
r = c.analyzeSecurityData({
  is_honeypot: "1",
  is_open_source: "1",
  lp_total_supply: "1",
  lp_holders: [],
} as unknown as TokenSecurityData);
assert.equal(r.riskLevel, "critical");
assert.ok(!c.isTokenSafe(r));

// EVM: blacklist function only counts while the contract has an owner
const evm = { is_open_source: "1", is_in_dex: "1", lp_total_supply: "0", lp_holders: [] };
r = c.analyzeSecurityData({ ...evm, is_blacklisted: "1", owner_address: "" } as unknown as TokenSecurityData);
assert.equal(r.riskLevel, "low"); // renounced (PEPE case); V3 pool with lp_total_supply 0 is fine too
r = c.analyzeSecurityData({ ...evm, is_blacklisted: "1", owner_address: "0x1381c63f11fe73998d80e2b42876c64362cf98ab" } as unknown as TokenSecurityData);
assert.equal(r.riskLevel, "medium");
// Pause / tax-change switches don't count once ownership is renounced (PEPE case)...
const switches = { ...evm, transfer_pausable: "1", slippage_modifiable: "1", anti_whale_modifiable: "1" };
assert.equal(c.analyzeSecurityData({ ...switches, owner_address: "0x0000000000000000000000000000000000000000" } as unknown as TokenSecurityData).riskLevel, "low");
// ...unless a hidden owner can still use them
assert.notEqual(c.analyzeSecurityData({ ...switches, owner_address: "", hidden_owner: "1" } as unknown as TokenSecurityData).riskLevel, "low");

// honeypot.is: real response shapes (SHADOWCOW honeypot, ELSA clean)
r = analyzeHoneypotIs({
  summary: { risk: "honeypot", flags: [{ flag: "extremely_high_taxes", description: "The taxes are extremely high. More text", severity: "critical" }] },
  honeypotResult: { isHoneypot: true, honeypotReason: "Honeypot detected" },
  simulationResult: { buyTax: 0, sellTax: 74.15 },
  holderAnalysis: { failed: "0", siphoned: "0" },
})!;
assert.equal(r.riskLevel, "critical");
assert.equal(r.scores.honeypot, 100);
assert.ok(r.warnings.some((w) => w.includes("sell 74.15%")));
// EVAA-like: flagged "honeypot" because 62/4496 holders fail, but a fresh buy->sell works at 0% tax
r = analyzeHoneypotIs({
  summary: { risk: "honeypot", flags: [] },
  honeypotResult: { isHoneypot: true, honeypotReason: "HONEYPOT DETECTED" },
  simulationSuccess: true,
  simulationResult: { buyTax: 0, sellTax: 0 },
  holderAnalysis: { holders: "4496", failed: "62", siphoned: "0" },
})!;
assert.equal(r.scores.honeypot, 0);
assert.equal(r.riskLevel, "high");
assert.ok(r.warnings.some((w) => w.includes("62/4496")));
// same flag with most holders stuck => unsellable
r = analyzeHoneypotIs({
  summary: { risk: "honeypot" },
  honeypotResult: { isHoneypot: true },
  simulationSuccess: true,
  holderAnalysis: { holders: "100", failed: "40" },
})!;
assert.equal(r.scores.honeypot, 100);
r = analyzeHoneypotIs({ summary: { risk: "low", flags: [] }, honeypotResult: { isHoneypot: false }, simulationResult: { buyTax: 0, sellTax: 0 } })!;
assert.equal(r.riskLevel, "low");
assert.ok(c.isTokenSafe(r));
assert.equal(analyzeHoneypotIs({}), null); // unsupported chain / no pair -> fall back

// RugCheck: FIGHT-like (mint authority + concentration) is risky but sellable; freeze authority is not
r = analyzeRugCheck({ lpLockedPct: 0, risks: [
  { name: "Mint Authority still enabled", level: "danger" },
  { name: "Top 10 holders high ownership", level: "danger" },
  { name: "Mutable metadata", level: "warn" },
] })!;
assert.equal(r.riskLevel, "high");
assert.equal(r.scores.honeypot, 0);
assert.ok(r.warnings[0]!.startsWith("🚨"));
r = analyzeRugCheck({ risks: [{ name: "Freeze Authority still enabled", level: "danger" }] })!;
assert.equal(r.scores.honeypot, 100);
assert.equal(analyzeRugCheck({ risks: [] })!.riskLevel, "low");

// Addresses: only EVM hex is case-insensitive
assert.equal(normAddr("0xABCDEF0000000000000000000000000000000001"), "0xabcdef0000000000000000000000000000000001");
assert.equal(normAddr("DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"), "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263");
assert.equal(normAddr("0x2::sui::SUI"), "0x2::sui::SUI");

// Source scan: finds owner trap functions in the project's own code only
const powers = scanSource({
  "contracts/Meme.sol": `
    contract Meme is ERC20, Ownable {
      function setFees(uint256 b, uint256 s) external onlyOwner { require(s <= 25, "cap"); sellFee = s; }
      function setBots(address[] calldata a, bool v) external onlyOwner { for (uint i; i < a.length; i++) { bots[a[i]] = v; } }
      function enableTrading() external { require(msg.sender == owner(), "no"); open = true; }
      function mint(address to, uint256 amt) public { _mint(to, amt); }
      function getFee() external view returns (uint256) { return sellFee; }
      // function setTax(uint256 t) external onlyOwner { tax = t; }
      function transfer(address to, uint256 amt) public override returns (bool) { return super.transfer(to, amt); }
    }`,
  "@openzeppelin/contracts/token/ERC20/extensions/ERC20Pausable.sol": `function pause() public onlyOwner { _pause(); }`,
});
assert.deepEqual(powers.map((p) => `${p.fn}:${p.gated}`), ["setFees:true", "setBots:true", "enableTrading:true", "mint:false"]);
assert.equal(powers[0]!.kind, "change taxes/fees");
assert.ok(powers[0]!.code.includes("s <= 25")); // body captured, so the cap can be read

console.log("security checks: ok");

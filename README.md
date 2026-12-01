# insight-coin-ai

Multi-chain memecoin scanner. Goal: find trending memecoins on every ecosystem, filter out
honeypots and scam contracts, and suggest entries/exits on tradeable rugs before the dev exits.

```bash
npm install
cp env.example .env   # all keys optional
npm run scan          # hot chains -> trending tokens -> market data -> honeypot/rug checks
npm test              # offline check of the security scoring
```

## Workflow (`npm run cycle`)

Reports only, never trades. Every decision is yours. One cycle (`src/workflow.ts`):

1. **Exit triggers** for what you hold, listed in `state/positions.json`:
   `[{ "chain": "base", "address": "0x…", "entryPrice": 0.0012 }]` (entryPrice optional).
   Fires on liquidity pulled, sell check failing, take-profit / stop-loss / trailing stop,
   sell pressure. 🚨 alerts repeat every cycle; the rest at most hourly.
2. **Entry matches** from a full scan every 15 min: sellable, risk ≤ medium, plus your
   liquidity / age / mcap / volume / buy-sell / momentum thresholds. Then a **contract check**
   (`security/deepCheck.ts`): GoPlus owner status + flags, verified source and proxy →
   implementation from Sourcify, and every callable owner function (from the ABI, inherited ones
   included) that can change taxes, block wallets, pause, mint, change limits/router, upgrade, or
   add bridge peers. Unverified source and upgradeable proxies are rejected by default. Flagged
   functions are saved to `state/contracts/` for reading.
   Held positions also fire when the **sell tax is raised** after entry.
3. **Paper evaluation** (`src/tracker.ts`, nothing is traded): every entry match opens a $100
   paper trade at the alert price, closed by your exit rules (liquidity pulled before the exit =
   -100%, 3% round-trip cost). Every listed token gets a price/liquidity point daily for 30 days,
   so matched vs non-matched tokens can be compared at day 1 / 7 / 30. Once a day the cycle prints
   a `DAILY EVALUATION` block and writes `state/evaluation.html`. Data: `state/tracker.json`.

All thresholds are placeholders in `src/config/rules.ts`; set your own.
State lives in `state/` (gitignored).

## Pipeline (`src/scanner.ts`)

1. **Hot chains** — DefiLlama DEX volume per chain, 24h vs 30-day average. Scans the top 6
   chains plus any chain surging above 1.5x its average.
2. **Candidates** — GeckoTerminal trending pools across *all* networks + per hot chain.
3. **Market data** — DexScreener: age, liquidity, volume, buys/sells, socials, boosts.
   Drops tokens under $10k liquidity / $25k daily volume, stables and wrapped tokens.
4. **Security** — best source per chain (`src/services/security/checkToken.ts`):
   honeypot.is buy/sell simulation on ETH/BSC/Base, RugCheck on Solana, GoPlus elsewhere
   and as fallback. `canSell = NO` means honeypot-type risk: money gets stuck.

Thresholds live in `SCAN` at the top of `src/scanner.ts`. Chain ids for every source live in
`src/config/chains.ts` — when the scan reports a busy chain as *unmapped*, add a row there.

## Sources (all free, no key)

| Source | File | Gives | Limit seen |
|---|---|---|---|
| DefiLlama | `market-data/defiLlama.ts` | DEX volume + momentum per chain | generous |
| GeckoTerminal | `market-data/geckoTerminalApi.ts` | trending/new pools, all networks, OHLCV, trades | harsh; auto-retries 429 |
| DexScreener | `market-data/dexScreener.ts` | per-token pair data, age, txns, socials | 300/min |
| CoinGecko | `market-data/priceFetcher.ts` | CEX-listed coins, meme categories | ~30/min |
| honeypot.is | `security/honeypotIs.ts` | real buy/sell simulation, taxes (ETH/BSC/Base) | not hit |
| RugCheck | `security/rugCheck.ts` | Solana authorities, concentration, LP lock | not hit |
| GoPlus | `security/tokenSecurityChecker.ts` | static contract flags, 46 chains | ~10/min, paced |
| Etherscan v2 | `security/contractVerifier.ts` | verified source, proxy detection | key |
| Nansen CLI | `nansen/nansenService.ts` | smart-money flows | key |

Also kept: `detection/` (surge + volume-spike detectors, OpenAI analyzer),
`market-data/fundingRateService.ts` (chainalphaai backend), `database/connection.ts` (MongoDB).

# insight-coin-ai

Multi-chain memecoin scanner. Goal: find trending memecoins, filter out honeypots and
scam contracts, and suggest entries/exits on tradeable rugs before the dev exits.

```bash
npm install
cp env.example .env   # all keys optional
npm run scan          # trending + new pools on all chains -> GoPlus check -> table
```

## Services (`src/services`)

| Area | File | Source | What it gives |
|---|---|---|---|
| market-data | `geckoTerminalApi.ts` | GeckoTerminal (free) | trending/new pools per chain, OHLCV, trades, pool info |
| market-data | `enhancedPriceFetcher.ts` | GeckoTerminal + CoinGecko | merged, filtered token list |
| market-data | `priceFetcher.ts` | CoinGecko | top/trending CEX coins |
| market-data | `fundingRateService.ts` | chainalphaai backend (Railway) | perp funding rates, annualised |
| security | `tokenSecurityChecker.ts` | GoPlus (free) | honeypot, buy/sell tax, mint, owner, LP lock → risk level |
| security | `contractVerifier.ts` | Etherscan v2 | verified source, proxy detection (EVM) |
| detection | `surgeDetector.ts` | — | 5m/1h/6h price-surge detection |
| detection | `volumeSpikeDetector.ts` | — | volume vs rolling average |
| detection | `aiAnalyzer.ts` | OpenAI | LLM read on a surge |
| nansen | `nansenService.ts` | Nansen CLI | smart-money / whale net flows |
| database | `connection.ts` | MongoDB | connection helper (optional) |

Shared token helpers (network detection, formatting, meme/stable/wrapped heuristics) live in
`src/utils/tokenUtils.ts`.

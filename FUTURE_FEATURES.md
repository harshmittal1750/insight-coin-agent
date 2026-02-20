# Future Engagement Features

Saved feature plans for later implementation. Features 2 (Stablecoin Depeg Alerts) and 3 (Volume Spike Alerts) are already implemented.

---

## 1. Fear & Greed Index — Daily Post

**API**: `https://api.alternative.me/fng/` (FREE, no key needed)
**Schedule**: Cron `0 8 * * *` (daily 08:00 UTC)

### Implementation
- **New file**: `src/services/market-data/fearGreedService.ts`
  - `fetchFearGreedIndex()` → returns `{ value, classification, timestamp, yesterday }`
- **Stat card**: New `generateFearGreedCard()` in `statCardGenerator.ts` — gauge/meter visual (0-100 scale), color-coded (red=fear, green=greed), shows yesterday's value for comparison
- **Orchestrator**: `executeFearGreedPost()` method
- **CLI**: `npm start feargreed`

### Tweet Format
```
Crypto Fear & Greed Index: 72 (Greed)

Yesterday: 68 (Greed)
Change: +4

#Crypto #Bitcoin #FearAndGreed
```

---

## 2. Liquidation Alerts — Real-time

**API**: CoinGlass `https://open-api-v3.coinglass.com/api/futures/liquidation/info` (needs API key — env var `COINGLASS_API_KEY`)
**Schedule**: Cron `*/5 * * * *` (every 5 min), only post when threshold exceeded

### Implementation
- **New file**: `src/services/market-data/liquidationService.ts`
  - Fetch aggregated liquidation data (1h window)
  - Alert threshold: >$50M total liquidations in 1 hour
  - Break down: longs vs shorts, top liquidated coin
- **Stat card**: New `generateLiquidationCard()` — horizontal bar showing longs vs shorts split
- **Config**: Add `coinglass.apiKey` to `src/config/index.ts`
- **Orchestrator**: `executeLiquidationCheck()` method
- **CLI**: `npm start liquidation`

### Tweet Format
```
LIQUIDATION ALERT

$85M liquidated in the last hour

Longs: $62M (73%)
Shorts: $23M (27%)

Top: BTC $38M, ETH $22M

BTC Price: $96,800

#Crypto #Liquidation #Bitcoin
```

---

## 3. Daily Market Recap — Morning Post

**API**: Existing CoinGecko `enhancedPriceFetcher` + Fear & Greed (from Feature 1)
**Schedule**: Cron `0 9 * * *` (daily 09:00 UTC)

### Implementation
- **New file**: `src/services/reporting/dailyRecapService.ts`
  - Fetch top 10 coins by market cap
  - Include: BTC dominance, total market cap, 24h change, Fear & Greed value
  - Format as clean summary
- **Stat card**: New `generateDailyRecapCard()` — clean card with top coins, green/red changes, mini summary
- **Orchestrator**: `executeDailyRecap()` method
- **CLI**: `npm start recap`

### Tweet Format
```
Daily Crypto Recap

BTC $97,200 (+2.3%)
ETH $3,450 (-0.8%)
SOL $185 (+5.1%)

Market Cap: $3.2T
BTC Dom: 52.4%
Fear/Greed: 72 (Greed)

#Crypto #Bitcoin #DailyRecap
```

---

## 4. Trending DEX Tokens — Every 6 Hours

**API**: Existing `geckoTerminalAPI.getTrendingPools()` (already implemented, never called)
**Schedule**: Cron `0 */6 * * *` (every 6 hours: 00, 06, 12, 18 UTC)

### Implementation
- **New file**: `src/services/reporting/trendingTokensService.ts`
  - Call `getTrendingPools()` across top chains (solana, base, ethereum)
  - Dedupe by token symbol, sort by volume
  - Filter: only tokens with >$100K 24h volume
- **Stat card**: New `generateTrendingCard()` — dark card with ranked list, chain icons
- **Orchestrator**: `executeTrendingPost()` method
- **CLI**: `npm start trending`

### Tweet Format
```
Trending on DEXs

1. $TOKEN1 +45% (Solana) $2.3M vol
2. $TOKEN2 +32% (Base) $1.8M vol
3. $TOKEN3 +28% (Eth) $900K vol

DYOR

#Trending #DeFi #Crypto
```

---

## Rate Limit Strategy
All features share the existing rate limit pool (17 tweets/day, 1/hour). Priority order when competing:
1. Stablecoin depeg alerts (rare, critical) ✅ Implemented
2. Liquidation alerts (time-sensitive)
3. Volume spike alerts (time-sensitive) ✅ Implemented
4. Surge alerts (existing, core feature)
5. Airdrop news (existing)
6. Fear & Greed / Recap / Trending (scheduled, can retry next slot)

## Files to Create (for remaining features)
| File | Purpose |
|------|---------|
| `src/services/market-data/fearGreedService.ts` | Fear & Greed API fetch |
| `src/services/market-data/liquidationService.ts` | CoinGlass liquidation data |
| `src/services/reporting/dailyRecapService.ts` | Daily market summary |
| `src/services/reporting/trendingTokensService.ts` | DEX trending aggregation |

## Files to Modify (for remaining features)
| File | Changes |
|------|---------|
| `src/types/index.ts` | Add interfaces for each feature's data |
| `src/config/index.ts` | Add `coinglass.apiKey` config |
| `src/services/social/twitterBot.ts` | Add posting methods |
| `src/services/social/telegramBot.ts` | Add alert methods |
| `src/services/social/statCardGenerator.ts` | Add card generators |
| `src/bot/orchestrator.ts` | Add execution methods |
| `src/index.ts` | Add cron schedules + CLI commands |
| Barrel export files | Update exports |

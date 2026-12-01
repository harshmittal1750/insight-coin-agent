// YOUR rules. These numbers are placeholders - set your own.
// The workflow only reports when a rule fires; every trade decision is yours.
export const RULES = {
  scanEveryMin: 15, // full multi-chain scan (takes ~4-5 min on free APIs)
  realertAfterHours: 6, // don't repeat the same entry match sooner than this

  // Entry match: ALL must hold (only tokens that passed the sellability check)
  entry: {
    maxRisk: "medium" as "low" | "medium",
    minLiquidityUsd: 30_000,
    minAgeHours: 1,
    maxAgeHours: 72,
    maxMarketCap: 20_000_000,
    minVolume1hUsd: 20_000,
    minBuySellRatio1h: 1.2, // buys / sells in the last hour
    minChange1h: 5, // % price change in the last hour
    maxChange1h: 150,
    // Contract check (EVM), runs only on tokens that passed everything above
    requireVerifiedSource: true, // unverified code = can't see what it does
    allowUpgradeableProxy: false, // proxy = code can be swapped after you buy
  },

  // Exit trigger on tokens listed in state/positions.json: ANY one fires
  exit: {
    takeProfitPct: 100, // vs your entry price
    stopLossPct: -30, // vs your entry price
    trailingStopPct: -25, // vs the highest price since you entered
    liquidityDropPct: -25, // vs the previous check (rug in progress)
    maxSellBuyRatio1h: 1.5, // sells / buys in the last hour
    sellTaxRisePct: 5, // sell tax went up this many points since you entered
  },

  // Paper evaluation - nothing is traded. Every listed token is tracked daily for trackDays;
  // every entry match opens a paper trade closed by the exit rules above.
  paper: {
    stakeUsd: 100, // per entry match
    roundTripCostPct: 3, // DEX fees + slippage for buy + sell (placeholder)
    rugLiquidityPct: 20, // exiting with liquidity below this % of entry = total loss
    trackDays: 30,
  },
};

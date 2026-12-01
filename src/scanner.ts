import { CHAINS, chainByGt, chainByLlama } from "./config/chains";
import { ChainHeat, getChainHeat } from "./services/market-data/defiLlama";
import { DexToken, getDexTokens } from "./services/market-data/dexScreener";
import { geckoTerminalAPI } from "./services/market-data/geckoTerminalApi";
import { checkToken } from "./services/security/checkToken";
import { SecurityCheckResult } from "./services/security/tokenSecurityChecker";
import { logger } from "./utils/logger";
import { isLikelyStablecoin, isLikelyWrappedToken, normAddr } from "./utils/tokenUtils";

// ponytail: fixed thresholds; tune here
export const SCAN = {
  topChains: 6, // scan the N mapped chains with the most 24h DEX volume...
  surgeMomentum: 1.5, // ...plus any chain trading above 1.5x its 30d average
  surgeMinVolume: 5_000_000, // ...with at least $5M/day
  globalPages: 3, // GeckoTerminal all-network trending pages (20 pools each)
  duration: "1h", // trending window: 5m | 1h | 6h | 24h
  minLiquidityUsd: 10_000,
  minVolume24h: 25_000,
};

export interface ChainRow extends ChainHeat {
  chain: string | undefined; // our key in CHAINS; undefined = unmapped
  scanned: boolean;
}

export interface TokenRow extends DexToken {
  security: SecurityCheckResult | null; // null = unchecked
}

export async function scan(): Promise<{ chains: ChainRow[]; tokens: TokenRow[] }> {
  // 1. Which chains are hot (DefiLlama DEX volume + momentum)
  const heat = await getChainHeat();
  const mapped = heat.filter((h) => chainByLlama(h.llama));
  const hot = new Set(
    [
      ...mapped.slice(0, SCAN.topChains),
      ...mapped.filter((h) => h.momentum >= SCAN.surgeMomentum && h.vol24h >= SCAN.surgeMinVolume),
    ].map((h) => chainByLlama(h.llama)!)
  );
  if (hot.size === 0) ["solana", "base", "bsc"].forEach((c) => hot.add(c)); // DefiLlama down

  // 2. Candidates: trending across all networks + trending on each hot chain
  const pools: Array<[string | null, Awaited<ReturnType<typeof geckoTerminalAPI.getTrending>>]> = [];
  for (let page = 1; page <= SCAN.globalPages; page++) {
    pools.push([null, await geckoTerminalAPI.getTrending(null, page, SCAN.duration)]);
  }
  for (const chain of hot) {
    pools.push([CHAINS[chain]!.gt, await geckoTerminalAPI.getTrending(CHAINS[chain]!.gt, 1, SCAN.duration)]);
  }

  const byChain = new Map<string, Set<string>>();
  const unmapped = new Set<string>();
  for (const [net, list] of pools) {
    for (const pool of list) {
      const gt = pool.relationships.network?.data.id ?? net;
      const chain = gt && chainByGt(gt);
      if (!gt || !chain) {
        if (gt) unmapped.add(gt);
        continue;
      }
      const address = pool.relationships.base_token.data.id.slice(gt.length + 1);
      byChain.set(chain, (byChain.get(chain) ?? new Set()).add(address));
    }
  }
  if (unmapped.size) logger.warn(`Trending on unmapped GeckoTerminal networks: ${[...unmapped].join(", ")}`);

  // 3. Market data + filters
  const tokens: TokenRow[] = [];
  for (const [chain, addresses] of byChain) {
    const market = await getDexTokens(chain, [...addresses]);
    for (const address of addresses) {
      const t = market.get(normAddr(address));
      if (
        !t ||
        t.liquidityUsd < SCAN.minLiquidityUsd ||
        t.volume24h < SCAN.minVolume24h ||
        isLikelyStablecoin(t.symbol, t.name) ||
        isLikelyWrappedToken(t.symbol, t.name)
      ) continue;
      tokens.push({ ...t, security: null });
    }
  }

  // 4. Security, sequential (GoPlus fallback is rate limited)
  for (const t of tokens) t.security = await checkToken(t.chain, t.address);

  // Unsellable (honeypot, sell reverts, >=50% sell tax, holder funds siphoned) never reach the list.
  // Unchecked chains (security null) stay, marked "?".
  const listed = tokens.filter((t) => !t.security || t.security.scores.honeypot < 100);
  if (listed.length < tokens.length) logger.info(`Dropped ${tokens.length - listed.length} unsellable tokens`);

  const rank = (t: TokenRow): number =>
    t.security ? ["low", "medium", "high", "critical"].indexOf(t.security.riskLevel) : 4;
  listed.sort((a, b) => rank(a) - rank(b) || b.volume24h - a.volume24h);

  const chains = heat.map((h) => {
    const chain = chainByLlama(h.llama);
    return { ...h, chain, scanned: !!chain && byChain.has(chain) };
  });
  return { chains, tokens: listed };
}

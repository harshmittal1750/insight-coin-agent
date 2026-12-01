import axios from "axios";
import { logger } from "../../utils/logger";
import { normAddr } from "../../utils/tokenUtils";

// DexScreener: free, no key, every chain. 300 req/min on pair/token endpoints.
// Terms forbid building a competing product on it.
export interface DexToken {
  chain: string; // DexScreener chainId
  address: string;
  symbol: string;
  name: string;
  priceUsd: number;
  liquidityUsd: number;
  marketCap: number;
  volume24h: number;
  volume1h: number;
  buys1h: number;
  sells1h: number;
  change5m: number;
  change1h: number;
  change24h: number;
  ageHours: number | null; // since the token's first pair was created
  socials: number; // linked socials + websites
  boosted: boolean; // someone is paying DexScreener to promote it
  url: string;
}

interface Pair {
  baseToken: { address: string; symbol: string; name: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  marketCap?: number;
  fdv?: number;
  volume?: Record<string, number>;
  txns?: Record<string, { buys: number; sells: number }>;
  priceChange?: Record<string, number>;
  pairCreatedAt?: number;
  url: string;
  info?: { socials?: unknown[]; websites?: unknown[] };
  boosts?: { active?: number };
}

/**
 * Market data for tokens on one chain, keyed by normAddr(address).
 * Uses each token's most liquid pair; age comes from its oldest pair.
 */
export async function getDexTokens(
  chain: string,
  addresses: string[]
): Promise<Map<string, DexToken>> {
  const out = new Map<string, DexToken>();

  for (let i = 0; i < addresses.length; i += 30) {
    const batch = addresses.slice(i, i + 30);
    let pairs: Pair[];
    try {
      ({ data: pairs } = await axios.get(
        `https://api.dexscreener.com/tokens/v1/${chain}/${batch.join(",")}`,
        { timeout: 15000 }
      ));
    } catch (error) {
      logger.warn(`DexScreener ${chain} failed: ${(error as Error).message}`);
      continue;
    }

    const byToken = new Map<string, Pair[]>();
    for (const p of pairs ?? []) {
      const key = normAddr(p.baseToken.address);
      byToken.set(key, [...(byToken.get(key) ?? []), p]);
    }

    for (const [key, ps] of byToken) {
      const best = ps.reduce((a, b) => ((b.liquidity?.usd ?? 0) > (a.liquidity?.usd ?? 0) ? b : a));
      const created = Math.min(...ps.map((p) => p.pairCreatedAt ?? Infinity));
      out.set(key, {
        chain,
        address: best.baseToken.address,
        symbol: best.baseToken.symbol,
        name: best.baseToken.name,
        priceUsd: parseFloat(best.priceUsd ?? "0") || 0,
        liquidityUsd: best.liquidity?.usd ?? 0,
        marketCap: best.marketCap ?? best.fdv ?? 0,
        volume24h: best.volume?.h24 ?? 0,
        volume1h: best.volume?.h1 ?? 0,
        buys1h: best.txns?.h1?.buys ?? 0,
        sells1h: best.txns?.h1?.sells ?? 0,
        change5m: best.priceChange?.m5 ?? 0,
        change1h: best.priceChange?.h1 ?? 0,
        change24h: best.priceChange?.h24 ?? 0,
        ageHours: Number.isFinite(created) ? (Date.now() - created) / 3_600_000 : null,
        socials: (best.info?.socials?.length ?? 0) + (best.info?.websites?.length ?? 0),
        boosted: (best.boosts?.active ?? 0) > 0,
        url: best.url,
      });
    }
  }
  return out;
}

/** getDexTokens for tokens across chains, keyed by tokenKey(chain, address). */
export async function getDexTokensMulti(
  items: Array<{ chain: string; address: string }>
): Promise<Map<string, DexToken>> {
  const byChain = new Map<string, string[]>();
  for (const { chain, address } of items) byChain.set(chain, [...(byChain.get(chain) ?? []), address]);
  const out = new Map<string, DexToken>();
  for (const [chain, addresses] of byChain) {
    for (const [addr, t] of await getDexTokens(chain, addresses)) out.set(`${chain}:${addr}`, t);
  }
  return out;
}

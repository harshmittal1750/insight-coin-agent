// Every ecosystem the scanner covers. Key = DexScreener chainId.
//   gt         GeckoTerminal network id
//   llama      DefiLlama chain key (DEX volume / momentum)
//   goplus     GoPlus chain id (static contract flags) - omitted where unsupported
//   honeypotIs honeypot.is chainID (real buy/sell simulation) - ETH/BSC/Base only
// A hot chain shows up as "unmapped" in the scan output? Add a row here.
export interface ChainIds {
  gt: string;
  llama: string;
  goplus?: string;
  honeypotIs?: number;
  evmChainId?: number; // only where goplus id isn't already the numeric EVM chain id
}

export const CHAINS: Record<string, ChainIds> = {
  solana: { gt: "solana", llama: "solana", goplus: "solana" },
  ethereum: { gt: "eth", llama: "ethereum", goplus: "1", honeypotIs: 1 },
  bsc: { gt: "bsc", llama: "bsc", goplus: "56", honeypotIs: 56 },
  base: { gt: "base", llama: "base", goplus: "8453", honeypotIs: 8453 },
  robinhood: { gt: "robinhood", llama: "robinhood", goplus: "4663" },
  hyperevm: { gt: "hyperevm", llama: "hyperliquid", evmChainId: 999 },
  elysium: { gt: "elysium", llama: "elysium" },
  monad: { gt: "monad", llama: "monad", goplus: "143" },
  tron: { gt: "tron", llama: "tron", goplus: "tron" },
  sui: { gt: "sui-network", llama: "sui" },
  ton: { gt: "ton", llama: "ton" },
  arbitrum: { gt: "arbitrum", llama: "arbitrum", goplus: "42161" },
  polygon: { gt: "polygon_pos", llama: "polygon", goplus: "137" },
  avalanche: { gt: "avax", llama: "avax", goplus: "43114" },
  optimism: { gt: "optimism", llama: "optimism", goplus: "10" },
  unichain: { gt: "unichain", llama: "unichain", goplus: "130" },
  sonic: { gt: "sonic", llama: "sonic", goplus: "146" },
  abstract: { gt: "abstract", llama: "abstract", goplus: "2741" },
  berachain: { gt: "berachain", llama: "berachain", goplus: "80094" },
  ink: { gt: "ink", llama: "ink", evmChainId: 57073 },
  plasma: { gt: "plasma", llama: "plasma", goplus: "9745" },
  mantle: { gt: "mantle", llama: "mantle", goplus: "5000" },
  seiv2: { gt: "sei-evm", llama: "sei", evmChainId: 1329 },
};

export const chainByGt = (gt: string): string | undefined =>
  Object.keys(CHAINS).find((k) => CHAINS[k]?.gt === gt);

export const chainByLlama = (llama: string): string | undefined =>
  Object.keys(CHAINS).find((k) => CHAINS[k]?.llama === llama);

/** Numeric EVM chain id (for Sourcify etc.); undefined for Solana, Tron, TON, Sui, unknown. */
export const evmChainId = (chain: string): number | undefined => {
  const c = CHAINS[chain];
  return c?.evmChainId ?? (c?.goplus && /^\d+$/.test(c.goplus) ? Number(c.goplus) : undefined);
};

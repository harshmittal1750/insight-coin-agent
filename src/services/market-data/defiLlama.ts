import axios from "axios";
import { logger } from "../../utils/logger";

export interface ChainHeat {
  llama: string; // DefiLlama chain key
  vol24h: number; // DEX volume, last 24h (USD)
  avg30d: number; // average daily DEX volume over 30d (USD)
  momentum: number; // vol24h / avg30d; > 1 = heating up
}

type Breakdown = Record<string, Record<string, unknown>> | undefined;

/** DEX volume per chain, every chain DefiLlama tracks, in one call. Sorted by 24h volume. */
export async function getChainHeat(): Promise<ChainHeat[]> {
  try {
    const { data } = await axios.get("https://api.llama.fi/overview/dexs", {
      params: { excludeTotalDataChart: true, excludeTotalDataChartBreakdown: true },
      timeout: 60000,
    });

    const v24 = new Map<string, number>();
    const v30 = new Map<string, number>();
    const add = (into: Map<string, number>, breakdown: Breakdown): void => {
      for (const [chain, dexes] of Object.entries(breakdown ?? {})) {
        for (const v of Object.values(dexes)) {
          if (typeof v === "number") into.set(chain, (into.get(chain) ?? 0) + v);
        }
      }
    };
    for (const p of data.protocols ?? []) {
      add(v24, p.breakdown24h);
      add(v30, p.breakdown30d);
    }

    return [...v24]
      .map(([llama, vol24h]) => {
        const avg30d = (v30.get(llama) ?? 0) / 30;
        return { llama, vol24h, avg30d, momentum: avg30d ? vol24h / avg30d : 0 };
      })
      .sort((a, b) => b.vol24h - a.vol24h);
  } catch (error) {
    logger.warn(`DefiLlama chain heat failed: ${(error as Error).message}`);
    return [];
  }
}

import { execFile } from "child_process";
import { config } from "../../config";
import { logger } from "../../utils/logger";
import { getEnhancedTokenInfo } from "../../utils/tokenUtils";
import {
  SurgeDetection,
  NansenFlowIntelligence,
  NansenSmartMoneyData,
  NansenCLIError,
} from "../../types";

// Map GeckoTerminal network identifiers to Nansen chain names
const GECKO_TO_NANSEN_CHAIN: Record<string, string> = {
  eth: "ethereum",
  ethereum: "ethereum",
  solana: "solana",
  sol: "solana",
  base: "base",
  bsc: "bnb",
  arbitrum: "arbitrum",
  polygon_pos: "polygon",
  polygon: "polygon",
  optimism: "optimism",
  avax: "avalanche",
  linea: "linea",
  scroll: "scroll",
  mantle: "mantle",
};

export class NansenService {
  /**
   * Map a GeckoTerminal network name to a Nansen chain name
   */
  private getNansenChain(geckoNetwork: string): string | null {
    return GECKO_TO_NANSEN_CHAIN[geckoNetwork.toLowerCase()] ?? null;
  }

  /**
   * Execute a nansen CLI command and return stdout
   */
  private execCli(args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        config.nansen.cliPath,
        args,
        { timeout: config.nansen.timeoutMs },
        (error, stdout, stderr) => {
          if (error) {
            reject(
              new NansenCLIError(
                `CLI failed: ${error.message}${stderr ? ` | ${stderr}` : ""}`,
              ),
            );
            return;
          }
          resolve(stdout);
        },
      );
    });
  }

  /**
   * Fetch flow intelligence for a token (Basic tier: $0.01/call)
   * Returns net flow by wallet category: smart traders, whales, funds, fresh wallets
   */
  private async getFlowIntelligence(
    tokenAddress: string,
    chain: string,
  ): Promise<NansenFlowIntelligence | null> {
    try {
      const stdout = await this.execCli([
        "research",
        "token",
        "flow-intelligence",
        "--token",
        tokenAddress,
        "--chain",
        chain,
      ]);

      const parsed = JSON.parse(stdout);

      // CLI returns { success, data: { data: [...] } } or plain array/object
      let flows: Record<string, unknown>[];
      if (parsed?.success === false) {
        logger.warn(`Nansen API returned error: ${parsed?.error ?? "unknown"}`);
        return null;
      }
      const inner = parsed?.data?.data ?? parsed?.data ?? parsed;
      flows = Array.isArray(inner) ? inner : [inner];
      if (flows.length === 0) return null;

      // Aggregate flows across entries
      let smartTrader = 0;
      let whale = 0;
      let fund = 0;
      let freshWallets = 0;

      for (const flow of flows) {
        // Handle various field naming conventions from the CLI
        const num = (key: string): number => {
          const val = flow[key];
          return typeof val === "number" ? val : 0;
        };
        smartTrader += num("smart_trader_net_flow_usd");
        whale += num("whale_net_flow_usd");
        fund += num("top_pnl_net_flow_usd"); // "top PnL" wallets = fund-like smart money
        freshWallets += num("fresh_wallets_net_flow_usd");
      }

      return {
        smartTraderNetFlowUsd: smartTrader,
        whaleNetFlowUsd: whale,
        fundNetFlowUsd: fund,
        freshWalletsNetFlowUsd: freshWallets,
        totalSmartMoneyNetFlowUsd: smartTrader + whale + fund,
      };
    } catch (error) {
      logger.warn(
        `Nansen flow-intelligence failed for ${tokenAddress} on ${chain}:`,
        error,
      );
      return null;
    }
  }

  /**
   * Interpret raw flow data into a human-readable signal
   */
  private interpretSignal(flowData: NansenFlowIntelligence): {
    signal: "accumulating" | "distributing" | "neutral";
    confidence: number;
    summary: string;
  } {
    const total = flowData.totalSmartMoneyNetFlowUsd;
    const THRESHOLD = 100_000; // $100K minimum to consider meaningful

    let signal: "accumulating" | "distributing" | "neutral";
    let confidence: number;

    if (total > THRESHOLD) {
      signal = "accumulating";
      confidence = Math.min(0.9, Math.abs(total) / 5_000_000);
    } else if (total < -THRESHOLD) {
      signal = "distributing";
      confidence = Math.min(0.9, Math.abs(total) / 5_000_000);
    } else {
      signal = "neutral";
      confidence = 0.3;
    }

    // Boost confidence if multiple categories agree in direction
    const categories = [
      flowData.smartTraderNetFlowUsd,
      flowData.whaleNetFlowUsd,
      flowData.fundNetFlowUsd,
    ];
    const agreeing = categories.filter(
      (v) => Math.sign(v) === Math.sign(total),
    ).length;

    if (agreeing >= 3) confidence = Math.min(1.0, confidence + 0.15);
    else if (agreeing >= 2) confidence = Math.min(1.0, confidence + 0.05);

    confidence = Math.min(0.95, confidence);

    // Build summary
    const formatFlow = (val: number): string => {
      const abs = Math.abs(val);
      const sign = val >= 0 ? "+" : "-";
      if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
      if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`;
      return `${sign}$${abs.toFixed(0)}`;
    };

    let summary: string;
    if (signal === "neutral") {
      summary = "Smart money neutral -- mixed signals";
    } else {
      const parts: string[] = [];
      if (Math.abs(flowData.fundNetFlowUsd) > 10_000)
        parts.push(`Funds ${formatFlow(flowData.fundNetFlowUsd)}`);
      if (Math.abs(flowData.smartTraderNetFlowUsd) > 10_000)
        parts.push(
          `Smart Traders ${formatFlow(flowData.smartTraderNetFlowUsd)}`,
        );
      if (Math.abs(flowData.whaleNetFlowUsd) > 10_000)
        parts.push(`Whales ${formatFlow(flowData.whaleNetFlowUsd)}`);

      const detail = parts.length > 0 ? ` (${parts.join(", ")})` : "";
      summary = `Smart money net ${signal === "accumulating" ? "inflow" : "outflow"} ${formatFlow(total)}${detail}`;
    }

    return { signal, confidence, summary };
  }

  /**
   * Enrich a single surge with Nansen smart money data.
   * Returns the surge with smartMoney attached, or unchanged on failure/skip.
   */
  public async enrichSurge(surge: SurgeDetection): Promise<SurgeDetection> {
    if (!config.nansen.enabled) return surge;

    try {
      // Extract network and address from GeckoTerminal token ID
      const enhancedInfo = getEnhancedTokenInfo(surge.token);
      if (!enhancedInfo?.network || !enhancedInfo?.address) {
        return surge; // CoinGecko top coins — no contract address
      }

      // Map to Nansen chain name
      const nansenChain = this.getNansenChain(enhancedInfo.network);
      if (!nansenChain) {
        logger.debug(
          `Nansen: unsupported chain ${enhancedInfo.network} for ${surge.token.symbol}`,
        );
        return surge;
      }

      // Fetch flow intelligence
      const flowData = await this.getFlowIntelligence(
        enhancedInfo.address,
        nansenChain,
      );
      if (!flowData) return surge;

      // Interpret signal
      const { signal, confidence, summary } = this.interpretSignal(flowData);

      const smartMoney: NansenSmartMoneyData = {
        flowIntelligence: flowData,
        signal,
        signalConfidence: confidence,
        summary,
        fetchedAt: new Date(),
      };

      return { ...surge, smartMoney };
    } catch (error) {
      logger.warn(
        `Nansen enrichment failed for ${surge.token.symbol} (non-critical):`,
        error,
      );
      return surge;
    }
  }

  /**
   * Enrich multiple surges. Processes sequentially to avoid rate limiting.
   * When enrichHighSignificanceOnly is true, only enriches medium/high significance surges.
   */
  public async enrichSurges(
    surges: SurgeDetection[],
  ): Promise<SurgeDetection[]> {
    if (!config.nansen.enabled) return surges;

    const results: SurgeDetection[] = [];

    for (const surge of surges) {
      if (
        config.nansen.enrichHighSignificanceOnly &&
        surge.significance === "low"
      ) {
        results.push(surge);
        continue;
      }
      results.push(await this.enrichSurge(surge));
    }

    return results;
  }
}

export const nansenService = new NansenService();

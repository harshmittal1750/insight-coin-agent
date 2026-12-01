import axios from "axios";
import { logger } from "../../utils/logger";
import { SecurityCheckResult } from "./tokenSecurityChecker";

// honeypot.is runs a real buy + sell on a fork and reports actual taxes and per-holder sell results.
// Free, no key. ETH (1), BSC (56), Base (8453) only; other chains answer 400 "Invalid chain".
export interface HoneypotIsResponse {
  summary?: {
    risk?: string; // very_low | low | medium | high | very_high | honeypot | unknown
    flags?: Array<{ flag: string; description: string; severity: string }>;
  };
  honeypotResult?: { isHoneypot: boolean; honeypotReason?: string };
  simulationSuccess?: boolean;
  simulationResult?: { buyTax?: number; sellTax?: number };
  holderAnalysis?: { holders?: string; failed?: string; siphoned?: string; highestTax?: number };
}

const LEVEL: Record<string, SecurityCheckResult["riskLevel"]> = {
  very_low: "low",
  low: "low",
  medium: "medium",
  high: "high",
  very_high: "high",
  honeypot: "critical",
};

export function analyzeHoneypotIs(d: HoneypotIsResponse): SecurityCheckResult | null {
  const level = LEVEL[d.summary?.risk ?? ""];
  if (!level) return null; // unknown / no pair found -> let the caller fall back

  const isHoneypot = d.honeypotResult?.isHoneypot === true;
  const buyTax = d.simulationResult?.buyTax ?? 0;
  const sellTax = d.simulationResult?.sellTax ?? 0;
  const holders = parseInt(d.holderAnalysis?.holders ?? "0") || 0;
  const failed = parseInt(d.holderAnalysis?.failed ?? "0") || 0;
  const siphoned = parseInt(d.holderAnalysis?.siphoned ?? "0") || 0;
  const failRate = holders ? failed / holders : 0;

  // honeypot.is says "honeypot" even when ~1% of holders can't sell (blacklisted / vesting
  // wallets) while a fresh buy->sell goes through at 0% tax. For us the question is whether
  // a NEW buyer can get out, so only call it unsellable on these:
  // ponytail: 20% stuck-holder cutoff is a guess; tune once we have rug outcomes
  const cannotSell =
    sellTax >= 50 ||
    siphoned > 0 ||
    (isHoneypot && (d.simulationSuccess !== true || failRate >= 0.2));
  const riskLevel = level === "critical" && !cannotSell ? "high" : level;

  const warnings: string[] = [];
  if (cannotSell) {
    const why =
      sellTax >= 50 ? `sell tax ${sellTax}%`
      : siphoned > 0 ? `contract took tokens out of ${siphoned} holder wallet(s)`
      : d.honeypotResult?.honeypotReason ?? "simulated sell failed";
    warnings.push(`🚨 HONEYPOT: ${why}`);
  }
  if (sellTax > 10 || buyTax > 10) warnings.push(`⚠️ Tax buy ${buyTax}% / sell ${sellTax}%`);
  if (failed > 0) {
    const icon = failRate >= 0.01 ? "🚨" : "⚠️";
    warnings.push(`${icon} ${failed}/${holders} holders (${(failRate * 100).toFixed(1)}%) can't sell`);
  }
  for (const f of d.summary?.flags ?? []) {
    const icon = f.severity === "critical" || f.severity === "high" ? "🚨" : "⚠️";
    warnings.push(`${icon} ${f.description.split(". ")[0]}`);
  }

  return {
    isScam: riskLevel === "high" || riskLevel === "critical",
    riskLevel,
    warnings,
    scores: {
      honeypot: cannotSell ? 100 : 0,
      buyTax: Math.min(buyTax * 5, 100),
      sellTax: Math.min(sellTax * 5, 100),
      ownershipRisk: 0,
      liquidityRisk: 0,
    },
    source: "honeypot.is",
    sellTaxPct: sellTax,
    details: d,
  };
}

export async function checkHoneypotIs(
  address: string,
  chainId: number
): Promise<SecurityCheckResult | null> {
  try {
    logger.info(`🔍 honeypot.is ${chainId} ${address}`);
    const { data } = await axios.get("https://api.honeypot.is/v2/IsHoneypot", {
      params: { address, chainID: chainId },
      timeout: 30000,
    });
    return analyzeHoneypotIs(data);
  } catch (error) {
    logger.warn(`honeypot.is failed for ${address}: ${(error as Error).message}`);
    return null;
  }
}

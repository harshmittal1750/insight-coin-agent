import axios from "axios";
import { logger } from "../../utils/logger";
import { riskLevelFor, SecurityCheckResult } from "./tokenSecurityChecker";

// RugCheck (Solana): authorities, holder concentration, LP lock, insider networks. Free, no key.
export interface RugCheckSummary {
  score_normalised?: number;
  lpLockedPct?: number;
  risks?: Array<{ name: string; value?: string; level: string }>;
}

// Risks that can stop you from selling (or let the dev take your tokens)
const BLOCKS_SELL = /freeze authority|non.?transferable|permanent delegate/i;

export function analyzeRugCheck(d: RugCheckSummary): SecurityCheckResult | null {
  if (!Array.isArray(d.risks)) return null;

  // ponytail: flat weights (danger 40, warn 10); tune against tokens that actually rugged
  let score = 0;
  let cannotSell = false;
  const risks = [...d.risks].sort((a, b) => Number(b.level === "danger") - Number(a.level === "danger"));
  const warnings = risks.map((r) => {
    const blocks = BLOCKS_SELL.test(r.name);
    cannotSell ||= blocks;
    score += blocks ? 100 : r.level === "danger" ? 40 : r.level === "warn" ? 10 : 0;
    return `${r.level === "danger" ? "🚨" : "⚠️"} ${r.name}${r.value ? ` (${r.value})` : ""}`;
  });

  return {
    isScam: score >= 60,
    riskLevel: riskLevelFor(score),
    warnings,
    scores: {
      honeypot: cannotSell ? 100 : 0,
      buyTax: 0,
      sellTax: 0,
      ownershipRisk: 0,
      liquidityRisk: Math.max(0, 100 - (d.lpLockedPct ?? 100)),
    },
    source: "rugcheck",
    details: d,
  };
}

export async function checkRugCheck(mint: string): Promise<SecurityCheckResult | null> {
  try {
    logger.info(`🔍 RugCheck ${mint}`);
    const { data } = await axios.get(
      `https://api.rugcheck.xyz/v1/tokens/${mint}/report/summary`,
      { timeout: 20000 }
    );
    return analyzeRugCheck(data);
  } catch (error) {
    logger.warn(`RugCheck failed for ${mint}: ${(error as Error).message}`);
    return null;
  }
}

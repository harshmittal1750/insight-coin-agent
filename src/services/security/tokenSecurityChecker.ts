import axios from "axios";
import { logger } from "../../utils/logger";
import { normAddr } from "../../utils/tokenUtils";

// GoPlus Labs API Response Types
export interface TokenSecurityResponse {
  code: number;
  message: string;
  result: {
    [contractAddress: string]: TokenSecurityData;
  };
}

export interface TokenSecurityData {
  anti_whale_modifiable: string;
  buy_tax: string;
  can_take_back_ownership: string;
  cannot_buy: string;
  creator_address: string;
  creator_balance: string;
  creator_percent: string;
  dex: Dex[];
  external_call: string;
  hidden_owner: string;
  holder_count: string;
  holders: Holder[];
  honeypot_with_same_creator: string;
  is_anti_whale: string;
  is_blacklisted: string;
  is_honeypot: string;
  is_in_dex: string;
  is_mintable: string;
  is_open_source: string;
  is_proxy: string;
  is_whitelisted: string;
  lp_holder_count: string;
  lp_holders: LpHolder[];
  lp_total_supply: string;
  owner_address: string;
  owner_balance: string;
  owner_change_balance: string;
  owner_percent: string;
  personal_slippage_modifiable: string;
  selfdestruct: string;
  sell_tax: string;
  slippage_modifiable: string;
  token_name: string;
  token_symbol: string;
  total_supply: string;
  trading_cooldown: string;
  transfer_pausable: string;
  transfer_tax: string;
}

export interface Dex {
  liquidity_type: string;
  name: string;
  liquidity: string;
  pool_manager?: string;
  pair: string;
}

export interface Holder {
  address: string;
  tag: string;
  is_contract: number;
  balance: string;
  percent: string;
  is_locked: number;
}

export interface LpHolder {
  address: string;
  tag: string;
  value: string;
  is_contract: number;
  balance: string;
  percent: string;
  NFT_list: NftList[];
  is_locked: number;
}

export interface NftList {
  value: string;
  NFT_id: string;
  amount: string;
  in_effect: string;
  NFT_percentage: string;
}

export interface SecurityCheckResult {
  isScam: boolean;
  riskLevel: "low" | "medium" | "high" | "critical";
  warnings: string[];
  scores: {
    honeypot: number;
    buyTax: number;
    sellTax: number;
    ownershipRisk: number;
    liquidityRisk: number;
  };
  source: "goplus" | "honeypot.is" | "rugcheck";
  sellTaxPct?: number; // actual sell tax %, where the source reports one
  details?: unknown;
}

// GoPlus Solana response: authority flags are { status: "0" | "1", authority: [...] }
interface AuthorityFlag {
  status?: string;
  authority?: unknown[];
}

export interface SolanaTokenSecurityData {
  mintable?: AuthorityFlag;
  freezable?: AuthorityFlag;
  closable?: AuthorityFlag;
  balance_mutable_authority?: AuthorityFlag;
  non_transferable?: string;
  default_account_state?: string; // Token-2022 AccountState: "1" initialized, "2" frozen
  default_account_state_upgradable?: AuthorityFlag;
  transfer_fee?: Record<string, unknown>;
  transfer_fee_upgradable?: AuthorityFlag;
  transfer_hook?: unknown[];
  transfer_hook_upgradable?: AuthorityFlag;
  metadata_mutable?: AuthorityFlag;
  holders?: Array<{ percent?: string; is_locked?: number; tag?: string }>;
  holder_count?: string;
  creators?: Array<{ address?: string; malicious_address?: number }>;
  trusted_token?: number | string;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

// Shared by EVM and Solana scoring. high/critical => isScam.
export function riskLevelFor(score: number): SecurityCheckResult["riskLevel"] {
  if (score >= 100) return "critical";
  if (score >= 60) return "high";
  if (score >= 30) return "medium";
  return "low";
}

export class TokenSecurityChecker {
  // GoPlus free tier: only the FIRST address of a multi-address request is answered,
  // and the per-minute cap comes back as code 4029 inside an HTTP 200.
  private readonly client = axios.create({
    baseURL: "https://api.gopluslabs.io/api/v1",
    timeout: 15000,
  });
  // ponytail: fixed pacing, measured ~10 calls/min on the free tier (2026-12); with an API key, batch and drop this
  private readonly minGapMs = 6000;
  private nextRequestAt = 0;
  /**
   * @param chainId GoPlus chain id ("1", "56", "solana", "tron", ... see config/chains.ts)
   */
  public async checkTokenSecurity(
    chainId: string,
    contractAddress: string
  ): Promise<SecurityCheckResult | null> {
    const isSolana = chainId === "solana";
    // Only EVM hex addresses are case-insensitive; Solana/Tron are base58 and GoPlus rejects them lowercased.
    const address = normAddr(contractAddress);
    const path = isSolana
      ? `/solana/token_security?contract_addresses=${address}`
      : `/token_security/${chainId}?contract_addresses=${address}`;

    try {
      for (let attempt = 1; attempt <= 4; attempt++) {
        await this.throttle();
        logger.info(`🔍 GoPlus ${chainId} ${address}`);
        const data = await this.client.get(path).then(
          (res) => res.data,
          (err) => {
            if (err.response?.status === 429) return { code: 4029 };
            throw err;
          }
        );

        if (data.code === 4029) {
          logger.warn(`GoPlus rate limited, retry ${attempt}/4 in ${attempt * 10}s`);
          await sleep(attempt * 10000);
          continue;
        }
        // 1 = full data, 2 = partial data (still usable)
        if (data.code !== 1 && data.code !== 2) {
          logger.warn(`GoPlus error for ${address} on ${chainId}: ${data.message}`);
          return null;
        }

        const raw = Object.values(data.result ?? {})[0];
        if (!raw) return null; // not indexed yet (very new token)
        return isSolana
          ? this.analyzeSolanaData(raw as SolanaTokenSecurityData)
          : this.analyzeSecurityData(raw as TokenSecurityData);
      }
      logger.warn(`GoPlus still rate limited for ${address}, giving up`);
      return null;
    } catch (error) {
      logger.error(`Failed to check token security for ${address}:`, error);
      return null;
    }
  }

  private async throttle(): Promise<void> {
    const now = Date.now();
    const wait = this.nextRequestAt - now;
    this.nextRequestAt = Math.max(now, this.nextRequestAt) + this.minGapMs;
    if (wait > 0) await sleep(wait);
  }

  /**
   * Analyze security data and return a risk assessment
   */
  public analyzeSecurityData(data: TokenSecurityData): SecurityCheckResult {
    const warnings: string[] = [];
    let riskScore = 0;

    // Critical flags
    const isHoneypot = data.is_honeypot === "1";
    const cannotBuy = data.cannot_buy === "1";
    // Owner-only switches (blacklist, pause, tax/anti-whale changes) only matter while someone
    // controls the contract: an active owner, a hidden owner, or ownership that can be taken back.
    // GoPlus is_blacklisted = contract HAS a blacklist function (not "token is malicious").
    const ownerPowersLive =
      !/^(0x0{40}|0x0{36}dead)?$/i.test(data.owner_address || "") ||
      data.hidden_owner === "1" ||
      data.can_take_back_ownership === "1";
    const isBlacklisted = data.is_blacklisted === "1" && ownerPowersLive;

    if (isHoneypot) {
      warnings.push("🚨 HONEYPOT DETECTED - Cannot sell tokens!");
      riskScore += 100;
    }

    if (cannotBuy) {
      warnings.push("🚨 CANNOT BUY - Trading is disabled!");
      riskScore += 100;
    }

    if (isBlacklisted) {
      warnings.push("⚠️ Owner can blacklist wallets (block your sells)");
      riskScore += 40;
    }

    // High risk flags
    const buyTax = parseFloat(data.buy_tax || "0") * 100;
    const sellTax = parseFloat(data.sell_tax || "0") * 100;
    const hiddenOwner = data.hidden_owner === "1";
    const canTakeBackOwnership = data.can_take_back_ownership === "1";
    const isMintable = data.is_mintable === "1";
    const hasExternalCall = data.external_call === "1";
    const canSelfDestruct = data.selfdestruct === "1";
    const transferPausable = data.transfer_pausable === "1" && ownerPowersLive;

    if (buyTax > 10) {
      warnings.push(`⚠️ High buy tax: ${buyTax.toFixed(1)}%`);
      riskScore += 30;
    }

    if (sellTax > 10) {
      warnings.push(`⚠️ High sell tax: ${sellTax.toFixed(1)}%`);
      riskScore += 30;
    }

    if (hiddenOwner) {
      warnings.push("⚠️ Hidden owner detected");
      riskScore += 40;
    }

    if (canTakeBackOwnership) {
      warnings.push("⚠️ Owner can take back ownership");
      riskScore += 35;
    }

    if (isMintable) {
      warnings.push("⚠️ Token supply can be minted");
      riskScore += 25;
    }

    if (hasExternalCall) {
      warnings.push("⚠️ Contract makes external calls");
      riskScore += 20;
    }

    if (canSelfDestruct) {
      warnings.push("🚨 Contract can self-destruct!");
      riskScore += 50;
    }

    if (transferPausable) {
      warnings.push("⚠️ Transfers can be paused");
      riskScore += 30;
    }

    // Medium risk flags
    const ownerPercent = parseFloat(data.owner_percent || "0") * 100;
    const creatorPercent = parseFloat(data.creator_percent || "0") * 100;
    const antiWhaleModifiable = data.anti_whale_modifiable === "1" && ownerPowersLive;
    const slippageModifiable = data.slippage_modifiable === "1" && ownerPowersLive; // = owner can change tax
    const isAntiWhale = data.is_anti_whale === "1";
    const isProxy = data.is_proxy === "1";
    const isOpenSource = data.is_open_source === "1";

    if (ownerPercent > 50) {
      warnings.push(`⚠️ Owner holds ${ownerPercent.toFixed(1)}% of supply`);
      riskScore += 25;
    } else if (ownerPercent > 20) {
      warnings.push(`⚠️ Owner holds ${ownerPercent.toFixed(1)}% of supply`);
      riskScore += 15;
    }

    if (creatorPercent > 50) {
      warnings.push(`⚠️ Creator holds ${creatorPercent.toFixed(1)}% of supply`);
      riskScore += 25;
    }

    if (antiWhaleModifiable) {
      warnings.push("⚠️ Anti-whale protection can be modified");
      riskScore += 15;
    }

    if (slippageModifiable) {
      warnings.push("⚠️ Slippage can be modified");
      riskScore += 20;
    }

    if (isProxy) {
      warnings.push("⚠️ Proxy contract (upgradeable)");
      riskScore += 15;
    }

    if (!isOpenSource) {
      warnings.push("⚠️ Contract not open source");
      riskScore += 20;
    }

    // Liquidity check
    const lpTotalSupply = parseFloat(data.lp_total_supply || "0");
    // lp_total_supply is 0 for V3/V4 pools (NFT positions), so trust is_in_dex instead
    if (data.is_in_dex === "0") {
      warnings.push("⚠️ No liquidity pool found");
      riskScore += 40;
    } else if (data.lp_holders && data.lp_holders.length > 0) {
      // Check if liquidity is locked
      const lockedLP = data.lp_holders.some((holder) => holder.is_locked === 1);
      if (!lockedLP) {
        warnings.push("⚠️ Liquidity is not locked");
        riskScore += 30;
      }

      // Check LP holder concentration
      const topLpHolderPercent =
        parseFloat(data.lp_holders[0]?.percent || "0") * 100;
      if (topLpHolderPercent > 80) {
        warnings.push(
          `⚠️ ${topLpHolderPercent.toFixed(1)}% LP held by single address`
        );
        riskScore += 20;
      }
    }

    // Honeypot with same creator
    const honeypotCount = parseInt(data.honeypot_with_same_creator || "0");
    if (honeypotCount > 0) {
      warnings.push(`🚨 Creator has ${honeypotCount} other honeypot(s)!`);
      riskScore += 80;
    }

    return {
      isScam: riskScore >= 60,
      riskLevel: riskLevelFor(riskScore),
      warnings,
      scores: {
        honeypot: isHoneypot ? 100 : 0,
        buyTax: Math.min(buyTax * 5, 100), // Normalize to 0-100
        sellTax: Math.min(sellTax * 5, 100), // Normalize to 0-100
        ownershipRisk: Math.min((ownerPercent + creatorPercent) * 2, 100),
        liquidityRisk:
          lpTotalSupply === 0 ? 100 : Math.min((1 - lpTotalSupply) * 100, 100),
      },
      source: "goplus",
      sellTaxPct: sellTax,
      details: data,
    };
  }

  /**
   * Score GoPlus Solana data. Freeze / non-transferable / balance-mutable /
   * frozen-by-default all mean you may be unable to sell => critical.
   */
  public analyzeSolanaData(data: SolanaTokenSecurityData): SecurityCheckResult {
    const on = (f?: AuthorityFlag): boolean => f?.status === "1";
    const warnings: string[] = [];
    let riskScore = 0;
    const flag = (cond: boolean, score: number, msg: string): void => {
      if (cond) {
        warnings.push(msg);
        riskScore += score;
      }
    };

    // ponytail: pool / bonding-curve accounts are untagged in `holders`, so concentration
    // can over-count; subtract known pool addresses once the caller passes them in
    const pcts = (data.holders ?? [])
      .filter((h) => h.is_locked !== 1)
      .map((h) => (parseFloat(h.percent ?? "0") || 0) * 100)
      .sort((a, b) => b - a);
    const top = pcts[0] ?? 0;
    const top10 = pcts.slice(0, 10).reduce((sum, p) => sum + p, 0);

    if (String(data.trusted_token) === "1") {
      return {
        isScam: false,
        riskLevel: "low",
        warnings: ["✅ GoPlus trusted token"],
        scores: { honeypot: 0, buyTax: 0, sellTax: 0, ownershipRisk: 0, liquidityRisk: 0 },
        source: "goplus",
        details: data,
      };
    }

    const cannotSell =
      data.non_transferable === "1" ||
      on(data.freezable) ||
      data.default_account_state === "2" ||
      on(data.balance_mutable_authority);

    // Can't-sell / funds-stuck mechanics
    flag(data.non_transferable === "1", 100, "🚨 Non-transferable token - cannot sell");
    flag(on(data.freezable), 100, "🚨 Freeze authority active - dev can freeze your tokens");
    flag(data.default_account_state === "2", 100, "🚨 New token accounts start frozen");
    flag(on(data.balance_mutable_authority), 100, "🚨 Authority can change holder balances");
    flag((data.transfer_hook?.length ?? 0) > 0, 60, "🚨 Transfer hook - a program can block transfers");
    flag(
      (data.creators ?? []).some((c) => c.malicious_address === 1),
      80,
      "🚨 Creator address flagged malicious"
    );

    // Dev can change the rules later
    flag(on(data.mintable), 40, "⚠️ Mint authority active - supply can be inflated");
    flag(Object.keys(data.transfer_fee ?? {}).length > 0, 30, "⚠️ Token-2022 transfer fee configured");
    flag(on(data.transfer_fee_upgradable), 30, "⚠️ Transfer fee can be changed");
    flag(on(data.transfer_hook_upgradable), 30, "⚠️ Transfer hook can be added or changed");
    flag(on(data.default_account_state_upgradable), 30, "⚠️ Accounts can be set to start frozen");
    flag(on(data.closable), 10, "⚠️ Mint can be closed");
    flag(on(data.metadata_mutable), 10, "⚠️ Metadata is mutable");

    // Distribution
    flag(top > 30, 20, `⚠️ Top holder owns ${top.toFixed(1)}%`);
    flag(top10 > 60, 15, `⚠️ Top 10 holders own ${top10.toFixed(1)}%`);

    return {
      isScam: riskScore >= 60,
      riskLevel: riskLevelFor(riskScore),
      warnings,
      scores: {
        honeypot: cannotSell ? 100 : 0,
        buyTax: 0, // Token-2022 fee rate not parsed; flagged in warnings
        sellTax: 0,
        ownershipRisk: Math.min(top10, 100),
        liquidityRisk: 0, // not in GoPlus Solana response
      },
      source: "goplus",
      details: data,
    };
  }

  /**
   * Tradeable = checked and not high/critical. Unchecked (unsupported chain,
   * rate limited, not indexed) is NOT safe.
   */
  public isTokenSafe(result: SecurityCheckResult | null): boolean {
    return !!result && !result.isScam;
  }

}

// Singleton instance
export const tokenSecurityChecker = new TokenSecurityChecker();

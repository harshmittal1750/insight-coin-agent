import { promises as fs } from "fs";
import { join } from "path";
import { CHAINS, evmChainId } from "../../config/chains";
import { RULES } from "../../config/rules";
import { scanContract, SourceScan } from "./contractSource";
import { TokenSecurityData, tokenSecurityChecker } from "./tokenSecurityChecker";

export interface DeepCheck {
  findings: string[]; // facts for the alert
  blocking: string[]; // why the entry rules reject the token ([] = not rejected)
  codeFile?: string | undefined; // flagged owner functions saved here, for reading
}

const RENOUNCED = /^(0x0{40}|0x0{36}dead)?$/i;

/**
 * Contract-level check for a shortlisted token, on top of the sell check:
 * owner status + static flags (GoPlus), verified source, proxy -> implementation,
 * and owner functions that can change taxes / block sells / mint / pause (Sourcify source).
 */
export async function deepCheck(chain: string, address: string, r = RULES.entry): Promise<DeepCheck> {
  const ids = CHAINS[chain];
  const findings: string[] = [];
  const blocking: string[] = [];

  const gp = ids?.goplus ? await tokenSecurityChecker.checkTokenSecurity(ids.goplus, address) : null;
  let ownerRenounced: boolean | undefined;
  if (gp) {
    const d = gp.details as Partial<TokenSecurityData> | undefined;
    if (d && "owner_address" in d) {
      ownerRenounced = RENOUNCED.test(d.owner_address ?? "");
      findings.push(ownerRenounced ? "Owner: renounced" : `Owner: active ${d.owner_address}`);
    }
    findings.push(`GoPlus ${gp.riskLevel}${gp.warnings.length ? `: ${gp.warnings.slice(0, 4).join("; ")}` : ""}`);
    if (gp.scores.honeypot >= 100 || gp.riskLevel === "critical") {
      blocking.push(`GoPlus ${gp.riskLevel}: ${gp.warnings[0] ?? ""}`);
    }
  }

  const evmId = evmChainId(chain);
  if (!evmId || !/^0x[0-9a-fA-F]{40}$/.test(address)) return { findings, blocking };

  const scan = await scanContract(evmId, address);
  if (!scan) {
    findings.push("Source check unavailable (Sourcify error)");
    return { findings, blocking };
  }
  if (!scan.verified) {
    findings.push("🚨 Source not verified - nobody can read what the contract does");
    if (r.requireVerifiedSource) blocking.push("source not verified");
    return { findings, blocking };
  }
  if (scan.isProxy) {
    findings.push(`🚨 Upgradeable proxy -> ${scan.implementations.join(", ") || "?"}: code can be swapped after you buy`);
    if (!r.allowUpgradeableProxy) blocking.push("upgradeable proxy");
  }

  const byKind = new Map<string, string[]>();
  for (const p of scan.powers) {
    byKind.set(p.kind, [...(byKind.get(p.kind) ?? []), `${p.fn}()${p.gated ? "" : " [no access check found]"}`]);
  }
  if (byKind.size) {
    const list = [...byKind].map(([kind, fns]) => `${kind}: ${[...new Set(fns)].join(", ")}`).join("; ");
    findings.push(`${ownerRenounced ? "Owner functions (owner renounced, unusable)" : "Owner can"} - ${list}`);
  } else {
    findings.push("Source verified, no owner trap functions found");
  }
  return { findings, blocking, codeFile: byKind.size ? await saveCode(chain, address, scan) : undefined };
}

/** state/contracts/<chain>_<address>.md: every flagged function, for a human/LLM read. */
async function saveCode(chain: string, address: string, scan: SourceScan): Promise<string> {
  const dir = join(process.cwd(), "state", "contracts");
  await fs.mkdir(dir, { recursive: true });
  const file = join(dir, `${chain}_${address}.md`);
  const parts = [
    `# ${chain} ${address}`,
    `proxy: ${scan.isProxy ? `yes -> ${scan.implementations.join(", ")}` : "no"}`,
    ...scan.powers.map((p) => {
      const code = p.code.split("\n").slice(0, 80).join("\n");
      return `\n## ${p.kind}: ${p.fn} (${p.gated ? "access-checked" : "NO access check found"})\n${p.file}\n\`\`\`solidity\n${code}\n\`\`\``;
    }),
  ];
  await fs.writeFile(file, parts.join("\n"));
  return join("state", "contracts", `${chain}_${address}.md`);
}

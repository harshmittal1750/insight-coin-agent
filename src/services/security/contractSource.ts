import axios from "axios";
import { logger } from "../../utils/logger";

// Verified source + proxy resolution from Sourcify (free, no key). Seen covering ETH, BSC,
// Base and Robinhood Chain meme tokens; 404 = source not verified anywhere Sourcify knows.
// We scan the project's own files (not OpenZeppelin & co.) for owner functions that can trap holders.

export interface OwnerPower {
  kind: string;
  fn: string;
  file: string;
  gated: boolean; // behind onlyOwner / role / msg.sender check
  code: string;
}

export interface SourceScan {
  verified: boolean;
  isProxy: boolean;
  implementations: string[];
  powers: OwnerPower[];
}

const LIBRARY = /(@openzeppelin|@uniswap|@chainlink|node_modules|\/lib\/|solmate|solady|forge-std|(^|\/)interfaces?\/|(^|\/)I[A-Z]\w*\.sol$)/;

// ponytail: name-based patterns; misses obfuscated names. Flagged code is saved for a human/LLM read.
export const POWERS: Array<[string, RegExp]> = [
  ["change taxes/fees", /(set|update|change|adjust|modify)\w*(fee|tax)|(fee|tax)\w*(set|update)/i],
  ["block wallets", /blacklist|blocklist|black_?list|\bbots?\b|setbots?|antibot|sniper|isbot|markbot/i],
  ["switch trading / pause", /(enable|open|start|stop|set|toggle)\w*trading|^pause$|^unpause$|setpaused|freeze/i],
  ["change tx/wallet limits", /(set|update|change|remove)\w*(max|limit)/i],
  ["mint new supply", /^_?mint\w*$|^issue\w*$/i],
  ["change balances", /(set|update)\w*balance|rebase/i],
  ["change router/pair", /(set|update|change)\w*(router|pair)/i],
  ["whitelist-only trading", /(set|add|update)\w*whitelist/i],
  ["upgrade the code", /upgradeto|setimplementation/i],
  ["change bridge peers (can mint via bridge)", /setpeer|settrustedremote|setbridge/i],
];

const GATED = /\bonly[A-Z_]\w*|\bifAdmin\b|\bauth\b|\brequiresAuth\b|_checkOwner\(|hasRole\(|require\s*\(\s*(_?msgSender\(\)|msg\.sender|tx\.origin)\s*==/;

interface FnDef {
  file: string;
  header: string;
  code: string;
  lib: boolean;
}

const callable = (d: FnDef): boolean =>
  /\b(external|public)\b/.test(d.header) && !/\b(view|pure)\b/.test(d.header);

/** Every function definition in the sources, by name (comments stripped, body brace-matched). */
function functionDefs(files: Record<string, string>): Map<string, FnDef[]> {
  const defs = new Map<string, FnDef[]>();
  for (const [file, raw] of Object.entries(files)) {
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const fnRe = /function\s+(\w+)\s*\(([^)]*)\)([^{;]*)\{/g;
    for (let m; (m = fnRe.exec(src)); ) {
      const [, name = "", , header = ""] = m;
      let depth = 1;
      let i = fnRe.lastIndex;
      while (i < src.length && depth > 0) depth += src[i] === "{" ? 1 : src[i] === "}" ? -1 : 0, i++;
      defs.set(name, [...(defs.get(name) ?? []), { file, header, code: src.slice(m.index, i), lib: LIBRARY.test(file) }]);
    }
  }
  return defs;
}

export interface AbiItem {
  type: string;
  name?: string;
  stateMutability?: string;
}

/**
 * Owner-power functions. With the ABI, every callable function counts - including ones
 * inherited from OpenZeppelin & co. Without it, only the project's own (non-library) files.
 */
export function scanSource(files: Record<string, string>, abi?: AbiItem[]): OwnerPower[] {
  const defs = functionDefs(files);
  const names = abi
    ? [...new Set(abi.filter((f) => f.type === "function" && f.name && !["view", "pure"].includes(f.stateMutability ?? "")).map((f) => f.name!))]
    : [...defs].filter(([, ds]) => ds.some((d) => !d.lib && callable(d))).map(([n]) => n);

  const powers: OwnerPower[] = [];
  for (const fn of names) {
    const kind = POWERS.find(([, re]) => re.test(fn))?.[0];
    if (!kind) continue;
    const ds = defs.get(fn) ?? [];
    const d = ds.find((x) => !x.lib && callable(x)) ?? ds.find(callable) ?? ds[0];
    powers.push({
      kind,
      fn,
      file: d?.file ?? "(in ABI, definition not found in source)",
      gated: d ? GATED.test(d.header) || GATED.test(d.code) : true,
      code: d?.code ?? "",
    });
  }
  return powers;
}

interface SourcifyResponse {
  proxyResolution?: { isProxy?: boolean; implementations?: Array<{ address: string }> };
  sources?: Record<string, { content: string }>;
  abi?: AbiItem[];
}

async function sourcify(chainId: number, address: string): Promise<SourcifyResponse | "unverified"> {
  try {
    const { data } = await axios.get(`https://sourcify.dev/server/v2/contract/${chainId}/${address}`, {
      params: { fields: "proxyResolution,sources,abi" },
      timeout: 30000,
    });
    return data;
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) return "unverified";
    throw error;
  }
}

const contents = (r: SourcifyResponse): Record<string, string> =>
  Object.fromEntries(Object.entries(r.sources ?? {}).map(([f, s]) => [f, s.content]));

/** null = could not check (network/API error), not "safe". */
export async function scanContract(chainId: number, address: string): Promise<SourceScan | null> {
  try {
    logger.info(`🔍 Sourcify ${chainId} ${address}`);
    const main = await sourcify(chainId, address);
    if (main === "unverified") return { verified: false, isProxy: false, implementations: [], powers: [] };

    const implementations = (main.proxyResolution?.implementations ?? []).map((i) => i.address);
    const files = contents(main);
    const abi = [...(main.abi ?? [])];
    // Proxy: the real logic lives in the implementation - read that too.
    for (const impl of implementations) {
      const r = await sourcify(chainId, impl);
      if (r === "unverified") files[`[implementation ${impl}] (UNVERIFIED)`] = "";
      else {
        for (const [f, c] of Object.entries(contents(r))) files[`[implementation] ${f}`] = c;
        abi.push(...(r.abi ?? []));
      }
    }
    return {
      verified: true,
      isProxy: !!main.proxyResolution?.isProxy,
      implementations,
      powers: scanSource(files, abi.length ? abi : undefined),
    };
  } catch (error) {
    logger.warn(`Sourcify failed for ${address}: ${(error as Error).message}`);
    return null;
  }
}

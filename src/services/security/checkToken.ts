import { CHAINS } from "../../config/chains";
import { checkHoneypotIs } from "./honeypotIs";
import { checkRugCheck } from "./rugCheck";
import { SecurityCheckResult, tokenSecurityChecker } from "./tokenSecurityChecker";

/**
 * Best available check per chain: buy/sell simulation (honeypot.is) on ETH/BSC/Base,
 * RugCheck on Solana, GoPlus everywhere else and as the fallback. null = unchecked.
 */
// ponytail: honeypot.is answers "can I sell right now" but not owner powers (mint, pause,
// tax changes). Run tokenSecurityChecker on the shortlist before entering a position.
export async function checkToken(
  chain: string,
  address: string
): Promise<SecurityCheckResult | null> {
  const ids = CHAINS[chain];
  if (!ids) return null;

  const primary =
    chain === "solana"
      ? await checkRugCheck(address)
      : ids.honeypotIs
        ? await checkHoneypotIs(address, ids.honeypotIs)
        : null;
  if (primary) return primary;

  return ids.goplus ? tokenSecurityChecker.checkTokenSecurity(ids.goplus, address) : null;
}

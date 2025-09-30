# Token Security Check Feature

## Overview

The bot now includes **automatic scam detection** using the [GoPlus Labs Security API](https://gopluslabs.io/) to verify token safety before posting surge alerts. This prevents the bot from promoting potentially malicious or scam tokens.

## How It Works

### 1. Security Check Integration

Before posting any surge alert, the bot automatically:

1. **Extracts token information** (network and contract address)
2. **Queries GoPlus Labs API** for security data
3. **Analyzes security metrics** to determine risk level
4. **Blocks posting** if the token is identified as a scam

### 2. Supported Networks

The security check works for **all major blockchain networks** including Solana:

| Network    | Chain ID | API Endpoint   | Status       |
| ---------- | -------- | -------------- | ------------ |
| Ethereum   | 1        | EVM Standard   | ✅ Supported |
| BSC        | 56       | EVM Standard   | ✅ Supported |
| Polygon    | 137      | EVM Standard   | ✅ Supported |
| Arbitrum   | 42161    | EVM Standard   | ✅ Supported |
| Base       | 8453     | EVM Standard   | ✅ Supported |
| Optimism   | 10       | EVM Standard   | ✅ Supported |
| Avalanche  | 43114    | EVM Standard   | ✅ Supported |
| Fantom     | 250      | EVM Standard   | ✅ Supported |
| **Solana** | solana   | **Solana API** | ✅ Supported |

> **Note:** Solana uses a different API endpoint (`/solana/token_security`) while EVM chains use `/token_security/{chainId}`. Both are fully supported!

## Security Checks Performed

### Critical Flags (Automatic Block)

- 🚨 **Honeypot Detection** - Token cannot be sold
- 🚨 **Cannot Buy** - Trading is disabled
- 🚨 **Blacklisted** - Token flagged as malicious
- 🚨 **Self-Destruct** - Contract can be destroyed
- 🚨 **Creator has other honeypots** - Same creator made previous scams

### High Risk Flags

- ⚠️ **High Buy Tax** (>10%)
- ⚠️ **High Sell Tax** (>10%)
- ⚠️ **Hidden Owner**
- ⚠️ **Can Take Back Ownership**
- ⚠️ **Mintable Supply**
- ⚠️ **External Calls**
- ⚠️ **Transfer Pausable**

### Medium Risk Flags

- ⚠️ **High Owner Percentage** (>20% of supply)
- ⚠️ **High Creator Percentage** (>20% of supply)
- ⚠️ **Anti-Whale Modifiable**
- ⚠️ **Slippage Modifiable**
- ⚠️ **Proxy Contract** (upgradeable)
- ⚠️ **Not Open Source**
- ⚠️ **No Liquidity Pool**
- ⚠️ **Unlocked Liquidity**
- ⚠️ **Concentrated LP Ownership** (>80% held by one address)

## Risk Levels

The bot calculates a risk score based on detected issues:

| Risk Level   | Score Range | Action                        |
| ------------ | ----------- | ----------------------------- |
| **Critical** | ≥100        | 🚨 **Blocked** - Cannot post  |
| **High**     | 60-99       | 🚨 **Blocked** - Cannot post  |
| **Medium**   | 30-59       | ⚠️ **Allowed** with warnings  |
| **Low**      | 0-29        | ✅ **Allowed** - Safe to post |

## Example Output

### Safe Token ✅

```
🔍 Running security check for PEPE...
✅ PEPE: Risk Level = LOW
   ✅ No major security concerns detected
✅ Security check passed for PEPE (Risk: low)
```

### Risky Token ⚠️

```
🔍 Running security check for TOKEN...
⚠️ TOKEN: Risk Level = MEDIUM
   ⚠️ High sell tax: 12.5%
   ⚠️ Owner holds 25.3% of supply
   ⚠️ Liquidity is not locked
✅ Security check passed for TOKEN (Risk: medium)
```

### Scam Token 🚨

```
🔍 Running security check for SCAM...
🚨 SCAM: Risk Level = CRITICAL
   🚨 HONEYPOT DETECTED - Cannot sell tokens!
   🚨 Creator has 3 other honeypot(s)!
   🚨 BLACKLISTED - Token flagged as malicious!
🚨 SCAM DETECTED: Skipping SCAM - Risk Level: critical
   Warnings: 🚨 HONEYPOT DETECTED - Cannot sell tokens!, 🚨 Creator has 3 other honeypot(s)!, 🚨 BLACKLISTED - Token flagged as malicious!
```

## Usage

### Automatic Mode (Default)

Security checks run automatically during normal bot operation:

```bash
npm start
```

The bot will:

1. Detect surges
2. Filter duplicates
3. **Run security checks** ← NEW!
4. Post tweets for safe tokens only

### Manual Mode

When posting manually, security checks are also enforced:

```bash
# Post a specific token (with security check)
npm run start post -- --token=PEPE

# Skip security check (use with caution!)
npm run start post -- --token=PEPE --force
```

### Test Mode

Test mode shows what would be posted **without** running security checks:

```bash
npm run start post -- --token=PEPE --testMode
```

## API Integration

### GoPlus Labs API

**EVM Chains:**

- **Endpoint:** `https://open-api.gopluslabs.io/api/v1/token_security/{chainId}`
- **Rate Limits:** Free tier (no authentication required)
- **Documentation:** [GoPlus API Docs](https://docs.gopluslabs.io/)

**Solana:**

- **Endpoint:** `https://api.gopluslabs.io/api/v1/solana/token_security`
- **Rate Limits:** Free tier (no authentication required)
- **Documentation:** [GoPlus Solana Docs](https://docs.gopluslabs.io/)

### Example API Calls

**EVM Chain (Base):**

```typescript
const response = await axios.get(
  `https://open-api.gopluslabs.io/api/v1/token_security/8453?contract_addresses=0xca416d6d3c2b3a8a2c48419b53dd611420ffa776`
);
```

**Solana:**

```bash
curl --request GET \
  --url 'https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3' \
  --header 'accept: */*'
```

### Response Structure

```json
{
  "code": 1,
  "message": "OK",
  "result": {
    "0xca416d6d3c2b3a8a2c48419b53dd611420ffa776": {
      "is_honeypot": "0",
      "is_blacklisted": "0",
      "buy_tax": "0",
      "sell_tax": "0",
      "holder_count": "5714",
      "is_open_source": "1"
      // ... more security data
    }
  }
}
```

## Code Structure

### New Service: `tokenSecurityChecker.ts`

Main service that handles all security checks:

```typescript
import { tokenSecurityChecker } from "./services/tokenSecurityChecker";

// Check single token
const result = await tokenSecurityChecker.checkTokenSecurity(
  "base",
  "0xca416d6d3c2b3a8a2c48419b53dd611420ffa776"
);

// Check if token is safe
const isSafe = tokenSecurityChecker.isTokenSafe(result);
```

### Integration Points

1. **orchestrator.ts** - `processValidSurges()` method
   - Checks tokens before AI analysis and posting
2. **orchestrator.ts** - `manualPost()` method
   - Checks tokens before manual posting
   - Can be bypassed with `--force` flag

## Configuration

No additional configuration needed! The security checker works out of the box.

### Optional: Modify Risk Tolerance

Edit `tokenSecurityChecker.ts` to adjust risk thresholds:

```typescript
// Current threshold: High risk is blocked
if (riskScore >= 60) {
  riskLevel = "high";
  isScam = true; // Blocked
}

// To make more strict (block medium risk too):
if (riskScore >= 30) {
  riskLevel = "medium";
  isScam = true; // Blocked
}
```

## Benefits

1. ✅ **Protects Followers** - Prevents promoting scam tokens
2. ✅ **Maintains Credibility** - Bot reputation stays intact
3. ✅ **Automatic Protection** - No manual intervention needed
4. ✅ **Detailed Logging** - All checks are logged for review
5. ✅ **Multi-chain Support** - Works across all major chains including Solana
6. ✅ **Free to Use** - No API key required for GoPlus
7. ✅ **Comprehensive Coverage** - EVM + Solana = full ecosystem protection

## Limitations

1. ⚠️ **API Dependency** - If GoPlus API is down, checks are skipped
2. ⚠️ **New Tokens** - Very new tokens might not have security data yet
3. ⚠️ **False Negatives** - Some scams might not be detected immediately
4. ⚠️ **Rate Limits** - Free tier has reasonable limits (30-50 requests/minute)

## Monitoring

Check logs to see security check results:

```bash
# View all logs
tail -f logs/app.log

# Filter for security checks only
grep "Security check" logs/app.log

# View blocked tokens
grep "SCAM DETECTED" logs/app.log
```

## FAQ

### Q: What happens if the security API is down?

**A:** The bot will log a warning and proceed without the security check. Solana tokens already work this way.

### Q: Can I manually override a blocked token?

**A:** Yes, use the `--force` flag: `npm run start post -- --token=SYMBOL --force`

### Q: Does this slow down the bot?

**A:** Minimal impact (~1-2 seconds per token). The API is fast and checks run in parallel when possible.

### Q: What about Solana tokens?

**A:** Solana tokens ARE now fully supported! They use a different API endpoint (`/solana/token_security`) but receive the same comprehensive security checks as EVM tokens.

### Q: Can I batch check multiple tokens?

**A:** Yes! The service supports batch checking up to 50 tokens per request:

```typescript
const tokens = [
  { network: "base", address: "0x..." },
  { network: "eth", address: "0x..." },
];
const results = await tokenSecurityChecker.checkMultipleTokens(tokens);
```

## Future Enhancements

Potential improvements:

- [x] ~~Add Solana-specific security checks~~ ✅ **COMPLETED!**
- [ ] Cache security results for frequently checked tokens
- [ ] Weekly security report of all posted tokens
- [ ] User-configurable risk tolerance
- [ ] Whitelist of known safe tokens
- [ ] Discord/Telegram alerts for blocked scams
- [ ] Integration with additional security APIs (Honeypot.is, RugDoc, etc.)

## References

- [GoPlus Labs Website](https://gopluslabs.io/)
- [GoPlus API Documentation](https://docs.gopluslabs.io/)
- [Token Security Best Practices](https://docs.gopluslabs.io/reference/introduction)

---

**Last Updated:** September 30, 2025
**Version:** 1.0.0

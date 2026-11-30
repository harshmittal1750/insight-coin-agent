import { runCycle } from "./workflow";

// npm run cycle  -> one workflow cycle, prints alerts. Run it on a schedule.
runCycle()
  .then(({ alerts, blocked, scannedTokens, journal, positions }) => {
    const time = new Date().toISOString().slice(0, 16).replace("T", " ");
    const scanned = scannedTokens === null ? "no (not due)" : `${scannedTokens} tokens`;
    console.log(`=== cycle ${time} UTC | positions watched: ${positions} | scan: ${scanned} ===`);
    for (const a of alerts) {
      console.log(`\n[${a.kind === "exit" ? "EXIT TRIGGER" : "ENTRY MATCH"}] ${a.chain} ${a.symbol} ${a.address}`);
      for (const r of a.reasons) console.log(`  - ${r}`);
      console.log(`  ${a.facts}`);
      if (a.url) console.log(`  ${a.url}`);
      if (a.codeFile) console.log(`  flagged code: ${a.codeFile}`);
    }
    if (!alerts.length) console.log("No new alerts.");
    if (blocked.length) console.log(`\nRejected by contract check: ${blocked.join(" | ")}`);
    console.log(`\n${journal}`);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

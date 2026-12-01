import { runCycle } from "./workflow";

// npm run cycle  -> one workflow cycle, prints alerts. Run it on a schedule.
runCycle()
  .then(({ alerts, blocked, scannedTokens, paper, daily, positions }) => {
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
    console.log(`\n${paper}`);
    if (daily) {
      const { trades: t, pnl, horizons } = daily.evaluation;
      const g = (x: (typeof horizons)[number]["matched"]): string =>
        x.n
          ? `median ${x.median.toFixed(0)}%, ${(x.positive * 100).toFixed(0)}% up, ${(x.rugged * 100).toFixed(0)}% rugged (n=${x.n})`
          : "not enough history yet";
      console.log(`\n=== DAILY EVALUATION ===`);
      console.log(`Paper trades: ${t.total} (${t.won} won, ${t.lost} lost, ${t.rugged} rugged, ${t.open} open)`);
      console.log(`P&L: realized $${pnl.realized.toFixed(0)}, open $${pnl.unrealized.toFixed(0)}, total $${pnl.total.toFixed(0)} (${pnl.avgPct.toFixed(1)}% avg per trade)`);
      for (const h of horizons) console.log(`Day ${h.days} hold: matched ${g(h.matched)} | others ${g(h.others)}`);
      console.log(`Daily price snapshots taken: ${daily.snapshots}`);
      console.log(`page: ${daily.page}`);
    }
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

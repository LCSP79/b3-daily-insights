/**
 * Probe: download the most recent B3 daily COTAHIST file and check that our
 * parser reads it as expected. Runs in GitHub Actions (B3 is reachable there).
 *
 *   npx tsx scripts/probe-b3.ts [YYYY-MM-DD]
 *
 * Exit code 1 when the parser disagrees with the real file.
 */
import { parseCotahist, isComplete, classify } from "../src/core/cotahist";
import { previousTradingDay, dateInZone, isTradingDay, B3_TIME_ZONE } from "../src/core/calendar";
import { downloadDaily, parseDaily, parseYear } from "../src/server/b3";

/** --year YYYY: stream a whole yearly file and report time and peak memory. */
async function probeYear(year: number) {
  const started = Date.now();
  let peak = 0;
  const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 200);
  const r = await parseYear(year);
  clearInterval(timer);
  peak = Math.max(peak, process.memoryUsage().rss);
  const mb = (b: number) => Math.round(b / 1024 / 1024);
  if (r.status !== "ok") {
    console.error(`Year ${year}: ${JSON.stringify(r)}`);
    process.exit(1);
  }
  const days = new Set(r.result.quotes.map((q) => q.date)).size;
  console.log(
    `Year ${year}: ${mb(r.bytes)} MB zipped, ${r.result.seenRecords} records, ` +
      `${r.result.quotes.length} kept over ${days} sessions, complete=${isComplete(r.result)}, ` +
      `errors=${r.result.errors.length}, ${Math.round((Date.now() - started) / 1000)}s, peak RSS ${mb(peak)} MB`,
  );
  if (!isComplete(r.result) || r.result.errors.length > 0 || peak > 1500 * 1024 * 1024) {
    console.error("PROBE FAILED (year)");
    process.exit(1);
  }
  console.log("PROBE OK (year)");
}

async function main() {
  if (process.argv[2] === "--year") return probeYear(Number(process.argv[3]));
  const asked = process.argv[2];
  let date = asked ?? dateInZone(new Date(), B3_TIME_ZONE);
  if (!asked && !isTradingDay(date)) date = previousTradingDay(date);

  // Today's file may not be published yet: walk back up to 5 sessions.
  let download = await downloadDaily(date);
  for (let i = 0; i < 5 && !asked && download.status === "not_found"; i++) {
    console.log(`${date}: not published (${download.status}), trying previous session`);
    date = previousTradingDay(date);
    download = await downloadDaily(date);
  }
  if (download.status !== "ok") {
    console.error(`Could not download a daily file: ${JSON.stringify(download)}`);
    process.exit(1);
  }
  console.log(
    `Downloaded ${download.fileName}: ${download.bytes} bytes zipped, ${download.text.length} chars`,
  );

  // Everything, unfiltered, to see which codes the real file uses.
  const all = parseCotahist(download.text, { bdi: [], marketTypes: [] });
  const raw = download.text.split(/\r?\n/).filter((l) => l.startsWith("01"));
  const bdiCount = new Map<string, number>();
  const specByBdi = new Map<string, Set<string>>();
  for (const l of raw) {
    const bdi = l.slice(10, 12);
    const market = l.slice(24, 27);
    if (market !== "010") continue;
    bdiCount.set(bdi, (bdiCount.get(bdi) ?? 0) + 1);
    const spec = l.slice(39, 49).trim().split(/\s+/)[0] ?? "";
    if (!specByBdi.has(bdi)) specByBdi.set(bdi, new Set());
    specByBdi.get(bdi)!.add(spec);
  }
  console.log(
    `Header: ${JSON.stringify(all.header)} declared=${all.declaredRecords} seen=${all.seenRecords} errors=${all.errors.length}`,
  );
  console.log("Spot-market rows by BDI (spec samples):");
  for (const [bdi, n] of [...bdiCount].sort()) {
    console.log(
      `  BDI ${bdi}: ${n} rows; specs: ${[...specByBdi.get(bdi)!].slice(0, 12).join(", ")}`,
    );
  }

  const kept = parseCotahist(download.text);
  const byKind = new Map<string, number>();
  for (const q of kept.quotes) byKind.set(q.kind, (byKind.get(q.kind) ?? 0) + 1);
  console.log(
    `Kept with default filters: ${kept.quotes.length} → ${JSON.stringify(Object.fromEntries(byKind))}`,
  );

  const check = (ticker: string, expectedKind: string) => {
    const q = kept.quotes.find((x) => x.ticker === ticker);
    const line = raw.find((l) => l.slice(12, 24).trim() === ticker && l.slice(24, 27) === "010");
    const status = q?.kind === expectedKind ? "ok" : "MISMATCH";
    const detail = line
      ? `bdi=${line.slice(10, 12)} spec="${line.slice(39, 49).trim()}" → ${classify(line.slice(10, 12), ticker, line.slice(39, 49))}`
      : "not in file";
    console.log(
      `  ${status} ${ticker}: expected ${expectedKind}, got ${q?.kind ?? "dropped"} (${detail}) close=${q?.close}`,
    );
    return status === "ok";
  };

  console.log("Known tickers:");
  const results = [
    check("PETR4", "stock"),
    check("VALE3", "stock"),
    check("BBAS3", "stock"),
    check("TAEE11", "unit"),
    check("XPML11", "fii"),
    check("HGLG11", "fii"),
    check("BOVA11", "etf"),
    check("GOLD11", "etf"),
  ];

  // The streaming path must agree with the whole-file parse.
  const streamed = await parseDaily(date);
  if (streamed.status !== "ok") {
    console.error(`Streaming download failed: ${JSON.stringify(streamed)}`);
    process.exit(1);
  }
  const same =
    streamed.result.quotes.length === kept.quotes.length &&
    streamed.result.seenRecords === kept.seenRecords &&
    streamed.result.quotes.every(
      (q, i) => q.ticker === kept.quotes[i]!.ticker && q.close === kept.quotes[i]!.close,
    );
  console.log(`Streaming parse agrees with whole-file parse: ${same}`);

  const problems: string[] = [];
  if (!same) problems.push("streaming parse differs");
  if (!isComplete(all)) problems.push("trailer count does not match records");
  if (all.errors.length > 0)
    problems.push(`${all.errors.length} parse errors, first: ${JSON.stringify(all.errors[0])}`);
  if (results.some((r) => !r)) problems.push("classification mismatch for a known ticker");
  if (kept.quotes.length < 500) problems.push(`only ${kept.quotes.length} quotes kept`);

  if (problems.length) {
    console.error(`PROBE FAILED: ${problems.join("; ")}`);
    process.exit(1);
  }
  console.log("PROBE OK");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

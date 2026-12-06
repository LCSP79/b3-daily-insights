/**
 * Spike: reproduce the app's 52-week fall for RENT3 from B3's own files
 * (COTAHIST 2025 and 2026) and events, with the app's code, to tell a
 * calculation bug from missing data in the database.
 */
import { adjustSeries, rangeOver } from "../src/core/adjust";
import { addDays, nextTradingDay } from "../src/core/calendar";
import type { CorporateEvent } from "../src/core/corporate-events";
import { parseYear } from "../src/server/b3";
import { fetchSupplement } from "../src/server/b3-events";
import { fetchCashHistory, fetchCompany } from "../src/server/b3-history";
import { toActions } from "../src/server/jobs";
import { ownClassCash } from "../src/server/opportunities";

const TICKER = "RENT3";
const CODE = "RENT";

async function main() {
  const bars: { date: string; close: number }[] = [];
  let isin = "";
  let spec = "";
  for (const y of [2025, 2026]) {
    const r = await parseYear(y);
    if (r.status !== "ok") {
      console.log(`${y}: ${r.status}`);
      continue;
    }
    const q = r.result.quotes.filter((x) => x.ticker === TICKER);
    console.log(`${y}: ${q.length} bars for ${TICKER}`);
    for (const x of q) {
      bars.push({ date: x.date, close: x.close });
      isin = x.isin;
      spec = x.specification;
    }
  }
  bars.sort((a, b) => a.date.localeCompare(b.date));
  const last = bars.at(-1)!;
  console.log(`isin ${isin} spec «${spec}» last ${last.date} ${last.close}`);

  // Raw monthly min / max / last.
  const byMonth = new Map<string, number[]>();
  for (const b of bars) {
    const k = b.date.slice(0, 7);
    byMonth.set(k, [...(byMonth.get(k) ?? []), b.close]);
  }
  for (const [m, xs] of byMonth)
    if (m >= "2025-11")
      console.log(
        `  ${m} min ${Math.min(...xs).toFixed(2)} max ${Math.max(...xs).toFixed(2)} last ${xs.at(-1)!.toFixed(2)} (${xs.length})`,
      );

  const sup = await fetchSupplement(CODE, "company");
  const supEvents = (sup.status === "ok" ? sup.events : []).filter((e) => e.isin === isin);
  const company = await fetchCompany(CODE);
  const hist = company ? await fetchCashHistory(company.tradingName, 2019) : null;
  const longCash = hist ? ownClassCash({ cashEvents: hist.events }, spec) : null;
  const ev: CorporateEvent[] = [
    ...supEvents.filter((e) => e.kind !== "cash"),
    ...(longCash ?? []).map(
      (e) =>
        ({
          kind: "cash",
          isin,
          cashKind: "dividendo",
          label: "",
          amount: e.v,
          dataCom: e.d,
          exDate: nextTradingDay(e.d),
        }) as CorporateEvent,
    ),
  ];
  console.log(
    `events: ${ev.length} (non-cash ${supEvents.filter((e) => e.kind !== "cash").length}, long cash ${longCash?.length ?? "null"})`,
  );
  for (const e of ev.filter((e) => e.exDate >= "2025-10-01"))
    console.log(
      `  ${e.exDate} ${e.kind} ${"amount" in e ? e.amount : ""} ${"ratio" in e ? e.ratio : ""}`,
    );

  const adj = adjustSeries(bars, toActions(ev));
  const yearAgo = addDays(last.date, -365);
  const range = rangeOver(adj, yearAgo, last.date);
  const lastAdj = adj.at(-1)!;
  console.log(`range: ${JSON.stringify(range)}`);
  console.log(`drawdown: ${range ? (lastAdj.adjClose / range.high - 1).toFixed(4) : null}`);
  for (const b of adj
    .filter((b) => b.date >= "2025-12-01" && b.date <= "2026-03-10")
    .filter((_, i) => i % 5 === 0))
    console.log(`  ${b.date} close ${b.close} adj ${b.adjClose.toFixed(2)}`);
  const rawMax = Math.max(...bars.filter((b) => b.date >= yearAgo).map((b) => b.close));
  console.log(`raw 52w max ${rawMax} → raw fall ${(last.close / rawMax - 1).toFixed(4)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

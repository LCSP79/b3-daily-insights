/**
 * Spike: list the cash proventos of the last 12 months that the app sees
 * for a few stocks (long B3 list and the company supplement), to explain
 * dividend-yield gaps against Status Invest.
 */
import { nextTradingDay } from "../src/core/calendar";
import { fetchSupplement } from "../src/server/b3-events";
import { fetchCashHistory, fetchCompany } from "../src/server/b3-history";
import { ownClassCash } from "../src/server/opportunities";

const ITEMS = [
  { t: "GRND3", code: "GRND", spec: "ON NM" },
  { t: "RECV3", code: "RECV", spec: "ON NM" },
  { t: "CYRE3", code: "CYRE", spec: "ON NM" },
  { t: "BBDC4", code: "BBDC", spec: "PN N1" },
];
const FROM = "2025-11-01";
const YEAR_AGO = "2025-12-04";
const TODAY = "2026-12-04";

async function main() {
  for (const it of ITEMS) {
    console.log(`\n===== ${it.t}`);
    const company = await fetchCompany(it.code);
    const hist = company ? await fetchCashHistory(company.tradingName, 2019) : null;
    console.log(`trading name ${company?.tradingName}; long events ${hist?.events.length}`);
    for (const e of (hist?.events ?? []).filter((e) => e.d >= FROM))
      console.log(`  long ${e.d} ex ${nextTradingDay(e.d)} ${e.t} ${e.v} ${JSON.stringify(e)}`);
    const own = hist ? ownClassCash({ cashEvents: hist.events }, it.spec) : null;
    const inWin = (own ?? []).filter((e) => {
      const ex = nextTradingDay(e.d);
      return ex > YEAR_AGO && ex <= TODAY;
    });
    console.log(
      `own class ${own ? own[0]?.t : "null"}: ${inWin.length} in window, sum ${inWin.reduce((a, e) => a + e.v, 0).toFixed(4)}`,
    );
    const sup = await fetchSupplement(it.code, "company");
    if (sup.status !== "ok") {
      console.log(`supplement: ${sup.status}`);
      continue;
    }
    for (const e of sup.events.filter((e) => e.kind === "cash" && e.dataCom >= FROM))
      console.log(
        `  sup ${e.dataCom} ex ${e.exDate} ${e.isin} ${"amount" in e ? e.amount : ""} ${"label" in e ? e.label : ""}`,
      );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

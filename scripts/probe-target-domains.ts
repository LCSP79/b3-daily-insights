/**
 * Spike: raw B3 cash lists (paging order, duplicate rows) and Cyrela's
 * share events, to explain dividend-yield gaps against Status Invest.
 */
import { fetchSupplement } from "../src/server/b3-events";
import { cashDividendsUrl } from "../src/server/b3-history";

async function get(url: string) {
  const r = await fetch(url, { headers: { "user-agent": "Mozilla/5.0" } });
  return (await r.json()) as {
    page?: { totalPages?: number; totalRecords?: number };
    results?: Record<string, string>[];
  };
}

async function main() {
  for (const name of ["BRADESCO"]) {
    for (let p = 1; p <= 4; p++) {
      const b = await get(cashDividendsUrl(name, p));
      const rows = b.results ?? [];
      const types = [...new Set(rows.map((r) => r.typeStock))];
      console.log(
        `${name} p${p}/${b.page?.totalPages} (${b.page?.totalRecords}) rows ${rows.length} types ${types.join(",")} first ${rows[0]?.typeStock} ${rows[0]?.lastDatePriorEx} last ${rows.at(-1)?.typeStock} ${rows.at(-1)?.lastDatePriorEx}`,
      );
      if (p >= (b.page?.totalPages ?? 1)) break;
    }
  }
  for (const [name, d] of [
    ["GRENDENE", "26/12/2025"],
    ["PETRORECSA", "08/01/2026"],
  ] as const) {
    const b = await get(cashDividendsUrl(name, 1));
    console.log(`\n${name} keys: ${Object.keys(b.results?.[0] ?? {}).join(",")}`);
    for (const r of (b.results ?? []).filter((r) => r.lastDatePriorEx?.trim() === d))
      console.log("  " + JSON.stringify(r));
  }
  const sup = await fetchSupplement("CYRE", "company");
  if (sup.status === "ok")
    for (const e of sup.events.filter((e) => e.kind !== "cash"))
      console.log(`\nCYRE share event ${JSON.stringify(e)}`);
  else console.log(`CYRE supplement ${sup.status}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

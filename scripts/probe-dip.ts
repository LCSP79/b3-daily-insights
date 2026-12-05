/**
 * Spike: split history in the B3 supplement, and labels of big cash events.
 *   npx tsx scripts/probe-dip.ts
 */
import { fetchSupplement } from "../src/server/b3-events";

const BASE = "https://sistemaswebb3-listados.b3.com.br/listedCompaniesProxy/CompanyCall";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

async function main() {
  for (const code of ["BBAS", "MGLU", "GRND", "LOGG", "ITSA", "WEGE"]) {
    const r = await fetchSupplement(code, "company");
    if (r.status !== "ok") {
      console.log(`${code}: ${r.status}`);
      continue;
    }
    const splits = r.events.filter((e) => e.kind !== "cash");
    console.log(
      `${code}: splits ${splits.map((e) => `${e.kind}@${e.exDate}x${"ratio" in e ? e.ratio : ""}`).join(" ")}`,
    );
  }
  for (const [name, n] of [
    ["GRENDENE", 30],
    ["LOG COM PROP", 30],
    ["BRASIL", 12],
  ] as const) {
    const res = await fetch(
      `${BASE}/GetListedCashDividends/${b64({ language: "pt-br", pageNumber: 1, pageSize: n, tradingName: name })}`,
    );
    let j: unknown = JSON.parse(await res.text());
    if (typeof j === "string") j = JSON.parse(j);
    const rows = (j as { results: Record<string, string>[] }).results;
    console.log(`\n${name}:`);
    for (const r of rows)
      console.log(
        `  ${r.lastDatePriorEx} ${r.typeStock} ${r.corporateAction} ${r.valueCash} price ${r.closingPricePriorExDate} pct ${r.corporateActionPrice}`,
      );
  }
}
main();
export {};

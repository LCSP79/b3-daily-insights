/**
 * Spike: why does Cury (CURY) come back with no cash history from B3?
 * Prints the company lookup and the cash-dividend list for a few issuers.
 */
import { cashDividendsUrl, fetchCompany, initialCompaniesUrl } from "../src/server/b3-history";

async function raw(url: string) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const t = await res.text();
  return `${res.status} ${t.slice(0, 600)}`;
}

async function main() {
  for (const code of ["CURY", "DIRR", "BBAS"]) {
    console.log(`\n=== ${code}`);
    console.log("initial:", await raw(initialCompaniesUrl(code)));
    const c = await fetchCompany(code);
    console.log("company:", JSON.stringify(c));
    if (c) {
      console.log("cash p1:", await raw(cashDividendsUrl(c.tradingName, 1)));
      // Variants of the name B3 might use.
      for (const name of [c.tradingName.replace(/\s+S\.?\/?A\.?$/i, ""), code])
        console.log(`cash «${name}»:`, (await raw(cashDividendsUrl(name, 1))).slice(0, 300));
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

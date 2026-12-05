/**
 * Spike: run the CVM parser on real files and print a few companies.
 *   npx tsx scripts/probe-dip.ts
 */
import { filingsFromZip, cvmZipUrl } from "../src/server/cvm";
import { summarize, valuation, type Filing } from "../src/core/fundamentals";

const COMPANIES: Record<string, { name: string; price: number }> = {
  "9512": { name: "PETR4", price: 41.78 },
  "1023": { name: "BBAS3", price: 15.33 },
  "19445": { name: "CSMG3", price: 30 },
  "4170": { name: "VALE3", price: 58.4 },
  "19615": { name: "LREN3", price: 8.95 },
  "906": { name: "BBDC4", price: 14.34 },
};

async function main() {
  const all: Filing[] = [];
  for (const [kind, year] of [
    ["DFP", 2021],
    ["DFP", 2022],
    ["DFP", 2023],
    ["DFP", 2024],
    ["DFP", 2025],
    ["ITR", 2026],
  ] as const) {
    const t0 = Date.now();
    const res = await fetch(cvmZipUrl(kind, year));
    const zip = new Uint8Array(await res.arrayBuffer());
    const f = filingsFromZip(kind, year, zip);
    console.log(
      `${kind} ${year}: ${f.length} filings in ${Date.now() - t0} ms, rss ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB`,
    );
    all.push(...f.filter((x) => COMPANIES[x.cvm]));
  }
  for (const [cvm, c] of Object.entries(COMPANIES)) {
    const mine = all.filter((f) => f.cvm === cvm);
    const latest = mine.sort((a, b) => a.dtRefer.localeCompare(b.dtRefer)).at(-1);
    console.log(`\n${c.name} (${cvm}) latest`, JSON.stringify(latest));
    const s = summarize(mine);
    if (!s) continue;
    console.log(
      "  summary",
      JSON.stringify({ ...s, annual: s.annual.map((a) => [a.year, a.netIncome, a.shares]) }),
    );
    console.log(
      "  valuation",
      JSON.stringify(
        valuation(
          s,
          c.price,
          s.annual.map(() => c.price),
        ),
      ),
    );
  }
}
main();
export {};

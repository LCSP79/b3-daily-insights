/**
 * Spike: how far back do B3's proventos lists go, per issuer?
 *   npx tsx scripts/probe-dip.ts
 */
import { fetchSupplement } from "../src/server/b3-events";

async function main() {
  for (const code of ["PETR", "BBAS", "ITSA", "TAEE", "CMIG", "VALE", "BBSE", "CSMG"]) {
    try {
      const r = await fetchSupplement(code, "company");
      if (r.status !== "ok") {
        console.log(`${code}: ${r.status} ${"message" in r ? r.message : ""}`);
        continue;
      }
      const cash = events
        .filter((e) => e.kind === "cash")
        .map((e) => e.exDate)
        .sort();
      const years = [...new Set(cash.map((d) => d.slice(0, 4)))];
      console.log(
        `${code}: ${cash.length} cash events, ${cash[0]} … ${cash.at(-1)}; years ${years.join(",")}`,
      );
    } catch (err) {
      console.log(`${code}: FAILED ${err instanceof Error ? err.message : err}`);
    }
  }
}
main();
export {};

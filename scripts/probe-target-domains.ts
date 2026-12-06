/**
 * Spike: which corporate events does B3 list for Localiza (RENT3) in the
 * last year? The app's adjusted price shows a 15% fall where the market
 * shows 48%: look for a split, bonus or cash amount that would explain it.
 */
import { cashDividendsUrl, fetchCompany } from "../src/server/b3-history";
import { fetchSupplement } from "../src/server/b3-events";

async function main() {
  const c = await fetchCompany("RENT");
  console.log("company:", JSON.stringify(c));
  if (c) {
    const res = await fetch(cashDividendsUrl(c.tradingName, 1), {
      headers: { accept: "application/json" },
    });
    let body: unknown = JSON.parse(await res.text());
    if (typeof body === "string") body = JSON.parse(body);
    const rows = (body as { results?: Record<string, string>[] }).results ?? [];
    console.log("cash list since 2025:");
    for (const r of rows.filter((r) => (r.lastDatePriorEx ?? "").slice(6) >= "2025"))
      console.log(
        `  ${r.lastDatePriorEx} ${r.typeStock} ${r.corporateAction} ${r.valueCash} price-before ${r.closingPricePriorExDate}`,
      );
  }
  const sup = await fetchSupplement("RENT", "company");
  console.log("supplement:", JSON.stringify(sup).slice(0, 4000));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Spike: why does Cury (CURY) come back with no cash history from B3?
 * Prints the company lookup and the cash-dividend list for a few issuers.
 */
import { cashDividendsUrl, fetchCompany, initialCompaniesUrl } from "../src/server/b3-history";

const BASE = "https://sistemaswebb3-listados.b3.com.br/listedCompaniesProxy/CompanyCall";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

async function raw(url: string) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const t = await res.text();
  return `${res.status} ${t.slice(0, 600)}`;
}

async function main() {
  for (const code of ["CURY"]) {
    console.log(`\n=== ${code}`);
    console.log("initial:", await raw(initialCompaniesUrl(code)));
    const c = await fetchCompany(code);
    console.log("company:", JSON.stringify(c));
    if (c) {
      console.log("cash p1:", await raw(cashDividendsUrl(c.tradingName, 1)));
      // Variants of the name B3 might use.
      for (const name of [
        "CURY S.A.",
        "CURY S.A",
        "CURY SA",
        "CURY S A",
        "CURY S/A ",
        "CURY CONSTRUTORA",
        "CURY CONSTRUTORA E INCORPORADORA S.A.",
        encodeURIComponent(c.tradingName),
      ])
        console.log(`cash «${name}»:`, (await raw(cashDividendsUrl(name, 1))).slice(0, 200));
      // The supplement page (12 months) and the detail page, by issuer code.
      console.log(
        "supplement:",
        (
          await raw(
            `${BASE}/GetListedSupplementCompany/${b64({ issuingCompany: code, language: "pt-br" })}`,
          )
        ).slice(0, 400),
      );
      console.log(
        "detail:",
        (await raw(`${BASE}/GetDetail/${b64({ codeCVM: c.codeCVM, language: "pt-br" })}`)).slice(
          0,
          400,
        ),
      );
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

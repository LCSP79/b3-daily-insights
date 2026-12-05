/**
 * Spike: what do B3's listed-company endpoints return for distributions?
 *   npx tsx scripts/probe-dividends.ts
 * Prints status, top-level shape and a few sample records per endpoint.
 */
const BASE = "https://sistemaswebb3-listados.b3.com.br";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

const endpoints: [string, string][] = [
  [
    "stock supplement BBDC",
    `${BASE}/listedCompaniesProxy/CompanyCall/GetListedSupplementCompany/${b64({ issuingCompany: "BBDC", language: "pt-br" })}`,
  ],
  [
    "stock supplement BBAS",
    `${BASE}/listedCompaniesProxy/CompanyCall/GetListedSupplementCompany/${b64({ issuingCompany: "BBAS", language: "pt-br" })}`,
  ],
  [
    "stock cash dividends BRADESCO",
    `${BASE}/listedCompaniesProxy/CompanyCall/GetListedCashDividends/${b64({ language: "pt-br", pageNumber: 1, pageSize: 20, tradingName: "BRADESCO" })}`,
  ],
  [
    "fund supplement XPML",
    `${BASE}/fundsProxy/fundsCall/GetListedSupplementFunds/${b64({ cnpj: "0", identifierFund: "XPML", typeFund: 7 })}`,
  ],
  [
    "fund detail XPML",
    `${BASE}/fundsProxy/fundsCall/GetDetailFundSIG/${b64({ typeFund: 7, identifierFund: "XPML" })}`,
  ],
  [
    "fund events XPML",
    `${BASE}/fundsProxy/fundsCall/GetListedPreviousCashDividendsFunds/${b64({ identifierFund: "XPML", typeFund: 7, pageNumber: 1, pageSize: 20 })}`,
  ],
  [
    "etf supplement GOLD",
    `${BASE}/fundsProxy/fundsCall/GetListedSupplementFunds/${b64({ cnpj: "0", identifierFund: "GOLD", typeFund: 20 })}`,
  ],
];

function shape(v: unknown, depth = 0): string {
  if (Array.isArray(v)) return `[${v.length}] ${v.length ? shape(v[0], depth + 1) : ""}`;
  if (v && typeof v === "object") {
    if (depth > 2) return "{…}";
    return `{ ${Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${k}: ${shape(x, depth + 1)}`)
      .join(", ")} }`;
  }
  return typeof v;
}

async function main() {
  for (const [label, url] of endpoints) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" } });
      const text = await res.text();
      console.log(`\n=== ${label}: HTTP ${res.status}, ${text.length} chars`);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        console.log(`not JSON: ${text.slice(0, 200)}`);
        continue;
      }
      console.log(`shape: ${shape(json).slice(0, 1500)}`);
      const pretty = JSON.stringify(json, null, 1);
      console.log(pretty.slice(0, 2500));
    } catch (err) {
      console.log(`\n=== ${label}: FAILED ${err instanceof Error ? err.message : err}`);
    }
  }
}
main();

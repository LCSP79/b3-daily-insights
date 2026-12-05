/**
 * Spike: what do B3's listed-company endpoints return for distributions?
 *   npx tsx scripts/probe-dividends.ts
 * Prints status, top-level shape and a few sample records per endpoint.
 */
const BASE = "https://sistemaswebb3-listados.b3.com.br";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

const company = (code: string) =>
  `${BASE}/listedCompaniesProxy/CompanyCall/GetListedSupplementCompany/${b64({ issuingCompany: code, language: "pt-br" })}`;
const fund = (code: string) =>
  `${BASE}/fundsProxy/fundsCall/GetListedSupplementFunds/${b64({ cnpj: "0", identifierFund: code, typeFund: 7 })}`;

const endpoints: [string, string][] = [
  ["stock supplement MGLU (reverse split 2024)", company("MGLU")],
  ["stock supplement TAEE (units)", company("TAEE")],
  ["stock supplement PLPL", company("PLPL")],
  ["fund supplement TRXF", fund("TRXF")],
  ["fund supplement MXRF", fund("MXRF")],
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
      // Some endpoints return a JSON string that itself holds JSON.
      if (typeof json === "string" && json.length > 2) {
        try {
          json = JSON.parse(json);
          console.log("(double-encoded JSON, unwrapped)");
        } catch {
          /* keep as string */
        }
      }
      console.log(`shape: ${shape(json).slice(0, 1500)}`);
      const root = (Array.isArray(json) ? json[0] : json) as Record<string, unknown> | undefined;
      for (const key of ["cashDividends", "stockDividends", "subscriptions"]) {
        const list = root?.[key];
        if (Array.isArray(list)) {
          console.log(`${key}: ${list.length} items; first 3:`);
          console.log(JSON.stringify(key === "stockDividends" ? list : list.slice(0, 3), null, 1));
        }
      }
      if (root) console.log(`top-level keys: ${Object.keys(root).join(", ")}`);
      if (!root || !("cashDividends" in root))
        console.log(JSON.stringify(json, null, 1).slice(0, 1500));
    } catch (err) {
      console.log(`\n=== ${label}: FAILED ${err instanceof Error ? err.message : err}`);
    }
  }
}
main();

export {};

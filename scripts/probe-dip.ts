/**
 * Spike: a longer proventos history than the "supplement" (which keeps ~12 months).
 *   npx tsx scripts/probe-dip.ts
 */
const BASE = "https://sistemaswebb3-listados.b3.com.br/listedCompaniesProxy/CompanyCall";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

async function get(label: string, url: string) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  const text = await res.text();
  console.log(`\n=== ${label}: HTTP ${res.status}, ${text.length} chars\n${text.slice(0, 700)}`);
  return text;
}

async function main() {
  // Company list → trading name for an issuer code.
  await get(
    "GetInitialCompanies PETR",
    `${BASE}/GetInitialCompanies/${b64({ language: "pt-br", pageNumber: 1, pageSize: 5, company: "PETR" })}`,
  );
  for (const tradingName of ["PETROBRAS", "BRASIL", "CEMIG"]) {
    const text = await get(
      `GetListedCashDividends ${tradingName}`,
      `${BASE}/GetListedCashDividends/${b64({ language: "pt-br", pageNumber: 1, pageSize: 120, tradingName })}`,
    );
    try {
      let j: unknown = JSON.parse(text);
      if (typeof j === "string") j = JSON.parse(j);
      const results =
        (
          j as {
            results?: {
              dateApproval?: string;
              lastDatePriorEx?: string;
              corporateAction?: string;
            }[];
            page?: unknown;
          }
        ).results ?? [];
      const dates = results.map((r) => r.lastDatePriorEx ?? r.dateApproval ?? "").filter(Boolean);
      console.log(
        `--> ${results.length} rows; page ${JSON.stringify((j as { page?: unknown }).page)}; first ${dates.at(-1)} last ${dates[0]}`,
      );
      console.log(`--> keys ${Object.keys(results[0] ?? {}).join(",")}`);
    } catch (err) {
      console.log(`--> parse failed: ${err instanceof Error ? err.message : err}`);
    }
  }
}
main();
export {};

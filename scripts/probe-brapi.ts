/**
 * Spike: does brapi.dev have analysts' target prices for the owner's stocks?
 * Runs in GitHub Actions with the BRAPI_TOKEN secret; prints coverage only
 * (never the token).
 */
const token = process.env.BRAPI_TOKEN;
const HOLDINGS = [
  "AXIA3",
  "AZZA3",
  "B3SA3",
  "BBAS3",
  "BBDC4",
  "ECOR3",
  "LREN3",
  "MRVE3",
  "PGMN3",
  "PLPL3",
  "RADL3",
  "RENT3",
  "TFCO4",
  "USIM3",
];
const LARGE = ["PETR4", "VALE3", "ITUB4", "WEGE3", "GRND3", "ABEV3", "TAEE11", "MGLU3"];

type Row = Record<string, unknown>;

async function get(url: string) {
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text.slice(0, 200);
  }
  return { status: res.status, body };
}

const fields = [
  "currentPrice",
  "targetMeanPrice",
  "targetMedianPrice",
  "targetHighPrice",
  "targetLowPrice",
  "numberOfAnalystOpinions",
  "recommendationKey",
  "recommendationMean",
] as const;

async function main() {
  console.log(`token set: ${token ? "yes" : "NO (sandbox tickers only)"}`);
  const out: Row[] = [];
  for (const t of [...HOLDINGS, ...LARGE]) {
    // v1 quote with the financialData module.
    const v1 = await get(`https://brapi.dev/api/quote/${t}?modules=financialData`);
    const r = (v1.body as { results?: { financialData?: Row; regularMarketPrice?: number }[] })
      ?.results?.[0];
    const fd = r?.financialData ?? null;
    const row: Row = { ticker: t, http: v1.status, price: r?.regularMarketPrice ?? null };
    for (const f of fields) row[f] = fd ? (fd[f] ?? null) : null;
    if (!fd) row.error = JSON.stringify(v1.body).slice(0, 160);
    out.push(row);
    await new Promise((ok) => setTimeout(ok, 400));
  }
  console.table(
    out.map((r) => ({
      ticker: r.ticker,
      http: r.http,
      price: r.price,
      mean: r.targetMeanPrice,
      median: r.targetMedianPrice,
      high: r.targetHighPrice,
      low: r.targetLowPrice,
      n: r.numberOfAnalystOpinions,
      rec: r.recommendationKey,
    })),
  );
  const errors = out.filter((r) => r.error);
  if (errors.length) for (const e of errors) console.log(`${e.ticker}: ${e.error}`);
  const covered = out.filter((r) => typeof r.targetMeanPrice === "number").length;
  console.log(`\nwith a target price: ${covered} of ${out.length}`);

  // The v2 endpoint, for one ticker, to compare.
  const v2 = await get("https://brapi.dev/api/v2/stocks/financial-data?symbols=PETR4,BBAS3");
  console.log(`\nv2 financial-data HTTP ${v2.status}:`);
  console.log(JSON.stringify(v2.body, null, 1).slice(0, 1500));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

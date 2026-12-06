/**
 * Spike: does restricting the news search to financial news sites find more
 * analysts' target prices? Compares, per stock: the app's current search,
 * the same query limited to news sites (topic news), and limited to them
 * with the general index. Tavily key from GitHub secrets, never printed.
 */
import { extractTargets, summarizeTargets, type TargetQuote } from "../src/core/targets";

const DOMAINS = [
  "br.investing.com",
  "infomoney.com.br",
  "moneytimes.com.br",
  "valor.globo.com",
  "einvestidor.estadao.com.br",
  "br.advfn.com",
  "seudinheiro.com",
  "exame.com",
  "forbes.com.br",
  "suno.com.br",
  "bloomberglinea.com.br",
  "istoedinheiro.com.br",
];

const STOCKS: [string, string[], number][] = [
  ["AXIA3", ["AXIA3", "Axia", "Eletrobras", "ELET3"], 48.13],
  ["AZZA3", ["AZZA3", "Azzas"], 14.45],
  ["B3SA3", ["B3SA3", "B3"], 15.56],
  ["BBAS3", ["BBAS3", "Banco do Brasil"], 15.33],
  ["BBDC4", ["BBDC4", "Bradesco"], 14.34],
  ["ECOR3", ["ECOR3", "Ecorodovias"], 7.08],
  ["LREN3", ["LREN3", "Renner", "Lojas Renner"], 8.95],
  ["MRVE3", ["MRVE3", "MRV"], 5.45],
  ["PGMN3", ["PGMN3", "Pague Menos"], 2.77],
  ["PLPL3", ["PLPL3", "Plano & Plano", "Plano e Plano"], 4.43],
  ["RADL3", ["RADL3", "Raia Drogasil", "RD Saúde", "Raia"], 16.53],
  ["RENT3", ["RENT3", "Localiza"], 28.54],
  ["TFCO4", ["TFCO4", "Track & Field", "Track&Field"], 9.5],
  ["USIM3", ["USIM3", "USIM5", "Usiminas"], 4.7],
  ["PETR4", ["PETR4", "Petrobras"], 41.78],
  ["VALE3", ["VALE3", "Vale"], 58.4],
  ["ITUB4", ["ITUB4", "Itaú Unibanco"], 40.81],
  ["WEGE3", ["WEGE3", "WEG"], 49.59],
  ["GRND3", ["GRND3", "Grendene"], 3.72],
  ["ABEV3", ["ABEV3", "Ambev"], 16.24],
  ["TAEE11", ["TAEE11", "Taesa"], 39.15],
  ["MGLU3", ["MGLU3", "Magazine Luiza", "Magalu"], 9.92],
];

type Doc = { text: string; url: string; date: string | null; title?: string };

async function tavily(body: Record<string, unknown>): Promise<Doc[]> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.TAVILY_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ max_results: 10, search_depth: "basic", time_range: "year", ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const json = (await res.json()) as {
    results?: { title?: string; url: string; content?: string; published_date?: string }[];
  };
  return (json.results ?? []).map((r) => {
    const d = r.published_date ? new Date(r.published_date) : null;
    return {
      title: r.title ?? "",
      url: r.url,
      text: r.content ?? "",
      date: d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null,
    };
  });
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

async function main() {
  if (!process.env.TAVILY_API_KEY) throw new Error("TAVILY_API_KEY missing");
  const today = new Date().toISOString().slice(0, 10);
  const variants: [string, (q: string) => Record<string, unknown>][] = [
    ["atual", (q) => ({ query: q, topic: "news" })],
    ["sites-news", (q) => ({ query: q, topic: "news", include_domains: DOMAINS })],
    ["sites-geral", (q) => ({ query: q, topic: "general", include_domains: DOMAINS })],
  ];
  const table: Record<string, Record<string, Set<string>>> = {};
  const all: Record<string, TargetQuote[]> = {};
  for (const [ticker, names, price] of STOCKS) {
    const q = `${ticker} ${names[1] ?? ""} preço-alvo recomendação`.trim();
    table[ticker] = {};
    all[ticker] = [];
    for (const [name, body] of variants) {
      let docs: Doc[] = [];
      try {
        docs = await tavily(body(q));
      } catch (e) {
        console.log(`${ticker} ${name}: ERROR ${e instanceof Error ? e.message : e}`);
      }
      const found = docs.flatMap((d) => extractTargets(d, names, price));
      table[ticker]![name] = new Set(found.map((f) => f.house));
      all[ticker]!.push(...found);
      console.log(
        `${ticker} ${name.padEnd(11)} ${docs.length} results · ${found.length} targets · sites: ${[...new Set(docs.map((d) => host(d.url)))].slice(0, 6).join(", ")}`,
      );
      for (const f of found)
        console.log(
          `    ${f.house.padEnd(16)} R$ ${f.target.toFixed(2).padStart(7)} ${(f.recommendation ?? "-").padEnd(7)} ${f.date} ${host(f.url)}`,
        );
      await new Promise((ok) => setTimeout(ok, 250));
    }
  }
  console.log(
    "\nSUMMARY ticker | atual | sites-news | sites-geral | union (latest per house, 6 months)",
  );
  const covered: Record<string, number> = { atual: 0, "sites-news": 0, "sites-geral": 0, union: 0 };
  for (const [t] of STOCKS) {
    const s = summarizeTargets(all[t]!, today);
    const row = variants.map(([n]) => table[t]![n]!.size);
    variants.forEach(([n], i) => (covered[n]! += row[i]! > 0 ? 1 : 0));
    if (s) covered.union!++;
    console.log(
      `${t.padEnd(7)} ${row.map((x) => String(x).padStart(3)).join(" ")}   ${s ? `${s.houses.length} casas, mediana R$ ${s.median.toFixed(2)}: ${s.houses.map((h) => h.house).join(", ")}` : "-"}`,
    );
  }
  console.log(`\nstocks with at least one house: ${JSON.stringify(covered)} of ${STOCKS.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

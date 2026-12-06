/**
 * Spike: can news search find analysts' target prices for the owner's
 * stocks? Compares Tavily and Exa (keys from GitHub secrets, never printed).
 * Prints, per ticker, what each found: house, target, recommendation, date,
 * site; and a short excerpt so the numbers can be checked by hand.
 */
import { extractTargets, type TargetQuote } from "../src/core/targets";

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

const since = new Date(Date.now() - 183 * 86_400_000).toISOString().slice(0, 10);
type Doc = { text: string; url: string; date: string | null; title?: string };

async function tavily(q: string): Promise<Doc[]> {
  const key = process.env.TAVILY_API_KEY;
  if (!key) return [];
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: q,
      topic: "news",
      time_range: "year",
      max_results: 10,
      search_depth: "basic",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`tavily HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as {
    results?: { title: string; url: string; content: string; published_date?: string }[];
  };
  return (body.results ?? []).map((r) => ({
    title: r.title,
    url: r.url,
    text: r.content ?? "",
    date: r.published_date ? new Date(r.published_date).toISOString().slice(0, 10) : null,
  }));
}

async function exa(q: string): Promise<Doc[]> {
  const key = process.env.EXA_API_KEY;
  if (!key) return [];
  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: q,
      type: "auto",
      numResults: 10,
      startPublishedDate: `${since}T00:00:00.000Z`,
      contents: { text: { maxCharacters: 6000 } },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`exa HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = (await res.json()) as {
    results?: { title: string; url: string; text?: string; publishedDate?: string }[];
  };
  return (body.results ?? []).map((r) => ({
    title: r.title,
    url: r.url,
    text: r.text ?? "",
    date: r.publishedDate ? r.publishedDate.slice(0, 10) : null,
  }));
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

async function main() {
  console.log(
    `tavily key: ${process.env.TAVILY_API_KEY ? "yes" : "NO"} · exa key: ${process.env.EXA_API_KEY ? "yes" : "NO"} · since ${since}`,
  );
  const summary: Record<string, { tavily: number; exa: number; houses: Set<string> }> = {};
  for (const [ticker, names, price] of STOCKS) {
    const q = `${names[1] ?? ticker} ${ticker} preço-alvo recomendação`;
    summary[ticker] = { tavily: 0, exa: 0, houses: new Set() };
    for (const [prov, fn] of [
      ["tavily", tavily],
      ["exa", exa],
    ] as const) {
      let docs: Doc[] = [];
      try {
        docs = await fn(q);
      } catch (e) {
        console.log(`${ticker} ${prov}: ERROR ${e instanceof Error ? e.message : e}`);
        continue;
      }
      const recent = docs.filter((d) => !d.date || d.date >= since);
      const found: (TargetQuote & { excerpt: string })[] = [];
      for (const d of recent) {
        for (const t of extractTargets(d, names, price)) {
          const i = d.text.search(/pre[çc]o[- ]?alvo|target/i);
          found.push({
            ...t,
            excerpt: d.text.slice(Math.max(0, i - 60), i + 90).replace(/\s+/g, " "),
          });
        }
      }
      summary[ticker]![prov] = found.length;
      for (const f of found) summary[ticker]!.houses.add(f.house);
      console.log(
        `\n${ticker} · ${prov}: ${docs.length} results, ${recent.length} recent, ${found.length} targets`,
      );
      for (const f of found)
        console.log(
          `  ${f.house.padEnd(16)} R$ ${f.target.toFixed(2).padStart(7)} ${(f.recommendation ?? "-").padEnd(7)} ${f.date ?? "????-??-??"} ${host(f.url)}  «${f.excerpt}»`,
        );
      await new Promise((ok) => setTimeout(ok, 300));
    }
  }
  console.log("\nSUMMARY ticker | tavily targets | exa targets | houses");
  for (const [t, s] of Object.entries(summary))
    console.log(
      `${t.padEnd(7)} ${String(s.tavily).padStart(3)} ${String(s.exa).padStart(3)}  ${[...s.houses].join(", ")}`,
    );
  const withAny = Object.values(summary).filter((s) => s.tavily + s.exa > 0).length;
  console.log(`\nstocks with at least one target: ${withAny} of ${STOCKS.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

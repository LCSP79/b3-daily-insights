/**
 * Spike: why do some big stocks (Bradesco) come back without target prices?
 * Tries several phrasings and prints, for each result, the sentences that
 * mention a target, and what the extractor read from them.
 */
import { extractTargets } from "../src/core/targets";

type Doc = { text: string; url: string; date: string | null; title: string };

async function tavily(query: string, extra: Record<string, unknown> = {}): Promise<Doc[]> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.TAVILY_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query,
      topic: "news",
      time_range: "year",
      max_results: 10,
      search_depth: "basic",
      ...extra,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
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

const CASES: [string, string[], number, string[]][] = [
  [
    "BBDC4",
    ["BBDC4", "BBDC3", "Bradesco"],
    14.34,
    [
      "BBDC4 Bradesco preço-alvo recomendação",
      "Bradesco BBDC4 preço-alvo",
      "preço-alvo Bradesco ações eleva reduz",
      "Bradesco recomendação compra neutra preço-alvo banco",
    ],
  ],
  [
    "GRND3",
    ["GRND3", "Grendene"],
    3.72,
    ["GRND3 Grendene preço-alvo recomendação", "Grendene preço-alvo"],
  ],
];

async function main() {
  for (const [ticker, names, price, queries] of CASES) {
    for (const q of queries) {
      for (const extra of [{}, { search_depth: "advanced" }]) {
        const docs = await tavily(q, extra);
        const found = docs.flatMap((d) => extractTargets(d, names, price));
        console.log(
          `\n=== ${ticker} «${q}» ${JSON.stringify(extra)}: ${docs.length} results, ${found.length} targets`,
        );
        for (const f of found)
          console.log(`  FOUND ${f.house} R$ ${f.target} ${f.recommendation ?? "-"} ${f.date}`);
        for (const d of docs) {
          const host = new URL(d.url).hostname.replace(/^www\./, "");
          const hits = `${d.title}. ${d.text}`
            .replace(/\s+/g, " ")
            .split(/(?<=[.!?])\s+/)
            .filter((s) => /alvo|target/i.test(s))
            .map((s) => s.slice(0, 220));
          console.log(`  - ${d.date ?? "sem data"} ${host} | ${d.title.slice(0, 90)}`);
          for (const h of hits.slice(0, 3)) console.log(`      › ${h}`);
        }
        await new Promise((ok) => setTimeout(ok, 300));
      }
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import type { Db } from "mongodb";
import { addDays } from "@/core/calendar";
import { issuerCode } from "@/core/corporate-events";
import { computePositions, openPositions } from "@/core/positions";
import { extractTargets, summarizeTargets, type TargetSummary } from "@/core/targets";
import {
  COLLECTIONS,
  getBars,
  getSetting,
  loadTargetQuotes,
  loadTransactions,
  saveTargetQuotes,
  setSetting,
  type AssetDoc,
} from "./store";

/** Search budget: Tavily's free plan has 1,000 searches a month (about 400 used). */
const HELD_EVERY_DAYS = 3;
const LIST_EVERY_DAYS = 7;
const MAX_PER_RUN = 15;
/** Asset short names too generic to identify a company in a sentence. */
const GENERIC = new Set(["BRASIL", "BANCO", "ENERGIA", "SANEAMENTO", "CIA", "PARTICIPACOES"]);

export interface NewsDoc {
  title: string;
  url: string;
  text: string;
  date: string | null;
}

/**
 * Financial news sites that report target-price changes. A second search
 * limited to them finds houses the open search misses (6 more in a test of
 * 22 stocks); it runs for the owner's stocks only, to keep within budget.
 */
export const NEWS_SITES = [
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

/** One news search on Tavily (snippets only; pages are not opened). */
export async function tavilySearch(
  query: string,
  key: string,
  fetchImpl: typeof fetch = fetch,
  domains?: readonly string[],
): Promise<NewsDoc[]> {
  const res = await fetchImpl("https://api.tavily.com/search", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      topic: "news",
      time_range: "year",
      max_results: 10,
      search_depth: "basic",
      ...(domains ? { include_domains: domains } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
  const body = (await res.json()) as {
    results?: { title?: string; url: string; content?: string; published_date?: string }[];
  };
  return (body.results ?? []).map((r) => {
    const d = r.published_date ? new Date(r.published_date) : null;
    return {
      title: r.title ?? "",
      url: r.url,
      text: r.content ?? "",
      date: d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null,
    };
  });
}

/**
 * Companies that are also research houses: their own name is never the
 * author of a target on themselves, and the news call them by these names.
 */
const OWN_HOUSES: Record<string, { houses: string[]; names: string[] }> = {
  BBDC: { houses: ["Bradesco", "Bradesco BBI"], names: ["Bradesco"] },
  ITUB: { houses: ["Itaú", "Itaú BBA"], names: ["Itaú Unibanco", "Itaú"] },
  ITSA: { houses: ["Itaú", "Itaú BBA"], names: ["Itaúsa"] },
  BBAS: { houses: ["BB Investimentos"], names: ["Banco do Brasil"] },
  SANB: { houses: ["Santander"], names: ["Santander"] },
  BPAC: { houses: ["BTG Pactual"], names: ["BTG Pactual", "BTG"] },
  XPBR: { houses: ["XP"], names: ["XP Inc"] },
  INBR: { houses: ["Inter"], names: ["Banco Inter"] },
};

/** Houses that are the company itself (see OWN_HOUSES). */
export const ownHouses = (ticker: string) => OWN_HOUSES[issuerCode(ticker)]?.houses ?? [];

/** Ways a company is written: its tickers and its short name (when specific). */
export function namesFor(ticker: string, assetName: string | undefined) {
  const code = issuerCode(ticker);
  const names = [
    ticker,
    ...["3", "4", "5", "6", "11"].map((n) => `${code}${n}`),
    ...(OWN_HOUSES[code]?.names ?? []),
  ];
  const name = (assetName ?? "").trim();
  if (name.length >= 4 && !GENERIC.has(name.toUpperCase())) names.push(name);
  return [...new Set(names)];
}

/**
 * Search the news for analysts' target prices: the owner's stocks every few
 * days and the Oportunidades list once a week, within the search budget and
 * the job's time. Only facts are stored (house, target, recommendation,
 * date, link).
 */
export async function refreshTargets(
  db: Db,
  session: string,
  opts: { deadline?: number; fetchImpl?: typeof fetch; key?: string; max?: number } = {},
) {
  const key = opts.key ?? process.env.TAVILY_API_KEY;
  if (!key) return { status: "no_key" as const, searched: 0, found: 0, remaining: 0 };

  const held = [
    ...new Set(
      openPositions(computePositions(await loadTransactions(db), { asOf: session }))
        .filter((p) => p.assetClass === "stock" || p.assetClass === "unit")
        .map((p) => p.ticker),
    ),
  ];
  const list =
    (await getSetting<{ date: string; tickers: string[] }>(db, "dip_hits"))?.tickers ?? [];
  const log = (await getSetting<Record<string, string>>(db, "target_searches")) ?? {};
  const due = (t: string, every: number) => !log[t] || log[t]! <= addDays(session, -every);
  const todo = [
    ...held.filter((t) => due(t, HELD_EVERY_DAYS)),
    ...list.filter((t) => !held.includes(t) && due(t, LIST_EVERY_DAYS)),
  ].sort((a, b) => (log[a] ?? "").localeCompare(log[b] ?? ""));

  const assets = new Map(
    (
      await db
        .collection<AssetDoc>(COLLECTIONS.assets)
        .find({ _id: { $in: todo } })
        .toArray()
    ).map((a) => [a._id, a]),
  );
  const bars = await getBars(db, addDays(session, -10), session, todo);
  const price = new Map<string, number>();
  for (const b of bars) price.set(b.ticker, b.close); // sorted by date: the last wins

  let searched = 0;
  let found = 0;
  const errors: string[] = [];
  for (const t of todo.slice(0, opts.max ?? MAX_PER_RUN)) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    const a = assets.get(t);
    const names = namesFor(t, a?.name);
    const query = `${t} ${names.at(-1) !== names[0] ? names.at(-1) : ""} preço-alvo recomendação`
      .replace(/\s+/g, " ")
      .trim();
    try {
      const docs = await tavilySearch(query, key, opts.fetchImpl);
      // The owner's stocks: also the financial news sites (see NEWS_SITES).
      if (held.includes(t))
        docs.push(...(await tavilySearch(query, key, opts.fetchImpl, NEWS_SITES)));
      const quotes = docs.flatMap((d) =>
        extractTargets(d, names, price.get(t) ?? null, ownHouses(t)),
      );
      found += await saveTargetQuotes(db, t, quotes);
      log[t] = session;
      searched++;
    } catch (err) {
      errors.push(`${t}: ${err instanceof Error ? err.message : err}`);
      if (errors.length >= 3) break; // key or quota problem: stop for today
    }
  }
  await setSetting(db, "target_searches", log);
  return {
    status: errors.length ? ("partial" as const) : ("ok" as const),
    searched,
    found,
    remaining: Math.max(0, todo.length - searched),
    errors,
  };
}

/** Each ticker's houses (latest target per house, last 6 months) and median. */
export async function targetsFor(
  db: Db,
  session: string,
  tickers: readonly string[],
): Promise<Map<string, TargetSummary>> {
  const quotes = await loadTargetQuotes(db, tickers, addDays(session, -183));
  const out = new Map<string, TargetSummary>();
  for (const [t, q] of quotes) {
    const s = summarizeTargets(q, session);
    if (s) out.set(t, s);
  }
  return out;
}

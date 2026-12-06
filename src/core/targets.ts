/**
 * Analysts' target prices quoted in news: find "preço-alvo de R$ X" (or
 * "de R$ A para R$ B") in sentences about the company, with the house and
 * the recommendation named nearby. Only facts are kept (house, number,
 * recommendation, date, link), never the article's text.
 */

export interface TargetQuote {
  house: string;
  target: number;
  recommendation: "compra" | "neutra" | "venda" | null;
  date: string | null;
  url: string;
}

/** Houses as they appear in Brazilian financial news; first match wins. */
export const HOUSES: [string, RegExp][] = [
  ["BTG Pactual", /\bBTG\b/i],
  ["XP", /\bXP\b/],
  ["Itaú BBA", /\bIta[uú] ?BBA\b/i],
  ["Bradesco BBI", /\bBradesco ?BBI\b/i],
  ["Safra", /\bSafra\b/i],
  ["Santander", /\bSantander\b/i],
  ["Goldman Sachs", /\bGoldman\b/i],
  ["JPMorgan", /\bJ\.? ?P\.? ?Morgan\b/i],
  ["Morgan Stanley", /\bMorgan Stanley\b/i],
  ["Citi", /\bCiti(group|bank)?\b/i],
  ["Bank of America", /\b(BofA|Bank of America)\b/i],
  ["UBS BB", /\bUBS\b/i],
  ["HSBC", /\bHSBC\b/i],
  ["Genial", /\bGenial\b/i],
  ["Ativa", /\bAtiva Investimentos\b/i],
  ["Inter", /\bInter (Research|Invest)\b/i],
  ["BB Investimentos", /\bBB Investimentos\b/i],
  ["Eleven", /\bEleven\b/i],
  ["Barclays", /\bBarclays\b/i],
  ["Jefferies", /\bJefferies\b/i],
  ["Deutsche Bank", /\bDeutsche\b/i],
  ["Credit Suisse", /\bCredit Suisse\b/i],
  ["Morningstar", /\bMorningstar\b/i],
  ["Planner", /\bPlanner\b/i],
  ["Guide", /\bGuide Investimentos\b/i],
  ["Mirae", /\bMirae\b/i],
  ["Empiricus", /\bEmpiricus\b/i],
  ["Monte Bravo", /\bMonte Bravo\b/i],
  ["Levante", /\bLevante\b/i],
  ["Nord", /\bNord (Research|Investimentos)\b/i],
  ["Suno", /\bSuno\b/i],
  ["Warren", /\bWarren\b/i],
  ["Itaú", /\bIta[uú]\b/i],
  ["Bradesco", /\bBradesco\b/i],
];

const RECS: [TargetQuote["recommendation"], RegExp][] = [
  ["compra", /\b(compra|outperform|overweight|buy|acima da m[eé]dia)\b/i],
  ["venda", /\b(venda|underperform|underweight|sell|abaixo da m[eé]dia)\b/i],
  ["neutra", /\b(neutr[ao]|manter|market perform|equal[- ]?weight|hold|em linha|marketperform)\b/i],
];

const SOCIAL =
  /\/\/(www\.)?(instagram|facebook|x|twitter|tiktok|youtube|linkedin|threads|t\.me|whatsapp)\.(com|me|net)\b/i;

/** A price in reais: "1.250,00", "20", "20,5" (a dot only as thousands). */
const BRL = String.raw`(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?)`;

/** A company name or ticker as a whole word, accents and symbols escaped. */
const nameRe = (n: string, flags: string) =>
  new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, flags);

const num = (s: string) => Number(s.replace(/\./g, "").replace(",", "."));

/** Split into sentences, keeping it simple (news prose). */
function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ"“])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Target prices for one company in one article. `names` are the ways the
 * company is written (ticker, trading name…). A sentence counts when it, or
 * the one before, names the company. A target far from today's price
 * (below 30% or above 4×) is dropped as a misread.
 */
export function extractTargets(
  doc: { text: string; url: string; date: string | null; title?: string },
  names: readonly string[],
  price: number | null,
  /** Houses that are the company itself (Bradesco for BBDC4): never the author. */
  excludeHouses: readonly string[] = [],
): TargetQuote[] {
  const out: TargetQuote[] = [];
  // Undated pages and social media posts are not sources to show.
  if (!doc.date || SOCIAL.test(doc.url)) return out;
  const mentions = (s: string) => names.some((n) => nameRe(n, "i").test(s));
  const list = sentences(`${doc.title ? doc.title + ". " : ""}${doc.text}`);
  for (let i = 0; i < list.length; i++) {
    const s = list[i]!;
    if (!/(pre[çc]o[- ]?alvo|target price|price target|valor justo)/i.test(s)) continue;
    if (!mentions(s) && !(i > 0 && mentions(list[i - 1]!))) continue;
    // "de R$ 56,50 para R$ 50,00": the new one; else the first R$ after
    // "alvo" that is not an old value cut off by the snippet ("de R$ 45…").
    const after = s.slice(s.search(/(pre[çc]o[- ]?alvo|target|valor justo)/i));
    const toNew = new RegExp(`para\\s*R\\$ ?${BRL}`, "i").exec(after);
    const single = new RegExp(`R\\$ ?${BRL}`, "i").exec(after);
    // Cut off only when nothing follows (or an ellipsis): "…de R$ 20." is a
    // full sentence ending in the target.
    const rest = single ? after.slice(single.index + single[0].length).trim() : "";
    const cutOld =
      single &&
      /\bde\s*$/i.test(after.slice(0, single.index)) &&
      (rest === "" || /^(\.\.\.|…|\[\.\.\.\])/.test(rest));
    const value = toNew ? num(toNew[1]!) : single && !cutOld ? num(single[1]!) : NaN;
    if (!Number.isFinite(value) || value <= 0) continue;
    if (price && (value < price * 0.3 || value > price * 4)) continue;
    // The company's own names are not the house that wrote about it: "o
    // Bradesco teve o preço-alvo cortado pelo JPMorgan" is JPMorgan's.
    const masked = (t: string) => names.reduce((acc, n) => acc.replace(nameRe(n, "gi"), " "), t);
    const allowed = HOUSES.filter(([h]) => !excludeHouses.includes(h));
    const own = masked(s);
    const context = masked(`${list[i - 1] ?? ""} ${s}`);
    const house =
      allowed.find(([, re]) => re.test(own))?.[0] ??
      allowed.find(([, re]) => re.test(context))?.[0];
    HOUSES.find(([, re]) => re.test(s))?.[0] ?? HOUSES.find(([, re]) => re.test(context))?.[0];
    if (!house) continue;
    const recommendation = RECS.find(([, re]) => re.test(s))?.[0] ?? null;
    // One per house per article: the first statement is the headline one.
    if (!out.some((q) => q.house === house))
      out.push({ house, target: value, recommendation, date: doc.date, url: doc.url });
  }
  return out;
}

export interface TargetSummary {
  /** Latest quote of each house within the window, newest first. */
  houses: TargetQuote[];
  median: number;
  low: number;
  high: number;
}

/**
 * The latest target of each house within `days` of `today` (news restate
 * old targets, so the most recent statement wins), and their median and
 * range. Null when no house is left.
 */
export function summarizeTargets(
  quotes: readonly TargetQuote[],
  today: string,
  days = 183,
): TargetSummary | null {
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const latest = new Map<string, TargetQuote>();
  for (const q of quotes) {
    if (!q.date || q.date < since || q.date > today) continue;
    const cur = latest.get(q.house);
    if (!cur || q.date > cur.date!) latest.set(q.house, q);
  }
  const houses = [...latest.values()].sort((a, b) => b.date!.localeCompare(a.date!));
  if (houses.length === 0) return null;
  const xs = houses.map((h) => h.target).sort((a, b) => a - b);
  const m = Math.floor(xs.length / 2);
  return {
    houses,
    median: xs.length % 2 ? xs[m]! : (xs[m - 1]! + xs[m]!) / 2,
    low: xs[0]!,
    high: xs.at(-1)!,
  };
}

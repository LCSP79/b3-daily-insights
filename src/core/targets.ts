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
): TargetQuote[] {
  const out: TargetQuote[] = [];
  const mentions = (s: string) =>
    names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(s));
  const list = sentences(`${doc.title ? doc.title + ". " : ""}${doc.text}`);
  for (let i = 0; i < list.length; i++) {
    const s = list[i]!;
    if (!/(pre[çc]o[- ]?alvo|target price|price target|valor justo)/i.test(s)) continue;
    if (!mentions(s) && !(i > 0 && mentions(list[i - 1]!))) continue;
    // "de R$ 56,50 para R$ 50,00": the new one; else the first R$ after "alvo".
    const after = s.slice(s.search(/(pre[çc]o[- ]?alvo|target|valor justo)/i));
    const change =
      /R\$ ?([\d.]+(?:,\d+)?)\s*(?:\/a[çc][ãa]o\s*)?para\s*R\$ ?([\d.]+(?:,\d+)?)/i.exec(after);
    const single = /R\$ ?([\d.]+(?:,\d+)?)/i.exec(after);
    const value = change ? num(change[2]!) : single ? num(single[1]!) : NaN;
    if (!Number.isFinite(value) || value <= 0) continue;
    if (price && (value < price * 0.3 || value > price * 4)) continue;
    const context = `${list[i - 1] ?? ""} ${s}`;
    const house =
      HOUSES.find(([, re]) => re.test(s))?.[0] ?? HOUSES.find(([, re]) => re.test(context))?.[0];
    if (!house) continue;
    const recommendation = RECS.find(([, re]) => re.test(s))?.[0] ?? null;
    if (!out.some((q) => q.house === house && q.target === value))
      out.push({ house, target: value, recommendation, date: doc.date, url: doc.url });
  }
  return out;
}

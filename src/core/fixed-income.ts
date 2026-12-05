import { parseCsv } from "./csv";
import { accrueByCdi, type DailyRate } from "./finance";

/**
 * XP fixed income (CDB/LCA/LCI) and account cash.
 *
 * Valuation rule for now (PLAN §4.10, docs/decisions.md): start from the last
 * value shown by XP and accrue it by the contracted % of CDI after that date.
 * Accruing from the principal since the application date came out about
 * 0.6% above XP for every lot, so it is not used until that is explained.
 */

export interface FixedIncomeLot {
  id: string;
  account: string;
  /** CDB | LCA | LCI | Saldo (account cash) */
  product: string;
  issuer: string;
  applicationDate?: string;
  maturity?: string;
  /** Fraction of CDI, e.g. 0.815. 0 for account cash. */
  pctOfCdi: number;
  taxExempt: boolean;
  principal?: number;
  status: "active" | "redeemed";
  note?: string;
  lastValue?: number;
  lastValueDate?: string;
}

export function parseFixedIncomeCsv(text: string): FixedIncomeLot[] {
  return parseCsv(text).map((r, i) => {
    const rate = (r.rate ?? "").trim();
    const m = /^([\d.,]+)%\s*CDI$/i.exec(rate);
    const num = (s?: string) => (s && s.trim() ? Number(s.replace(",", ".")) : undefined);
    return {
      id: `${r.account}|${r.product}|${r.issuer}|${r.application_date || "-"}|${r.principal || i}`,
      account: r.account!,
      product: r.product!,
      issuer: r.issuer!,
      applicationDate: r.application_date || undefined,
      maturity: r.maturity || undefined,
      pctOfCdi: m ? Number(m[1]!.replace(",", ".")) / 100 : 0,
      taxExempt: r.tax_exempt === "yes",
      principal: num(r.principal),
      status: r.status === "redeemed" ? "redeemed" : "active",
      note: r.note || undefined,
      lastValue: num(r.xp_value),
      lastValueDate: r.xp_value_date || undefined,
    };
  });
}

export interface LotValue {
  lot: FixedIncomeLot;
  value: number;
  /** "xp" when the value is XP's own figure, "estimated" when accrued from it. */
  basis: "xp" | "estimated";
  /** Gross gain on the day (CDI of `date` × % contracted). */
  dayGain: number;
  /** Gross gain in the last closed calendar month, when the lot existed. */
  lastMonthGain: number | null;
  /** Value at the start of that month (or the principal, if applied during it). */
  lastMonthBase: number | null;
  /** Income tax rate applied at maturity (0 for LCA/LCI). */
  irRate: number;
}

/**
 * Brazilian income tax on fixed income by holding period ("tabela
 * regressiva"), taken here at maturity: up to 180 days 22,5%; up to 360
 * 20%; up to 720 17,5%; above 15%. LCA/LCI are exempt.
 */
export function irRateAtMaturity(
  lot: Pick<FixedIncomeLot, "taxExempt" | "applicationDate" | "maturity">,
) {
  if (lot.taxExempt || !lot.applicationDate || !lot.maturity) return 0;
  const days = (Date.parse(lot.maturity) - Date.parse(lot.applicationDate)) / 86_400_000;
  if (days <= 180) return 0.225;
  if (days <= 360) return 0.2;
  if (days <= 720) return 0.175;
  return 0.15;
}

/**
 * Gross value of a lot at the end of `date`, anchored on XP's figure: grown
 * by % of CDI after XP's date, discounted by it before (down to the
 * application date, where the value is the principal). Null when the lot did
 * not exist yet or has no XP figure.
 */
export function lotValueAt(
  lot: FixedIncomeLot,
  date: string,
  cdi: readonly DailyRate[],
): number | null {
  if (lot.lastValue === undefined || !lot.lastValueDate) return null;
  if (lot.applicationDate && date < lot.applicationDate) return null;
  if (lot.pctOfCdi === 0 || date === lot.lastValueDate) return lot.lastValue;
  if (date > lot.lastValueDate) {
    const until = lot.maturity && lot.maturity < date ? lot.maturity : date;
    return accrueByCdi(lot.lastValue, lot.lastValueDate, until, lot.pctOfCdi, cdi);
  }
  const factor = accrueByCdi(1, date, lot.lastValueDate, lot.pctOfCdi, cdi);
  return lot.lastValue / factor;
}

/** Last day of the month before `date`'s month, and of the month before that. */
function lastClosedMonth(date: string): { start: string; end: string } {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const end = new Date(Date.UTC(y, m - 1, 0)); // last day of previous month
  const start = new Date(Date.UTC(y, m - 2, 0)); // last day of the month before
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** Value of each active lot at the end of `date`, with its day and last-month gains. */
export function valueFixedIncome(
  lots: readonly FixedIncomeLot[],
  date: string,
  cdi: readonly DailyRate[],
): LotValue[] {
  const out: LotValue[] = [];
  const month = lastClosedMonth(date);
  // Day gain: the latest published CDI day on or before `date` (CDI comes
  // out the next morning), against the business day before it.
  const published = cdi.filter((c) => c.date <= date).map((c) => c.date);
  const d1 = published.at(-1);
  const d0 = published.at(-2);
  for (const lot of lots) {
    if (lot.status !== "active") continue;
    const value = lotValueAt(lot, date, cdi);
    if (value === null) continue;
    const v1 = d1 ? lotValueAt(lot, d1, cdi) : null;
    const v0 = d0 ? lotValueAt(lot, d0, cdi) : null;
    const end = lotValueAt(lot, month.end, cdi);
    let start = lotValueAt(lot, month.start, cdi);
    // Applied during that month: the gain counts from the principal.
    if (start === null && end !== null && lot.applicationDate && lot.applicationDate <= month.end)
      start = lot.principal ?? null;
    out.push({
      lot,
      value,
      basis: date === lot.lastValueDate ? "xp" : "estimated",
      dayGain: lot.pctOfCdi === 0 || v1 === null || v0 === null ? 0 : v1 - v0,
      lastMonthGain: lot.pctOfCdi === 0 || end === null || start === null ? null : end - start,
      lastMonthBase: lot.pctOfCdi === 0 || end === null || start === null ? null : start,
      irRate: irRateAtMaturity(lot),
    });
  }
  return out;
}

export const lastClosedMonthLabel = (date: string) => lastClosedMonth(date).end.slice(0, 7);

export const lotLabel = (lot: FixedIncomeLot) =>
  lot.product === "Saldo" ? "Saldo em conta" : `${lot.product} ${lot.issuer}`;

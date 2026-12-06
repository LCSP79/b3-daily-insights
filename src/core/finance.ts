/**
 * Portfolio-vs-CDI math (Phase 3): the CDI "shadow" portfolio, fixed-income
 * accrual by % of CDI, and money-weighted return (XIRR).
 *
 * CDI series: BCB SGS 12, daily rate in % per business day (e.g. 0.050788).
 *
 * Convention (same as the owner's workbook, so results reproduce it): the
 * value at the end of business day d is the previous value grown by day d's
 * CDI, plus the net flow of day d. A flow therefore starts earning on the next
 * business day.
 */

export interface DailyRate {
  date: string; // YYYY-MM-DD
  /** Percent per day, as published by SGS 12. */
  value: number;
}

export interface CashFlow {
  date: string;
  /** Positive = money in (aporte), negative = money out (retirada). */
  amount: number;
}

export interface ShadowPoint {
  date: string;
  /** Net contributions to date. */
  contributed: number;
  /** Value if every flow had earned 100% of CDI. */
  value: number;
}

/** Net flow per date. */
export function netFlowsByDate(flows: readonly CashFlow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of flows) out.set(f.date, (out.get(f.date) ?? 0) + f.amount);
  return out;
}

/**
 * Daily CDI shadow portfolio over the CDI series' dates. Flows dated on a
 * non-business day are applied on the next business day in the series.
 */
export function cdiShadow(
  flows: readonly CashFlow[],
  cdi: readonly DailyRate[],
  pctOfCdi = 1,
): ShadowPoint[] {
  const series = [...cdi].sort((a, b) => a.date.localeCompare(b.date));
  const pending = [...flows].sort((a, b) => a.date.localeCompare(b.date));
  const out: ShadowPoint[] = [];
  let value = 0;
  let contributed = 0;
  let i = 0;
  for (const day of series) {
    value *= 1 + (day.value / 100) * pctOfCdi;
    while (i < pending.length && pending[i]!.date <= day.date) {
      value += pending[i]!.amount;
      contributed += pending[i]!.amount;
      i++;
    }
    out.push({ date: day.date, contributed, value });
  }
  return out;
}

/**
 * Grow `value` known at `fromDate` (end of that day) to the end of `toDate`
 * at `pctOfCdi` of the daily CDI.
 */
export function accrueByCdi(
  value: number,
  fromDate: string,
  toDate: string,
  pctOfCdi: number,
  cdi: readonly DailyRate[],
): number {
  let v = value;
  for (const d of cdi) {
    if (d.date > fromDate && d.date <= toDate) v *= 1 + (d.value / 100) * pctOfCdi;
  }
  return v;
}

/** Annual rate equivalent of a daily SGS rate over 252 business days. */
export const annualFromDaily = (dailyPct: number) => (1 + dailyPct / 100) ** 252 - 1;

/** Daily SGS-style rate (% per day) from an annual rate (fraction). */
export const dailyFromAnnual = (annual: number) => ((1 + annual) ** (1 / 252) - 1) * 100;

/**
 * XIRR: the annual rate r with Σ amount_i / (1+r)^(days_i/365) = 0.
 * Investor convention: money put in is negative, the final value positive.
 * Returns null when there is no sign change or no convergence.
 */
export function xirr(flows: readonly { date: string; amount: number }[]): number | null {
  if (flows.length < 2) return null;
  const hasPos = flows.some((f) => f.amount > 0);
  const hasNeg = flows.some((f) => f.amount < 0);
  if (!hasPos || !hasNeg) return null;
  const t0 = Date.parse(`${flows[0]!.date}T00:00:00Z`);
  const years = flows.map((f) => (Date.parse(`${f.date}T00:00:00Z`) - t0) / (365 * 86_400_000));
  const npv = (r: number) => flows.reduce((s, f, k) => s + f.amount / (1 + r) ** years[k]!, 0);

  // Bisection on a wide bracket: robust and fast enough for a few hundred flows.
  let lo = -0.99;
  let hi = 10;
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (Number.isNaN(fLo) || Number.isNaN(fHi) || fLo * fHi > 0) return null;
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-7) return mid;
    if (fLo * fMid < 0) hi = mid;
    else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

/** Investor-convention flows for XIRR: contributions negative, final value positive. */
export function xirrFlows(flows: readonly CashFlow[], endDate: string, endValue: number) {
  return [
    ...[...flows]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((f) => ({ date: f.date, amount: -f.amount })),
    { date: endDate, amount: endValue },
  ];
}

/** Last point of each calendar month (series sorted by date). */
export function monthEnds<T extends { date: string }>(series: readonly T[]): T[] {
  const out: T[] = [];
  for (let k = 0; k < series.length; k++) {
    const cur = series[k]!;
    const next = series[k + 1];
    if (!next || next.date.slice(0, 7) !== cur.date.slice(0, 7)) out.push(cur);
  }
  return out;
}

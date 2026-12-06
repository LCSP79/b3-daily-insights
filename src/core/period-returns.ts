/**
 * Result of a group of assets over a period, with money moved in or out
 * during the period not counted as gain (Modified Dietz).
 *
 *   gain = end − start − net flows + income
 *   %    = gain ÷ (start + Σ flow × share of the period it stayed invested)
 *
 * Flows: buys and new applications are positive, sales negative. Income:
 * proventos whose ex-date falls in the period (the price drop that day is
 * offset by the payment).
 */

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export interface PeriodFlow {
  date: string;
  amount: number;
}

export interface PeriodInput {
  /** Reference date (value at its close) and end date. */
  from: string;
  to: string;
  start: number;
  end: number;
  flows: readonly PeriodFlow[];
  income?: number;
}

export interface PeriodResult {
  gain: number;
  pct: number | null;
  /** Invested base used for the %. */
  base: number;
}

export function periodResult(i: PeriodInput): PeriodResult {
  const span = Math.max(daysBetween(i.from, i.to), 1);
  let net = 0;
  let weighted = 0;
  for (const f of i.flows) {
    net += f.amount;
    const left = Math.min(Math.max(daysBetween(f.date, i.to), 0), span);
    weighted += f.amount * (left / span);
  }
  const gain = i.end - i.start - net + (i.income ?? 0);
  const base = i.start + weighted;
  return { gain, pct: base > 0.01 ? gain / base : null, base };
}

/** Adds results of several groups (e.g. every class into the total). */
export function sumResults(parts: readonly PeriodResult[]): PeriodResult {
  const gain = parts.reduce((s, p) => s + p.gain, 0);
  const base = parts.reduce((s, p) => s + p.base, 0);
  return { gain, pct: base > 0.01 ? gain / base : null, base };
}

/**
 * Reference dates: previous session, last day of last month, last day of last
 * year, and the same day a year ago (last 12 months).
 */
export function periodStarts(session: string, previousSession: string) {
  const y = Number(session.slice(0, 4));
  const m = Number(session.slice(5, 7));
  const monthEnd = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  const md = session.slice(5);
  // 29/02 a year back does not exist: use 28/02.
  const l12m = `${y - 1}-${md === "02-29" ? "02-28" : md}`;
  return { day: previousSession, month: monthEnd, year: `${y - 1}-12-31`, l12m };
}

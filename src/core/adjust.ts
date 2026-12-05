/**
 * Price adjustment for corporate actions, computed from raw (unadjusted)
 * COTAHIST closes. Raw prices are never overwritten.
 *
 * Backward adjustment: the latest price stays as traded; earlier prices are
 * multiplied by the product of factors of every event whose ex-date is after
 * them.
 * - Cash distribution (dividend, JCP, FII income) with ex-date E:
 *   factor = 1 − amount / close of the last trading day before E.
 * - Split with ratio r (new units per old unit; 0.1 for a 10:1 grupamento):
 *   factor = 1 / r.
 * - Bonus shares of b new per old: same as a split with ratio 1 + b.
 */

export interface Bar {
  date: string; // YYYY-MM-DD
  close: number;
}

export type CorporateAction =
  | { exDate: string; kind: "cash"; amountPerUnit: number }
  | { exDate: string; kind: "split"; ratio: number };

export interface AdjustOptions {
  /** Adjust for cash distributions (total-return series). Default true. */
  includeCash?: boolean;
}

export interface AdjustedBar extends Bar {
  adjClose: number;
  factor: number;
}

export function eventFactor(action: CorporateAction, prevClose: number | undefined): number {
  if (action.kind === "split") {
    if (!(action.ratio > 0)) throw new Error(`invalid split ratio ${action.ratio}`);
    return 1 / action.ratio;
  }
  if (prevClose === undefined || prevClose <= 0) return 1; // no prior price to adjust
  const f = 1 - action.amountPerUnit / prevClose;
  if (!(f > 0)) throw new Error(`distribution ${action.amountPerUnit} ≥ price ${prevClose}`);
  return f;
}

export function adjustSeries(
  bars: readonly Bar[],
  actions: readonly CorporateAction[],
  options: AdjustOptions = {},
): AdjustedBar[] {
  const includeCash = options.includeCash ?? true;
  const sorted = [...bars].sort((a, b) => a.date.localeCompare(b.date));
  const events = actions
    .filter((a) => includeCash || a.kind === "split")
    .sort((a, b) => a.exDate.localeCompare(b.exDate));

  // Factor for each event, using the raw close before its ex-date.
  const factors = events.map((e) => {
    let prev: number | undefined;
    for (const b of sorted) {
      if (b.date < e.exDate) prev = b.close;
      else break;
    }
    return { exDate: e.exDate, factor: eventFactor(e, prev) };
  });

  // Walk backwards accumulating factors of events after each bar's date.
  const out: AdjustedBar[] = new Array(sorted.length);
  let cumulative = 1;
  let ei = factors.length - 1;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const bar = sorted[i]!;
    while (ei >= 0 && factors[ei]!.exDate > bar.date) {
      cumulative *= factors[ei]!.factor;
      ei--;
    }
    out[i] = { ...bar, adjClose: bar.close * cumulative, factor: cumulative };
  }
  return out;
}

/** Simple return between two dates on an adjusted series (fraction, e.g. 0.05 = 5%). */
export function periodReturn(
  series: readonly AdjustedBar[],
  from: string,
  to: string,
): number | null {
  const start = lastOnOrBefore(series, from);
  const end = lastOnOrBefore(series, to);
  if (!start || !end || start.adjClose <= 0) return null;
  return end.adjClose / start.adjClose - 1;
}

export function lastOnOrBefore<T extends { date: string }>(
  series: readonly T[],
  date: string,
): T | undefined {
  let found: T | undefined;
  for (const b of series) {
    if (b.date <= date) found = b;
    else break;
  }
  return found;
}

/** Min and max adjusted close over the window ending at `date` (inclusive). */
export function rangeOver(
  series: readonly AdjustedBar[],
  fromDate: string,
  toDate: string,
): { low: number; high: number; lowDate: string; highDate: string } | null {
  const window = series.filter((b) => b.date >= fromDate && b.date <= toDate);
  if (window.length === 0) return null;
  let low = window[0]!;
  let high = window[0]!;
  for (const b of window) {
    if (b.adjClose < low.adjClose) low = b;
    if (b.adjClose > high.adjClose) high = b;
  }
  return { low: low.adjClose, high: high.adjClose, lowDate: low.date, highDate: high.date };
}

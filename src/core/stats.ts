/*
 * Price statistics for the screen: beta against the market and Wilder's
 * relative strength index. Pure functions over date-sorted series.
 */

interface Point {
  date: string;
  adjClose: number;
}

/**
 * Beta of daily returns against a benchmark (BOVA11), over the sessions on or
 * after `from` that both series traded (a return needs the same two dates on
 * both). Null with fewer than `minReturns` common returns.
 */
export function betaOf(
  asset: readonly Point[],
  bench: readonly Point[],
  from: string,
  minReturns = 60,
): number | null {
  const b = new Map(bench.map((p) => [p.date, p.adjClose]));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 1; i < asset.length; i++) {
    const prev = asset[i - 1]!;
    const cur = asset[i]!;
    if (prev.date < from) continue;
    const b0 = b.get(prev.date);
    const b1 = b.get(cur.date);
    if (!b0 || !b1 || prev.adjClose <= 0) continue;
    ys.push(cur.adjClose / prev.adjClose - 1);
    xs.push(b1 / b0 - 1);
  }
  if (xs.length < minReturns) return null;
  const mx = xs.reduce((a, v) => a + v, 0) / xs.length;
  const my = ys.reduce((a, v) => a + v, 0) / ys.length;
  let cov = 0;
  let varX = 0;
  for (let i = 0; i < xs.length; i++) {
    cov += (xs[i]! - mx) * (ys[i]! - my);
    varX += (xs[i]! - mx) ** 2;
  }
  return varX > 0 ? cov / varX : null;
}

/**
 * Wilder's RSI of the last close: average gain ÷ average loss, smoothed over
 * `period` sessions (14). 100 when it only rose; null without enough closes.
 */
export function rsiWilder(closes: readonly number[], period = 14): number | null {
  if (closes.length <= period) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (loss === 0) return gain === 0 ? 50 : 100;
  return 100 - 100 / (1 + gain / loss);
}

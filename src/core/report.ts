/**
 * Section 1 of the daily email: "Posição do dia".
 * Pure: takes open positions and the session's prices, returns rows,
 * subtotals by class and a total.
 */
import type { Position } from "./positions";

export interface Quote {
  /** Date of the price used (normally the reported session). */
  date: string;
  close: number;
  /** Previous session's close, for the day change. */
  prevClose?: number;
}

export interface PositionRow {
  ticker: string;
  /** Broker account (XP, Binance). */
  account: string;
  assetClass: string;
  quantity: number;
  avgCost: number;
  costBasis: number;
  close: number | null;
  priceDate: string | null;
  /** True when the price is missing or older than the session. */
  stalePrice: boolean;
  dayChangePct: number | null;
  dayChangeValue: number | null;
  /** Market value; falls back to cost basis when there is no price. */
  marketValue: number;
  pnl: number | null;
  pnlPct: number | null;
  incomeReceived: number;
  /** Price P&L plus income received. */
  totalReturnPct: number | null;
  weight: number;
  weightInClass: number;
}

export interface ClassSubtotal {
  assetClass: string;
  costBasis: number;
  marketValue: number;
  pnl: number;
  pnlPct: number | null;
  dayChangeValue: number;
  weight: number;
}

export interface DailyPosition {
  sessionDate: string;
  rows: PositionRow[];
  byClass: ClassSubtotal[];
  total: {
    costBasis: number;
    marketValue: number;
    pnl: number;
    pnlPct: number | null;
    /** Null when no holding has a previous-session price to compare with. */
    dayChangeValue: number | null;
    dayChangePct: number | null;
  };
  missingPrices: string[];
}

export interface DailyPositionInput {
  sessionDate: string;
  positions: readonly Position[];
  quotes: ReadonlyMap<string, Quote>;
  /** Income received per ticker (total since first buy of current holding). */
  incomeReceived?: ReadonlyMap<string, number>;
  /** Display order of classes. */
  classOrder?: readonly string[];
}

const DEFAULT_CLASS_ORDER = [
  "stock",
  "unit",
  "fii",
  "etf",
  "crypto",
  "fixed_income",
  "tesouro",
  "cash",
];

export function buildDailyPosition(input: DailyPositionInput): DailyPosition {
  const order = input.classOrder ?? DEFAULT_CLASS_ORDER;
  const rank = (c: string) => {
    const i = order.indexOf(c);
    return i === -1 ? order.length : i;
  };

  const rows: PositionRow[] = input.positions
    .filter((p) => p.quantity > 0)
    .map((p) => {
      const q = input.quotes.get(p.ticker);
      const close = q?.close ?? null;
      const stale = !q || q.date !== input.sessionDate;
      const marketValue = close !== null ? close * p.quantity : p.costBasis;
      const pnl = close !== null ? marketValue - p.costBasis : null;
      const income = input.incomeReceived?.get(p.ticker) ?? 0;
      const dayChangePct =
        q && !stale && q.prevClose && q.prevClose > 0 ? q.close / q.prevClose - 1 : null;
      const dayChangeValue =
        dayChangePct !== null && q?.prevClose ? (q.close - q.prevClose) * p.quantity : null;

      return {
        ticker: p.ticker,
        account: p.account,
        assetClass: p.assetClass,
        quantity: p.quantity,
        avgCost: p.avgCost,
        costBasis: p.costBasis,
        close,
        priceDate: q?.date ?? null,
        stalePrice: stale,
        dayChangePct,
        dayChangeValue,
        marketValue,
        pnl,
        pnlPct: pnl !== null && p.costBasis > 0 ? pnl / p.costBasis : null,
        incomeReceived: income,
        totalReturnPct: pnl !== null && p.costBasis > 0 ? (pnl + income) / p.costBasis : null,
        weight: 0,
        weightInClass: 0,
      };
    });

  const totalValue = rows.reduce((s, r) => s + r.marketValue, 0);
  const classValue = new Map<string, number>();
  for (const r of rows)
    classValue.set(r.assetClass, (classValue.get(r.assetClass) ?? 0) + r.marketValue);
  for (const r of rows) {
    r.weight = totalValue > 0 ? r.marketValue / totalValue : 0;
    const cv = classValue.get(r.assetClass) ?? 0;
    r.weightInClass = cv > 0 ? r.marketValue / cv : 0;
  }

  rows.sort((a, b) => rank(a.assetClass) - rank(b.assetClass) || b.marketValue - a.marketValue);

  const byClass: ClassSubtotal[] = [];
  for (const r of rows) {
    let c = byClass.find((x) => x.assetClass === r.assetClass);
    if (!c) {
      c = {
        assetClass: r.assetClass,
        costBasis: 0,
        marketValue: 0,
        pnl: 0,
        pnlPct: null,
        dayChangeValue: 0,
        weight: 0,
      };
      byClass.push(c);
    }
    c.costBasis += r.costBasis;
    c.marketValue += r.marketValue;
    c.pnl += r.pnl ?? 0;
    c.dayChangeValue += r.dayChangeValue ?? 0;
  }
  for (const c of byClass) {
    c.pnlPct = c.costBasis > 0 ? c.pnl / c.costBasis : null;
    c.weight = totalValue > 0 ? c.marketValue / totalValue : 0;
  }

  const costBasis = rows.reduce((s, r) => s + r.costBasis, 0);
  const pnl = rows.reduce((s, r) => s + (r.pnl ?? 0), 0);
  const hasDayChange = rows.some((r) => r.dayChangeValue !== null);
  const dayChangeValue = hasDayChange
    ? rows.reduce((s, r) => s + (r.dayChangeValue ?? 0), 0)
    : null;
  const prevValue = dayChangeValue !== null ? totalValue - dayChangeValue : 0;

  return {
    sessionDate: input.sessionDate,
    rows,
    byClass,
    total: {
      costBasis,
      marketValue: totalValue,
      pnl,
      pnlPct: costBasis > 0 ? pnl / costBasis : null,
      dayChangeValue,
      dayChangePct: dayChangeValue !== null && prevValue > 0 ? dayChangeValue / prevValue : null,
    },
    missingPrices: rows.filter((r) => r.stalePrice).map((r) => r.ticker),
  };
}

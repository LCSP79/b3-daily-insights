import type { Db } from "mongodb";
import { addDays, previousTradingDay } from "@/core/calendar";
import { lotValueAt, type FixedIncomeLot } from "@/core/fixed-income";
import { accrueByCdi } from "@/core/finance";
import type { DailyRate } from "@/core/finance";
import { computePositions, type Transaction } from "@/core/positions";
import {
  periodResult,
  periodStarts,
  sumResults,
  type PeriodFlow,
  type PeriodResult,
} from "@/core/period-returns";
import { eventsForTickers, shareEventsAsTransactions } from "./jobs";
import { getBars, loadTransactions } from "./store";

export type ReturnClass = "stock" | "fii" | "etf" | "crypto" | "fixed_income";
export type Period = "day" | "month" | "year" | "l12m";

export const RETURN_CLASS_LABELS: Record<ReturnClass, string> = {
  stock: "Ações",
  fii: "FIIs",
  etf: "ETFs",
  crypto: "Cripto",
  fixed_income: "Renda fixa",
};

export interface ClassReturns {
  key: ReturnClass;
  label: string;
  value: number;
  day: PeriodResult;
  month: PeriodResult;
  year: PeriodResult;
  /** Last twelve months: since the same day a year ago. */
  l12m: PeriodResult;
  /** Today's value plus proventos since the first buy, against what the position cost (average price × units; applied amount for renda fixa). */
  vsCost: PeriodResult;
}

export interface PeriodTable {
  /** Reference closes the % are measured from. */
  from: Record<Period, string>;
  classes: ClassReturns[];
  total: Omit<ClassReturns, "key" | "label">;
  /** Saldo em conta and proventos a receber: value only (see withCashAndReceivables). */
  extras: { key: "cash" | "receivable"; label: string; value: number }[];
  /** CDI accumulated over each period (fraction), for comparison; null without data. */
  cdi: Record<Period, number | null>;
  /** Since the first trade, for the Painel's reconciliation of the result. */
  ledger: Ledger;
  /** The CDI day used for "today" (the latest published). */
  cdiDay: string | null;
}

export interface Ledger {
  /** Profit or loss of everything sold (average-price method, before fees). */
  realized: number;
  /** Brokerage and exchange fees paid on every trade. */
  fees: number;
  /** Gross proventos of every holding, ever (data-com while held), paid or receivable. */
  income: number;
}

export const classOf = (assetClass: string): ReturnClass =>
  assetClass === "fii"
    ? "fii"
    : assetClass === "etf"
      ? "etf"
      : assetClass === "crypto"
        ? "crypto"
        : assetClass === "fixed_income" || assetClass === "tesouro"
          ? "fixed_income"
          : "stock";

/**
 * Day, month-to-date and year-to-date result of each asset class, without
 * counting purchases, sales or new applications as gain. Ações, FIIs, ETFs and
 * cripto by closes and trades, with proventos whose ex-date fell in the period;
 * renda fixa by each lot's value (CDI-accrued from XP's figure). Cash and
 * proventos receivable earn nothing here.
 */
export async function buildClassReturns(
  db: Db,
  session: string,
  opts: { account?: string; lots: readonly FixedIncomeLot[]; cdi: readonly DailyRate[] },
): Promise<PeriodTable> {
  const from = periodStarts(session, previousTradingDay(session));
  const inAccount = (a: string) => !opts.account || a === opts.account;

  const stored = await loadTransactions(db);
  const tickers = [...new Set(stored.map((t) => t.ticker))];
  const events = await eventsForTickers(db, tickers);
  const all = [...stored, ...shareEventsAsTransactions(events, stored, session)];
  const txs = all.filter((t) => inAccount(t.account));

  const earliest = from.l12m < from.year ? from.l12m : from.year;
  const positionsAt = (date: string) =>
    computePositions(txs, { asOf: date }).filter((p) => p.quantity > 0);
  const atEnd = positionsAt(session);
  const atStart = {
    day: positionsAt(from.day),
    month: positionsAt(from.month),
    year: positionsAt(from.year),
    l12m: positionsAt(from.l12m),
  };

  const involved = [
    ...new Set([
      ...atEnd.map((p) => p.ticker),
      ...Object.values(atStart).flatMap((ps) => ps.map((p) => p.ticker)),
      ...txs.filter((t) => t.tradeDate > earliest && t.tradeDate <= session).map((t) => t.ticker),
    ]),
  ];
  const bars = await getBars(db, addDays(earliest, -15), session, involved);
  const series = new Map<string, { date: string; close: number }[]>();
  for (const b of bars) {
    const s = series.get(b.ticker) ?? [];
    s.push({ date: b.date, close: b.close });
    series.set(b.ticker, s);
  }
  // Last close on or before the date (holidays, crypto weekends). With no
  // close that early, the first one after it: the change then counts from the
  // first price on record, never from the purchase cost.
  const closeAt = (ticker: string, date: string) => {
    const s = series.get(ticker);
    if (!s?.length) return null;
    let found: number | null = null;
    for (const b of s) {
      if (b.date > date) break;
      found = b.close;
    }
    return found ?? s[0]!.close;
  };
  const classByTicker = new Map(all.map((t) => [t.ticker, classOf(t.assetClass)]));
  const value = (ps: ReturnType<typeof positionsAt>, date: string, k: ReturnClass) =>
    ps
      .filter((p) => classByTicker.get(p.ticker) === k)
      .reduce((s, p) => s + p.quantity * (closeAt(p.ticker, date) ?? p.avgCost), 0);

  const flowOf = (t: Transaction): number | null => {
    const gross = t.quantity * t.unitPrice;
    if (t.type === "buy") return gross + t.fees;
    // An opening balance is something already owned, typed at its old cost:
    // it enters at that day's price, so the result counts from then on.
    if (t.type === "opening_balance")
      return t.quantity * (closeAt(t.ticker, t.tradeDate) ?? t.unitPrice);
    if (t.type === "sell") return -(gross - t.fees);
    return null;
  };

  // Units held at the close of a date, per ticker (summed over accounts).
  const unitsCache = new Map<string, Map<string, number>>();
  const unitsAt = (ticker: string, date: string) => {
    let m = unitsCache.get(date);
    if (!m) {
      m = new Map();
      for (const p of positionsAt(date)) m.set(p.ticker, (m.get(p.ticker) ?? 0) + p.quantity);
      unitsCache.set(date, m);
    }
    return m.get(ticker) ?? 0;
  };

  const marketResult = (k: ReturnClass, period: Period): PeriodResult => {
    const start = from[period];
    const flows: PeriodFlow[] = [];
    for (const t of txs) {
      if (classByTicker.get(t.ticker) !== k || t.tradeDate <= start || t.tradeDate > session)
        continue;
      const amount = flowOf(t);
      if (amount !== null) flows.push({ date: t.tradeDate, amount });
    }
    // The price drops on the ex-date (day after the data-com) and the provento
    // makes up for it: count those with data-com in [start, session).
    let income = 0;
    for (const t of involved) {
      if (classByTicker.get(t) !== k) continue;
      for (const e of events.get(t) ?? []) {
        if (e.kind !== "cash" || e.dataCom < start || e.dataCom >= session) continue;
        income += unitsAt(t, e.dataCom) * e.amount;
      }
    }
    return periodResult({
      from: start,
      to: session,
      start: value(atStart[period], start, k),
      end: value(atEnd, session, k),
      flows,
      income,
    });
  };

  const lots = opts.lots.filter(
    (l) => inAccount(l.account) && l.product !== "Saldo" && l.status === "active",
  );
  // CDI comes out the next morning: "today" for renda fixa is the latest
  // published CDI day against the one before it, as in the Renda fixa table.
  const published = opts.cdi.filter((c) => c.date <= session).map((c) => c.date);
  const fixedResult = (period: Period): PeriodResult => {
    const dayPair = period === "day" && published.length >= 2;
    const start = dayPair ? published.at(-2)! : from[period];
    const to = dayPair ? published.at(-1)! : session;
    let v0 = 0;
    let v1 = 0;
    const flows: PeriodFlow[] = [];
    for (const l of lots) {
      const end = lotValueAt(l, to, opts.cdi);
      if (end === null) continue;
      v1 += end;
      if (l.applicationDate && l.applicationDate > start) {
        const applied = l.principal ?? lotValueAt(l, l.applicationDate, opts.cdi) ?? end;
        flows.push({ date: l.applicationDate, amount: applied });
      } else v0 += lotValueAt(l, start, opts.cdi) ?? end;
    }
    return periodResult({ from: start, to, start: v0, end: v1, flows });
  };

  // Proventos since the first buy of each open position, paid or receivable
  // (gross), as the positions table's "C/ proventos" column counts them.
  const positionsCache = new Map<string, ReturnType<typeof positionsAt>>();
  const unitsOn = (ticker: string, account: string, date: string) => {
    let ps = positionsCache.get(date);
    if (!ps) {
      ps = positionsAt(date);
      positionsCache.set(date, ps);
    }
    return ps.find((p) => p.ticker === ticker && p.account === account)?.quantity ?? 0;
  };
  const incomeSinceBuy = (k: ReturnClass) => {
    let sum = 0;
    for (const p of atEnd) {
      if (classByTicker.get(p.ticker) !== k || !p.firstBuyDate) continue;
      for (const e of events.get(p.ticker) ?? []) {
        if (e.kind !== "cash" || e.dataCom < p.firstBuyDate || e.dataCom > session) continue;
        sum += unitsOn(p.ticker, p.account, e.dataCom) * e.amount;
      }
    }
    return sum;
  };

  const keys: ReturnClass[] = ["stock", "fii", "etf", "crypto", "fixed_income"];
  const classes = keys
    .map((k): ClassReturns => {
      const r = (p: Period) => (k === "fixed_income" ? fixedResult(p) : marketResult(k, p));
      const endValue =
        k === "fixed_income"
          ? lots.reduce((s, l) => s + (lotValueAt(l, session, opts.cdi) ?? 0), 0)
          : value(atEnd, session, k);
      const cost =
        k === "fixed_income"
          ? lots.reduce(
              (s, l) =>
                s + (l.principal ?? lotValueAt(l, l.applicationDate ?? session, opts.cdi) ?? 0),
              0,
            )
          : atEnd
              .filter((p) => classByTicker.get(p.ticker) === k)
              .reduce((s, p) => s + p.costBasis, 0);
      const income = k === "fixed_income" ? 0 : incomeSinceBuy(k);
      const vsCost: PeriodResult = {
        gain: endValue - cost + income,
        pct: cost > 0.01 ? (endValue - cost + income) / cost : null,
        base: cost,
      };
      return {
        key: k,
        label: RETURN_CLASS_LABELS[k],
        value: endValue,
        vsCost,
        day: r("day"),
        month: r("month"),
        year: r("year"),
        l12m: r("l12m"),
      };
    })
    .filter((c) => c.value > 0.005 || Math.abs(c.year.gain) > 0.005);

  // CDI over the same periods; "today" is the latest published CDI day.
  const cdiOver = (start: string, end: string) =>
    opts.cdi.some((c) => c.date > start && c.date <= end)
      ? accrueByCdi(1, start, end, 1, opts.cdi) - 1
      : null;
  const cdi: Record<Period, number | null> = {
    day: published.length >= 2 ? cdiOver(published.at(-2)!, published.at(-1)!) : null,
    month: cdiOver(from.month, session),
    year: cdiOver(from.year, session),
    l12m: cdiOver(from.l12m, session),
  };

  // Since the first trade: sales, fees and every provento while held (also of
  // positions since sold), for the reconciliation of "resultado sobre aportes".
  const ever = computePositions(txs, { asOf: session });
  const held = new Map<string, Set<string>>();
  for (const t of txs) {
    const accs = held.get(t.ticker) ?? new Set<string>();
    accs.add(t.account);
    held.set(t.ticker, accs);
  }
  let incomeEver = 0;
  for (const [ticker, accs] of held)
    for (const e of events.get(ticker) ?? []) {
      if (e.kind !== "cash" || e.dataCom > session) continue;
      for (const a of accs) incomeEver += unitsOn(ticker, a, e.dataCom) * e.amount;
    }
  const ledger: Ledger = {
    realized: ever.reduce((s, p) => s + p.realizedPnl, 0),
    fees: ever.reduce((s, p) => s + p.feesPaid, 0),
    income: incomeEver,
  };

  return {
    from,
    cdi,
    ledger,
    cdiDay: published.at(-1) ?? null,
    extras: [],
    classes,
    total: {
      value: classes.reduce((s, c) => s + c.value, 0),
      day: sumResults(classes.map((c) => c.day)),
      month: sumResults(classes.map((c) => c.month)),
      year: sumResults(classes.map((c) => c.year)),
      l12m: sumResults(classes.map((c) => c.l12m)),
      vsCost: sumResults(classes.map((c) => c.vsCost)),
    },
  };
}

/**
 * Adds account cash and proventos receivable so the total matches the
 * patrimônio. Cash earns nothing here but is money held, so it joins every
 * period's base (it dilutes the %). Proventos receivable already count as
 * income in their class on the ex-date: they add to the value only.
 */
export function withCashAndReceivables(
  t: PeriodTable,
  cash: number,
  receivable: number,
): PeriodTable {
  const extras: PeriodTable["extras"] = [];
  if (cash > 0.005) extras.push({ key: "cash", label: "Saldo em conta", value: cash });
  if (receivable > 0.005)
    extras.push({ key: "receivable", label: "Proventos a receber", value: receivable });
  const widen = (r: PeriodResult): PeriodResult => {
    const base = r.base + cash;
    return { gain: r.gain, base, pct: base > 0.01 ? r.gain / base : null };
  };
  return {
    ...t,
    extras,
    total: {
      value: t.total.value + cash + receivable,
      day: widen(t.total.day),
      month: widen(t.total.month),
      year: widen(t.total.year),
      l12m: widen(t.total.l12m),
      vsCost: widen(t.total.vsCost),
    },
  };
}

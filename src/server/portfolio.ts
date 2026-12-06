import type { PositionView } from "@/components/AssetCard";
import type { Db } from "mongodb";
import { addDays } from "@/core/calendar";
import { parseCsv } from "@/core/csv";
import { cdiShadow, monthEnds, xirr, xirrFlows, type CashFlow } from "@/core/finance";
import {
  lotLabel,
  parseFixedIncomeCsv,
  valueFixedIncome,
  type LotValue,
} from "@/core/fixed-income";
import { audPerBrl, focusRatePath, OWNER_PLAN, project, reserveMonths } from "@/core/projection";
import type { DailyPosition, PositionRow } from "@/core/report";
import type { Insight } from "@/core/insights";
import { fetchCdi, fetchFocusSelic, fetchPtaxAud, type FetchOptions, type FocusSelic } from "./bcb";
import { stockValuations } from "./opportunities";
import { targetsFor } from "./targets";
import type { TargetSummary } from "@/core/targets";
import type { ReturnsView } from "@/components/AssetCard";
import { buildClassReturns, withCashAndReceivables, type PeriodTable } from "./class-returns";
import { buildHoldings, performanceFor, type Receivable, type UpcomingDistribution } from "./jobs";
import {
  ensureSchema,
  getCdi,
  getSetting,
  lastRateDate,
  latestAud,
  latestQuoteDate,
  loadCashFlows,
  loadFixedIncome,
  loadManualReceivables,
  loadValuations,
  replaceManualReceivables,
  type ManualReceivableDoc,
  replaceFixedIncome,
  saveRates,
  saveValuations,
  setSetting,
  upsertCashFlows,
  type CashFlowDoc,
  type ValuationDoc,
} from "./store";

/** Phase 3 history starts with the first aporte (May 2025). */
export const HISTORY_START = "2025-05-01";
export const MONTHLY_COST_AUD = 6000;
export const RESERVE_ALERT_MONTHS = 6;
export const FIXED_SCENARIO_RATE = 0.1365;

/* ------------------------------------------------------------------ */
/* BCB refresh                                                         */
/* ------------------------------------------------------------------ */

export interface BcbRefresh {
  cdi: number;
  aud: number;
  focus: FocusSelic | null;
  errors: string[];
}

export async function refreshBcb(
  db: Db,
  today: string,
  opts: FetchOptions = {},
): Promise<BcbRefresh> {
  await ensureSchema(db);
  const errors: string[] = [];
  const since = async (series: "cdi" | "aud") => {
    const last = await lastRateDate(db, series);
    // Re-read the last week: BCB occasionally revises the latest figures.
    return last ? addDays(last, -7) : HISTORY_START;
  };

  let cdi = 0;
  try {
    const rows = await fetchCdi(await since("cdi"), today, opts);
    cdi = await saveRates(
      db,
      rows.map((r) => ({ _id: `cdi:${r.date}`, series: "cdi", date: r.date, value: r.value })),
    );
  } catch (err) {
    errors.push(`CDI: ${err instanceof Error ? err.message : err}`);
  }

  let aud = 0;
  try {
    const rows = await fetchPtaxAud(await since("aud"), today, opts);
    aud = await saveRates(
      db,
      rows.map((r) => ({
        _id: `aud:${r.date}`,
        series: "aud",
        date: r.date,
        buy: r.buy,
        sell: r.sell,
      })),
    );
  } catch (err) {
    errors.push(`AUD: ${err instanceof Error ? err.message : err}`);
  }

  let focus: FocusSelic | null = null;
  try {
    focus = await fetchFocusSelic(opts);
    if (focus) await setSetting(db, "focus_selic", focus);
  } catch (err) {
    errors.push(`Focus: ${err instanceof Error ? err.message : err}`);
  }
  return { cdi, aud, focus, errors };
}

/* ------------------------------------------------------------------ */
/* Seeds                                                               */
/* ------------------------------------------------------------------ */

export function parseCashFlowsCsv(text: string, source: string): CashFlowDoc[] {
  const seen = new Map<string, number>();
  return parseCsv(text).map((r) => {
    const type = r.type === "retirada" ? "retirada" : "aporte";
    const amount = Number(r.amount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date ?? "") || !Number.isFinite(amount) || amount <= 0) {
      throw new Error(`invalid cash flow row: ${JSON.stringify(r)}`);
    }
    const base = `${r.date}|${r.account}|${type}|${amount.toFixed(2)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { _id: `${base}|${n}`, date: r.date!, account: r.account!, type, amount, source };
  });
}

export function parseValuationsCsv(text: string): ValuationDoc[] {
  return parseCsv(text).map((r) => ({
    _id: r.date!,
    date: r.date!,
    total: Number(r.total),
    byClass: {
      fixed_income_and_cash: Number(r.fixed_income_and_cash),
      crypto: Number(r.crypto),
      equities: Number(r.equities),
      fii: Number(r.fiis),
    },
    source: "manual" as const,
    savedAt: new Date(),
  }));
}

/**
 * Proventos receivable that the app cannot compute: shares sold before its
 * trade history (copied from XP's screen). Each lasts until its payment
 * date passes the account cash figure's date.
 */
export function parseReceivablesCsv(text: string): ManualReceivableDoc[] {
  const seen = new Map<string, number>();
  return parseCsv(text).map((r) => {
    const base = `${r.account}|${r.ticker}|${r.kind}|${r.payment_date}|${r.gross}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return {
      _id: `${base}|${n}`,
      account: r.account!,
      ticker: r.ticker!,
      cashKind: r.kind!,
      paymentDate: r.payment_date!,
      units: Number(r.units),
      gross: Number(r.gross),
      net: Number(r.net),
      note: r.note || undefined,
    };
  });
}

export async function importPhase3Seeds(
  db: Db,
  files: { cashFlows: string; fixedIncome: string; valuations: string; receivables?: string },
) {
  await ensureSchema(db);
  const flows = await upsertCashFlows(
    db,
    parseCashFlowsCsv(files.cashFlows, "seed:cash_flows_seed.csv"),
  );
  const lots = await replaceFixedIncome(db, parseFixedIncomeCsv(files.fixedIncome));
  const valuations = await saveValuations(db, parseValuationsCsv(files.valuations), false);
  const receivables = files.receivables
    ? await replaceManualReceivables(db, parseReceivablesCsv(files.receivables))
    : 0;
  return { flows, lots, valuations, receivables };
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export type AllocationKey =
  "stock" | "fii" | "etf" | "crypto" | "fixed_income" | "cash" | "receivable";

export const ALLOCATION_LABELS: Record<AllocationKey, string> = {
  stock: "Ações",
  fii: "FIIs",
  etf: "ETFs",
  crypto: "Cripto",
  fixed_income: "Renda fixa",
  cash: "Saldo em conta",
  receivable: "Proventos a receber",
};

export interface MonthPoint {
  month: string; // YYYY-MM
  date: string; // last day with data in the month
  contributed: number;
  shadow: number;
  real: number | null;
}

export interface AccountSummary {
  account: string;
  value: number;
  /** Variable income (B3 + crypto) at market. */
  marketValue: number;
  fixedIncome: number;
  cash: number;
  receivable: number;
  contributed: number;
  gain: number;
  weight: number;
}

/** Totals per broker account. Accounts with neither value nor flows are left out. */
export function summarizeAccounts(
  rows: readonly { account: string; marketValue: number }[],
  fixedIncome: readonly { lot: { account: string; product: string }; value: number }[],
  flows: readonly { account: string; amount: number }[],
  receivables: readonly { account: string; gross: number }[] = [],
): AccountSummary[] {
  const map = new Map<string, AccountSummary>();
  const get = (account: string) => {
    let a = map.get(account);
    if (!a) {
      a = {
        account,
        value: 0,
        marketValue: 0,
        fixedIncome: 0,
        cash: 0,
        receivable: 0,
        contributed: 0,
        gain: 0,
        weight: 0,
      };
      map.set(account, a);
    }
    return a;
  };
  for (const r of rows) get(r.account).marketValue += r.marketValue;
  for (const f of fixedIncome) {
    if (f.lot.product === "Saldo") get(f.lot.account).cash += f.value;
    else get(f.lot.account).fixedIncome += f.value;
  }
  for (const f of flows) get(f.account).contributed += f.amount;
  for (const r of receivables) get(r.account).receivable += r.gross;
  const list = [...map.values()];
  const total = list.reduce((s, a) => s + a.marketValue + a.fixedIncome + a.cash + a.receivable, 0);
  for (const a of list) {
    a.value = a.marketValue + a.fixedIncome + a.cash + a.receivable;
    a.gain = a.value - a.contributed;
    a.weight = total > 0 ? a.value / total : 0;
  }
  return list.filter((a) => a.value !== 0 || a.contributed !== 0).sort((x, y) => y.value - x.value);
}

export interface PositionExtra {
  /** Asset's total return (adjusted for proventos), the same six as the cards. */
  returns: ReturnsView;
  /** Stocks: Bazin ceiling and Graham fair price. */
  bazin: number | null;
  graham: number | null;
  /** Proventos of the last 12 months ÷ the position's cost (FIIs mostly). */
  yieldOnCost: number | null;
  /** Stocks: analysts' target prices found in the news. */
  targets: TargetSummary | null;
}

export interface ReconciliationLine {
  key: "positions" | "fixedIncome" | "income" | "realized" | "fees" | "other";
  label: string;
  value: number;
  hint: string;
}

/**
 * Splits patrimônio − aportes into what explains it. The last line is what
 * the records cannot explain (taxes, the net-of-IR difference on JCP, money
 * that reached an asset without passing through the imported aportes...).
 */
export function reconcile(gain: number, t: PeriodTable): ReconciliationLine[] {
  const rv = t.classes.filter((c) => c.key !== "fixed_income");
  const rf = t.classes.find((c) => c.key === "fixed_income");
  const parts: ReconciliationLine[] = [
    {
      key: "positions",
      label: "Posições atuais: valor de hoje − preço médio",
      value: rv.reduce((s, c) => s + c.value - c.vsCost.base, 0),
      hint: "Ações, FIIs, ETFs e cripto que você tem hoje, sem proventos.",
    },
    {
      key: "fixedIncome",
      label: "Renda fixa: valor de hoje − valor aplicado",
      value: rf ? rf.value - rf.vsCost.base : 0,
      hint: "Rendimento bruto dos títulos ativos.",
    },
    {
      key: "income",
      label: "Proventos de tudo que você já teve",
      value: t.ledger.income,
      hint: "Brutos, pagos ou a receber, inclusive de ativos já vendidos.",
    },
    {
      key: "realized",
      label: "Vendas já feitas: lucro ou prejuízo",
      value: t.ledger.realized,
      hint: "Preço de venda − preço médio, antes das taxas.",
    },
    {
      key: "fees",
      label: "Corretagem e taxas",
      value: -t.ledger.fees,
      hint: "Das notas de negociação importadas.",
    },
  ];
  const explained = parts.reduce((s, p) => s + p.value, 0);
  parts.push({
    key: "other",
    label: "Outros (não explicado pelos registros)",
    value: gain - explained,
    hint: "IR retido sobre JCP, impostos, rendimento de títulos já resgatados, dinheiro que entrou em um ativo sem passar pelos aportes importados (ex.: cripto comprada fora da XP) ou lançamentos que faltam.",
  });
  return parts;
}

export interface Dashboard {
  sessionDate: string;
  holdings: DailyPosition;
  insights: Insight[];
  upcoming: UpcomingDistribution[];
  fixedIncome: (LotValue & { label: string })[];
  fixedIncomeTotal: number;
  cash: number;
  /** Proventos with data-com passed and not yet in the cash figure (gross, like XP). */
  receivables: Receivable[];
  receivablesTotal: number;
  total: number;
  contributed: number;
  gain: number;
  shadow: { date: string; value: number; gain: number } | null;
  /** Gain as a fraction of the CDI shadow's gain (the workbook's "% CDI"). */
  pctOfCdi: number | null;
  xirr: { portfolio: number | null; cdi: number | null };
  reserve: { months: number; totalAud: number; audPerBrl: number; date: string } | null;
  allocation: { key: AllocationKey; label: string; value: number; weight: number }[];
  /** Value, net contributions and result per broker account. */
  byAccount: AccountSummary[];
  /** Every account known, whatever the filter; and the filter applied. */
  accounts: string[];
  account: string | null;
  monthly: MonthPoint[];
  /** Per position (key account|ticker): returns, valuations and yield on cost. */
  positionExtras: Record<string, PositionExtra>;
  /** Day, month and year result per asset class. */
  periods: PeriodTable;
  /** Where "resultado sobre o que você aportou" comes from; parts sum to `gain`. */
  reconciliation: ReconciliationLine[];
  notes: string[];
}

/**
 * Real value of one account from a stored snapshot. Computed snapshots carry
 * `byAccount`; the workbook's typed totals only split crypto out, and all
 * crypto sits at Binance while everything else sits at XP.
 */
export function snapshotValueFor(
  v: Pick<ValuationDoc, "total" | "byClass" | "byAccount">,
  account?: string,
) {
  if (!account) return v.total;
  if (v.byAccount) return v.byAccount[account] ?? 0;
  const crypto = v.byClass.crypto ?? 0;
  if (account === "Binance") return crypto;
  if (account === "XP") return v.total - crypto;
  return null;
}

export async function buildDashboard(
  db: Db,
  sessionDate?: string,
  opts: { account?: string } = {},
): Promise<Dashboard | null> {
  const session = sessionDate ?? (await latestQuoteDate(db));
  if (!session) return null;
  const account = opts.account;
  const inAccount = (a: string) => !account || a === account;

  const allLots = await loadFixedIncome(db);
  // Proventos paid after XP's cash figure are not in it yet: count them as receivable.
  const cashDates = allLots
    .filter((l) => l.product === "Saldo" && l.lastValueDate)
    .map((l) => l.lastValueDate!);
  const cashAsOf = cashDates.length ? cashDates.sort()[0]! : session;
  const cdi = await getCdi(db, HISTORY_START);
  const otherAssetsValue = valueFixedIncome(
    allLots.filter((l) => inAccount(l.account)),
    session,
    cdi,
  ).reduce((sum, v) => sum + v.value, 0);
  const [holdingsView, allFlows, valuations, audDoc, periods] = await Promise.all([
    buildHoldings(db, session, { account, cashAsOf, otherAssetsValue }),
    loadCashFlows(db),
    loadValuations(db),
    latestAud(db, session),
    buildClassReturns(db, session, { account, lots: allLots, cdi }),
  ]);
  const notes: string[] = [];
  const accounts = [
    ...new Set([...allFlows.map((f) => f.account), ...allLots.map((l) => l.account)]),
  ].sort();
  const lots = allLots.filter((l) => inAccount(l.account));
  const flowDocs = allFlows.filter((f) => inAccount(f.account));

  const fi = valueFixedIncome(lots, session, cdi).map((v) => ({ ...v, label: lotLabel(v.lot) }));
  const cash = fi.filter((v) => v.lot.product === "Saldo").reduce((s, v) => s + v.value, 0);
  const fixedIncome = fi.filter((v) => v.lot.product !== "Saldo");
  const fixedIncomeTotal = fixedIncome.reduce((s, v) => s + v.value, 0);
  if (fi.some((v) => v.basis === "estimated"))
    notes.push("Renda fixa: último valor informado pela XP, corrigido pelo CDI desde então.");
  if (allLots.length === 0)
    notes.push("Renda fixa ainda não importada (Administração → Carteira).");

  const holdings = holdingsView.position;
  const heldTickers = [...new Set(holdings.rows.map((r) => r.ticker))];
  const stockTickers = [
    ...new Set(
      holdings.rows
        .filter((r) => r.assetClass === "stock" || r.assetClass === "unit")
        .map((r) => r.ticker),
    ),
  ];
  const [perf, vals, targets] = await Promise.all([
    performanceFor(db, heldTickers, session),
    stockValuations(
      db,
      session,
      holdings.rows
        .filter((r) => r.assetClass === "stock" || r.assetClass === "unit")
        .filter((r, i, all) => all.findIndex((x) => x.ticker === r.ticker) === i)
        .map((r) => ({ ticker: r.ticker, close: r.close ?? 0 })),
    ),
    targetsFor(db, session, stockTickers),
  ]);
  const positionExtras: Record<string, PositionExtra> = {};
  for (const r of holdings.rows) {
    const k = `${r.account}|${r.ticker}`;
    const pf = perf.get(r.ticker);
    const v = vals.get(r.ticker);
    const inc = holdingsView.income12m.get(k) ?? 0;
    positionExtras[k] = {
      returns: {
        d1: pf?.return1d ?? null,
        w1: pf?.return1w ?? null,
        m1: pf?.return1m ?? null,
        m3: pf?.return3m ?? null,
        ytd: pf?.returnYtd ?? null,
        m12: pf?.return12m ?? null,
      },
      bazin: v?.bazin ?? null,
      graham: v?.graham ?? null,
      yieldOnCost: inc > 0 && r.costBasis > 0 ? inc / r.costBasis : null,
      targets: targets.get(r.ticker) ?? null,
    };
  }
  const computed = holdingsView.receivables.map((r) => ({ ...r, source: "b3" as const }));
  const manual = (await loadManualReceivables(db))
    .filter((m) => inAccount(m.account) && m.paymentDate > cashAsOf)
    // Skip one the app already computes (same asset, payment day and amount).
    .filter(
      (m) =>
        !computed.some(
          (c) =>
            c.ticker === m.ticker &&
            c.paymentDate === m.paymentDate &&
            Math.abs(c.gross - m.gross) < 0.01,
        ),
    )
    .map((m): Receivable => ({
      ticker: m.ticker,
      account: m.account,
      cashKind: m.cashKind,
      dataCom: "",
      paymentDate: m.paymentDate,
      units: m.units,
      gross: m.gross,
      net: m.net,
      source: "manual",
    }));
  const receivables = [...computed, ...manual].sort((a, b) =>
    (a.paymentDate ?? "9").localeCompare(b.paymentDate ?? "9"),
  );
  // Gross, as XP counts them in its total (checked on XP's screen, 06/12/2026).
  const receivablesTotal = receivables.reduce((s, r) => s + r.gross, 0);
  const total = holdings.total.marketValue + fixedIncomeTotal + cash + receivablesTotal;

  const flows: CashFlow[] = flowDocs
    .filter((f) => f.date <= session)
    .map((f) => ({ date: f.date, amount: f.type === "retirada" ? -f.amount : f.amount }));
  const contributed = flows.reduce((s, f) => s + f.amount, 0);
  if (flows.length === 0) notes.push("Aportes ainda não importados (Administração → Carteira).");

  const shadowSeries = cdiShadow(
    flows,
    cdi.filter((c) => c.date <= session),
  );
  const lastShadow = shadowSeries.at(-1);
  const shadow = lastShadow
    ? {
        date: lastShadow.date,
        value: lastShadow.value,
        gain: lastShadow.value - lastShadow.contributed,
      }
    : null;
  if (cdi.length === 0)
    notes.push("CDI ainda não carregado (Administração → Atualizar dados do Banco Central).");
  else if (shadow && shadow.date < session)
    notes.push(`CDI publicado até ${shadow.date.split("-").reverse().join("/")}.`);

  const gain = total - contributed;
  const pctOfCdi = shadow && shadow.gain > 0 ? gain / shadow.gain : null;

  const xirrPortfolio = flows.length ? xirr(xirrFlows(flows, session, total)) : null;
  const xirrCdi = shadow ? xirr(xirrFlows(flows, shadow.date, shadow.value)) : null;

  let reserve: Dashboard["reserve"] = null;
  if (audDoc?.buy && audDoc.sell) {
    const rate = audPerBrl(audDoc.buy, audDoc.sell);
    reserve = {
      months: reserveMonths(total, rate, MONTHLY_COST_AUD),
      totalAud: total * rate,
      audPerBrl: rate,
      date: audDoc.date,
    };
  }

  // Allocation by broad class.
  const byKey = new Map<AllocationKey, number>();
  const add = (k: AllocationKey, v: number) => byKey.set(k, (byKey.get(k) ?? 0) + v);
  for (const c of holdings.byClass) {
    const k: AllocationKey =
      c.assetClass === "fii"
        ? "fii"
        : c.assetClass === "etf"
          ? "etf"
          : c.assetClass === "crypto"
            ? "crypto"
            : "stock";
    add(k, c.marketValue);
  }
  add("fixed_income", fixedIncomeTotal);
  add("cash", cash);
  add("receivable", receivablesTotal);
  const order: AllocationKey[] = [
    "fixed_income",
    "stock",
    "fii",
    "etf",
    "crypto",
    "cash",
    "receivable",
  ];
  // Largest first; each class keeps its own color whatever its place.
  const allocation = order
    .filter((k) => (byKey.get(k) ?? 0) > 0)
    .sort((a, b) => byKey.get(b)! - byKey.get(a)!)
    .map((k) => ({
      key: k,
      label: ALLOCATION_LABELS[k],
      value: byKey.get(k)!,
      weight: byKey.get(k)! / total,
    }));

  // Month by month: contributions, CDI shadow and the real value where known.
  const realByDate = new Map<string, number>();
  for (const v of valuations) {
    const x = snapshotValueFor(v, account);
    if (x !== null) realByDate.set(v.date, x);
  }
  realByDate.set(session, total);
  const realDates = [...realByDate.keys()].sort();
  const monthly: MonthPoint[] = monthEnds(shadowSeries).map((p) => {
    const month = p.date.slice(0, 7);
    const inMonth = realDates.filter((d) => d.slice(0, 7) === month);
    const last = inMonth.at(-1);
    return {
      month,
      date: p.date,
      contributed: p.contributed,
      shadow: p.value,
      real: last ? realByDate.get(last)! : null,
    };
  });

  const byAccount = summarizeAccounts(
    holdings.rows,
    fi,
    flowDocs
      .filter((f) => f.date <= session)
      .map((f) => ({ account: f.account, amount: f.type === "retirada" ? -f.amount : f.amount })),
    receivables,
  );

  const upcoming = holdingsView.upcomingDistributions
    .filter((u) => u.exDate <= addDays(session, 45))
    .sort((a, b) => a.exDate.localeCompare(b.exDate));

  return {
    sessionDate: session,
    holdings,
    insights: holdingsView.insights,
    upcoming,
    fixedIncome,
    fixedIncomeTotal,
    cash,
    receivables,
    receivablesTotal,
    total,
    contributed,
    gain,
    shadow,
    pctOfCdi,
    xirr: { portfolio: xirrPortfolio, cdi: xirrCdi },
    reserve,
    allocation,
    byAccount,
    accounts,
    account: account ?? null,
    monthly,
    positionExtras,
    periods: withCashAndReceivables(periods, cash, receivablesTotal),
    reconciliation: reconcile(gain, periods),
    notes,
  };
}

/** Store the computed total for the session, so the real line grows by itself. */
export async function snapshotValuation(db: Db, d: Dashboard) {
  const byClass: Record<string, number> = {};
  for (const a of d.allocation) byClass[a.key] = a.value;
  return saveValuations(db, [
    {
      _id: d.sessionDate,
      date: d.sessionDate,
      total: d.total,
      byClass,
      source: "computed",
      savedAt: new Date(),
    },
  ]);
}

/* ------------------------------------------------------------------ */
/* Projection                                                          */
/* ------------------------------------------------------------------ */

/** Year ends shown as boxes: every year up to 2030, then 2035 and 2040. */
export const PROJECTION_YEARS = [2026, 2027, 2028, 2029, 2030, 2035, 2040] as const;
/** Year ends labelled on the chart (every one would crowd it). */
export const PROJECTION_CHART_LABELS = [2030, 2035, 2040] as const;

export async function buildProjection(
  db: Db,
  base: Pick<Dashboard, "sessionDate" | "total" | "contributed">,
) {
  const focus = await getSetting<FocusSelic>(db, "focus_selic");
  const start = {
    startDate: base.sessionDate,
    startValue: base.total,
    startContributed: base.contributed,
    until: "2040-12",
    plan: OWNER_PLAN,
  };
  const fixed = project({ ...start, rateForYear: () => FIXED_SCENARIO_RATE });
  const focusPts = focus ? project({ ...start, rateForYear: focusRatePath(focus.byYear) }) : null;
  return { focus, fixed, focusPts, plan: OWNER_PLAN };
}

/**
 * The owner's position per ticker for the given classes (all accounts
 * together), as the cards and position columns show it. Weight is within
 * those classes.
 */
export function holdingViews(
  d: Dashboard,
  classes: readonly string[],
): Map<string, { view: PositionView; first: PositionRow; extra?: PositionExtra }> {
  const rows = d.holdings.rows.filter((r) => classes.includes(r.assetClass));
  const total = rows.reduce((s, r) => s + r.marketValue, 0);
  const byTicker = new Map<string, PositionRow[]>();
  for (const r of rows) byTicker.set(r.ticker, [...(byTicker.get(r.ticker) ?? []), r]);
  const out = new Map<string, { view: PositionView; first: PositionRow; extra?: PositionExtra }>();
  for (const [ticker, ps] of byTicker) {
    const first = ps[0]!;
    const extra = d.positionExtras[`${first.account}|${ticker}`];
    const quantity = ps.reduce((s, r) => s + r.quantity, 0);
    const costBasis = ps.reduce((s, r) => s + r.costBasis, 0);
    const marketValue = ps.reduce((s, r) => s + r.marketValue, 0);
    const pnl = ps.every((r) => r.pnl !== null) ? marketValue - costBasis : null;
    out.set(ticker, {
      first,
      extra,
      view: {
        quantity,
        avgCost: quantity > 0 ? costBasis / quantity : 0,
        close: first.close,
        marketValue,
        costBasis,
        weight: total > 0 ? marketValue / total : 0,
        pnl,
        pnlPct: pnl !== null && costBasis > 0 ? pnl / costBasis : null,
        income: ps.reduce((s, r) => s + r.incomeReceived, 0),
        yieldOnCost: extra?.yieldOnCost ?? null,
        dayChangeValue: ps.some((r) => r.dayChangeValue !== null)
          ? ps.reduce((s, r) => s + (r.dayChangeValue ?? 0), 0)
          : null,
        dayChangePct: first.dayChangePct,
      },
    });
  }
  return out;
}

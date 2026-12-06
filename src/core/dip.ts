/**
 * "Buy the dip in healthy companies" — the owner's screening rules,
 * approved on 06/12/2026 (PLAN §1, "Boas oportunidades de compra").
 *
 * Applied now: universe, the dip, the brake, proventos, FII regularity.
 * Pending data (CVM statements): profit, ROE, net debt/EBITDA, margin,
 * P/L vs own history, and FII P/VP. Those show as "pendente" and do not
 * filter yet.
 */

export type DipKind = "stock" | "unit" | "fii";

export interface DipMetrics {
  ticker: string;
  kind: DipKind;
  close: number;
  avgVolume20d: number | null;
  /** First session seen in the database (YYYY-MM-DD). */
  listedSince: string | null;
  /** True when B3 lists the company under judicial/extrajudicial recovery. */
  inRecovery: boolean | null;
  /** Adjusted close vs the highest adjusted close of the last 52 weeks (≤ 0). */
  drawdown52w: number | null;
  highDate: string | null;
  /** The lowest adjusted close of the last 52 weeks happened in the last 5 sessions. */
  newLowLast5: boolean | null;
  /** BOVA11 return over the same window (from the 52-week high to now). */
  benchmarkSinceHigh: number | null;
  /** Stocks: calendar years, of the last 5 closed, with any cash provento. */
  yearsWithProventos: number | null;
  /** FIIs: of the last 12 closed months, how many had a rendimento (by ex-date). */
  monthsPaid12: number | null;
  /** FIIs: last rendimento ÷ average of the last 12 months (1 = no cut). */
  lastVsAverage: number | null;
  /**
   * Stocks: Bazin ceiling price (average yearly cash per share over the last
   * 60 months ÷ 6%), in today's share basis. Null without the long history.
   */
  bazinCeiling: number | null;
  /** Stocks: multiples and health figures from CVM filings; null when not loaded. */
  fund: DipFundamentals | null;
  dividendYield12m: number | null;
  /** Total returns (adjusted for proventos and splits). */
  return1d?: number | null;
  return1w?: number | null;
  return1m?: number | null;
  return3m: number | null;
  return6m: number | null;
  returnYtd: number | null;
  return12m: number | null;
  return24m?: number | null;
  /** Beta of daily returns against BOVA11 over the last two years. */
  beta2y?: number | null;
  /** Wilder's relative strength index of the last 14 sessions (0–100). */
  rsi14?: number | null;
}

export interface DipFundamentals {
  /** Latest filing used (period end). */
  dtRefer: string;
  financial: boolean;
  netIncomeTtm: number | null;
  netDebt: number | null;
  pl: number | null;
  pvp: number | null;
  evEbitda: number | null;
  evEbit: number | null;
  graham: number | null;
  roe: number | null;
  netDebtEbitda: number | null;
  netMargin: number | null;
  netMargin3y: number | null;
  plAvg5: number | null;
  profitableYears: number | null;
  /** Price × every share of the company; absent in screens cached before it. */
  marketCap?: number | null;
}

export interface DipRule {
  id: string;
  kinds: readonly DipKind[];
  /** pt-BR label for the rule list. */
  label: string;
  /** null = no data to decide. */
  test: (m: DipMetrics, today: string) => boolean | null;
  /** pt-BR short reason when the rule fails. */
  why: (m: DipMetrics) => string;
}

const pct = (v: number) => `${(v * 100).toFixed(1).replace(".", ",")}%`;
const mi = (v: number) => `R$ ${(v / 1e6).toFixed(1).replace(".", ",")} mi`;
const STOCKS: DipKind[] = ["stock", "unit"];

export const DIP_RULES: DipRule[] = [
  {
    id: "liquidity-stock",
    kinds: STOCKS,
    label: "Volume médio de R$ 10 milhões por dia ou mais (20 pregões)",
    test: (m) => (m.avgVolume20d === null ? null : m.avgVolume20d >= 10_000_000),
    why: (m) => `volume ${mi(m.avgVolume20d ?? 0)}/dia`,
  },
  {
    id: "liquidity-fii",
    kinds: ["fii"],
    label: "FIIs: volume médio de R$ 2 milhões por dia ou mais",
    test: (m) => (m.avgVolume20d === null ? null : m.avgVolume20d >= 2_000_000),
    why: (m) => `volume ${mi(m.avgVolume20d ?? 0)}/dia`,
  },
  {
    id: "listed-3y",
    kinds: STOCKS,
    label: "Negociada há pelo menos 3 anos",
    test: (m, today) =>
      m.listedSince === null
        ? null
        : m.listedSince <= `${Number(today.slice(0, 4)) - 3}${today.slice(4)}`,
    why: () => "negociada há menos de 3 anos",
  },
  {
    id: "not-in-recovery",
    kinds: STOCKS,
    label: "Fora de recuperação judicial ou extrajudicial",
    // Unknown (older data without the B3 code) does not exclude.
    test: (m) => m.inRecovery !== true,
    why: () => "em recuperação judicial/extrajudicial",
  },
  {
    id: "dip-20",
    kinds: STOCKS,
    label: "Queda de 20% ou mais desde a máxima de 52 semanas (preço ajustado)",
    test: (m) => (m.drawdown52w === null ? null : m.drawdown52w <= -0.2),
    why: (m) => `queda de só ${pct(-(m.drawdown52w ?? 0))} da máxima`,
  },
  {
    id: "dip-10-fii",
    kinds: ["fii"],
    label: "FIIs: queda de 10% ou mais desde a máxima de 52 semanas",
    test: (m) => (m.drawdown52w === null ? null : m.drawdown52w <= -0.1),
    why: (m) => `queda de só ${pct(-(m.drawdown52w ?? 0))} da máxima`,
  },
  {
    id: "brake",
    kinds: STOCKS,
    label: "Freio na queda: sem nova mínima de 52 semanas nos últimos 5 pregões",
    test: (m) => (m.newLowLast5 === null ? null : !m.newLowLast5),
    why: () => "ainda fazendo nova mínima",
  },
  {
    id: "proventos-4of5",
    kinds: STOCKS,
    label: "Pagou proventos em pelo menos 4 dos últimos 5 anos",
    test: (m) => (m.yearsWithProventos === null ? null : m.yearsWithProventos >= 4),
    why: (m) => `proventos em ${m.yearsWithProventos ?? 0} de 5 anos`,
  },
  {
    id: "dy-5",
    kinds: STOCKS,
    label: "Dividend yield de 12 meses de 5% ou mais",
    test: (m) => (m.dividendYield12m === null ? null : m.dividendYield12m >= 0.05),
    why: (m) => `DY ${pct(m.dividendYield12m ?? 0)}`,
  },
  {
    id: "below-bazin",
    kinds: STOCKS,
    label:
      "Preço abaixo do preço teto de Bazin (média anual de proventos dos últimos 60 meses ÷ 6%)",
    test: (m) => (m.bazinCeiling === null ? null : m.close < m.bazinCeiling),
    why: (m) => `preço ${pct(m.close / (m.bazinCeiling ?? m.close) - 1)} acima do teto de Bazin`,
  },
  {
    id: "health-profit",
    kinds: STOCKS,
    label: "Lucro positivo nos últimos 12 meses e em pelo menos 4 dos últimos 5 anos",
    test: (m) =>
      !m.fund || m.fund.netIncomeTtm === null || m.fund.profitableYears === null
        ? null
        : m.fund.netIncomeTtm > 0 && m.fund.profitableYears >= 4,
    why: (m) =>
      (m.fund?.netIncomeTtm ?? 0) <= 0
        ? "prejuízo nos últimos 12 meses"
        : `lucro em só ${m.fund?.profitableYears ?? 0} dos últimos 5 anos`,
  },
  {
    id: "health-roe",
    kinds: STOCKS,
    label: "ROE (lucro ÷ patrimônio) de 10% ou mais",
    test: (m) => (!m.fund || m.fund.roe === null ? null : m.fund.roe >= 0.1),
    why: (m) => `ROE ${pct(m.fund?.roe ?? 0)}`,
  },
  {
    id: "health-debt",
    kinds: STOCKS,
    label: "Dívida líquida / EBITDA até 2,5 (não vale para bancos e seguradoras)",
    test: (m) => {
      if (!m.fund) return null;
      if (m.fund.financial) return true;
      if (m.fund.netDebt !== null && m.fund.netDebt <= 0) return true; // net cash
      return m.fund.netDebtEbitda === null ? null : m.fund.netDebtEbitda <= 2.5;
    },
    why: (m) =>
      `dívida líquida ${(m.fund?.netDebtEbitda ?? 0).toFixed(1).replace(".", ",")}× o EBITDA`,
  },
  {
    id: "health-margin",
    kinds: STOCKS,
    label: "Margem líquida sem queda de mais de 1/3 sobre a média de 3 anos",
    test: (m) => {
      const f = m.fund;
      if (!f || f.netMargin === null || f.netMargin3y === null) return null;
      if (f.netMargin3y <= 0) return f.netMargin > 0;
      return f.netMargin >= (f.netMargin3y * 2) / 3;
    },
    why: (m) =>
      `margem ${pct(m.fund?.netMargin ?? 0)} contra ${pct(m.fund?.netMargin3y ?? 0)} de média`,
  },
  {
    id: "health-pl",
    kinds: STOCKS,
    label: "P/L abaixo da média dos últimos 5 anos (barata em relação a ela mesma)",
    test: (m) => {
      const f = m.fund;
      if (!f || f.pl === null || f.plAvg5 === null) return null;
      return f.pl > 0 && f.pl < f.plAvg5;
    },
    why: (m) =>
      `P/L ${(m.fund?.pl ?? 0).toFixed(1).replace(".", ",")} acima da média de ${(m.fund?.plAvg5 ?? 0).toFixed(1).replace(".", ",")}`,
  },
  {
    id: "fii-paid-12",
    kinds: ["fii"],
    label: "FIIs: pagou rendimento em todos os últimos 12 meses",
    test: (m) => (m.monthsPaid12 === null ? null : m.monthsPaid12 >= 12),
    why: (m) => `rendimento em ${m.monthsPaid12 ?? 0} de 12 meses`,
  },
  {
    id: "fii-no-cut",
    kinds: ["fii"],
    label: "FIIs: último rendimento no máximo 20% abaixo da média de 12 meses",
    test: (m) => (m.lastVsAverage === null ? null : m.lastVsAverage >= 0.8),
    why: (m) => `rendimento ${pct(1 - (m.lastVsAverage ?? 0))} abaixo da média`,
  },
];

/** Still to come, shown as pending. */
export const PENDING_RULES = ["FIIs: P/VP até 0,95 (informe mensal dos fundos na CVM)"];

/** The health rules, counted in the "Saúde" column. */
export const HEALTH_RULES = [
  "health-profit",
  "health-roe",
  "health-debt",
  "health-margin",
  "health-pl",
];

export interface DipResult {
  metrics: DipMetrics;
  passes: boolean;
  /** Short pt-BR reasons for each failed rule. */
  failed: string[];
  /** Ids of the failed rules, and of those without data. */
  failedIds: string[];
  missingIds: string[];
  /** Rules without data. */
  missing: string[];
  score: number;
  /** Fell clearly more than BOVA11 over the same window (10 p.p.). */
  specificFall: boolean;
}

export function evaluateDip(m: DipMetrics, today: string): DipResult {
  const failed: string[] = [];
  const missing: string[] = [];
  const failedIds: string[] = [];
  const missingIds: string[] = [];
  for (const r of DIP_RULES) {
    if (!r.kinds.includes(m.kind)) continue;
    const ok = r.test(m, today);
    if (ok === null) {
      missing.push(r.label);
      missingIds.push(r.id);
    } else if (!ok) {
      failed.push(r.why(m));
      failedIds.push(r.id);
    }
  }
  const specificFall =
    m.drawdown52w !== null &&
    m.benchmarkSinceHigh !== null &&
    m.drawdown52w - m.benchmarkSinceHigh <= -0.1;
  return {
    metrics: m,
    passes: failed.length === 0 && missing.length === 0,
    failed,
    missing,
    failedIds,
    missingIds,
    // Stocks (owner's choice, 06/12/2026): margin to the Bazin ceiling plus
    // the fall. FIIs: fall plus DY 12m. Health joins when CVM data arrives.
    score:
      m.kind === "fii"
        ? -(m.drawdown52w ?? 0) + (m.dividendYield12m ?? 0)
        : -(m.drawdown52w ?? 0) +
          (m.bazinCeiling !== null && m.close > 0 ? m.bazinCeiling / m.close - 1 : 0),
    specificFall,
  };
}

export const rulesFor = (kind: DipKind) => DIP_RULES.filter((r) => r.kinds.includes(kind));

/* ------------------------------------------------------------------ */
/* Metric helpers (pure)                                               */
/* ------------------------------------------------------------------ */

/** Calendar years in [year-5, year-1] with at least one cash event. */
export function yearsWithCash(exDates: readonly string[], today: string): number {
  const y = Number(today.slice(0, 4));
  const years = new Set(
    exDates.map((d) => Number(d.slice(0, 4))).filter((v) => v >= y - 5 && v <= y - 1),
  );
  return years.size;
}

/** Of the 12 closed months before `today`'s month, how many have an ex-date. */
export function monthsWithCash(exDates: readonly string[], today: string): number {
  const months = new Set<string>();
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const window = new Set<string>();
  for (let k = 1; k <= 12; k++) {
    const d = new Date(Date.UTC(y, m - 1 - k, 1));
    window.add(d.toISOString().slice(0, 7));
  }
  for (const d of exDates) if (window.has(d.slice(0, 7))) months.add(d.slice(0, 7));
  return months.size;
}

/** Last amount ÷ average of amounts with ex-date in the last 365 days. */
export function lastVsAverage(
  events: readonly { exDate: string; amount: number }[],
  today: string,
) {
  const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const inYear = events
    .filter((e) => e.exDate > yearAgo && e.exDate <= today)
    .sort((a, b) => a.exDate.localeCompare(b.exDate));
  if (inYear.length < 2) return null;
  const avg = inYear.reduce((s, e) => s + e.amount, 0) / inYear.length;
  return avg > 0 ? inYear.at(-1)!.amount / avg : null;
}

/* ------------------------------------------------------------------ */
/* Dividend history in today's share basis (pure)                      */
/* ------------------------------------------------------------------ */

export interface HistoryYieldsInput {
  /** Cash events of the ticker's share class: data-com and value as declared. */
  cash: readonly { d: string; v: number }[];
  /** Splits/reverse splits/bonuses: ex-date and share ratio (2 = each share became 2). */
  shareEvents: readonly { exDate: string; ratio: number }[];
  /** Years to report (oldest first; the last one is the current year). */
  years: readonly number[];
  /** Raw close at the end of each reported year (for the current year: today). */
  yearEnds: readonly ({ date: string; close: number } | null)[];
  /** Today's close, and today's date (the 60-month average ends here). */
  close: number;
  asOf: string;
}

/**
 * Per-year dividend yield and the 5-year average cash per share, with old
 * per-share amounts and prices brought to today's share basis, so a split
 * (BBAS3 2:1 in 2024) does not double the older years.
 */
export function historyYields(input: HistoryYieldsInput) {
  const factorAfter = (date: string) =>
    input.shareEvents.filter((e) => e.exDate > date).reduce((f, e) => f * e.ratio, 1);
  const perYear = new Map<number, number>();
  for (const e of input.cash) {
    const y = Number(e.d.slice(0, 4));
    perYear.set(y, (perYear.get(y) ?? 0) + e.v / factorAfter(e.d));
  }
  // Owner's choice (06/12/2026): the last 60 months up to today, not the last
  // 5 closed years, so this year's payments count without waiting for January.
  const from = `${Number(input.asOf.slice(0, 4)) - 5}${input.asOf.slice(4)}`;
  const sum60 = input.cash
    .filter((e) => e.d > from && e.d <= input.asOf)
    .reduce((a, e) => a + e.v / factorAfter(e.d), 0);
  const avgCash5 = sum60 / 5;
  const dyByYear = input.years.map((y, i) => {
    const end = input.yearEnds[i];
    if (!end || end.close <= 0) return null;
    return (perYear.get(y) ?? 0) / (end.close / factorAfter(end.date));
  });
  return { avgCash5, dyByYear };
}

/**
 * Joel Greenblatt's magic formula, with ROE for the return on capital (as
 * Investidor10 and QuantBrasil do when ROIC is not at hand): rank by lowest
 * EV/EBIT and by highest ROE, add the two positions, lowest sum first.
 * Banks and insurers (no EBIT) and companies without data are left out.
 * Returns the position (1 = best) of each ticker.
 */
export function magicFormulaRanks(
  items: readonly { ticker: string; evEbit: number | null; roe: number | null }[],
): Map<string, number> {
  const ok = items.filter(
    (i): i is { ticker: string; evEbit: number; roe: number } =>
      i.evEbit !== null && i.evEbit > 0 && i.roe !== null,
  );
  const byEv = [...ok].sort((a, b) => a.evEbit - b.evEbit).map((i) => i.ticker);
  const byRoe = [...ok].sort((a, b) => b.roe - a.roe).map((i) => i.ticker);
  const score = (t: string) => byEv.indexOf(t) + byRoe.indexOf(t);
  const ordered = [...ok].sort((a, b) => score(a.ticker) - score(b.ticker) || a.evEbit - b.evEbit);
  return new Map(ordered.map((i, k) => [i.ticker, k + 1]));
}

/**
 * Multiples and health figures compared with peers. Lower is better for
 * the multiples and the debt; higher for ROE and margin.
 */
export const BENCH_METRICS = {
  pl: "lower",
  pvp: "lower",
  evEbitda: "lower",
  evEbit: "lower",
  netDebtEbitda: "lower",
  roe: "higher",
  netMargin: "higher",
} as const;
export type BenchKey = keyof typeof BENCH_METRICS;
/** Multiples that mean nothing when zero or negative (losses, negative equity). */
const POSITIVE_ONLY = new Set<BenchKey>(["pl", "pvp", "evEbitda", "evEbit"]);

export interface Benchmarks {
  /** Median over every company examined (one per company, not per ticker). */
  market: Record<BenchKey, number | null>;
  /** Median per CVM sector, when it has at least `minPeers` companies with the figure. */
  bySector: Record<string, Record<BenchKey, number | null>>;
  minPeers: number;
}

const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function benchmarks(
  companies: readonly { sector: string | null; values: Partial<Record<BenchKey, number | null>> }[],
  minPeers = 4,
): Benchmarks {
  const keys = Object.keys(BENCH_METRICS) as BenchKey[];
  const usable = (k: BenchKey, v: number | null | undefined): v is number =>
    v !== null && v !== undefined && Number.isFinite(v) && (!POSITIVE_ONLY.has(k) || v > 0);
  const medOf = (list: typeof companies) => {
    const out = {} as Record<BenchKey, number | null>;
    for (const k of keys) {
      const xs = list.map((c) => c.values[k]).filter((v): v is number => usable(k, v));
      out[k] = xs.length >= (list === companies ? 1 : minPeers) ? median(xs) : null;
    }
    return out;
  };
  const bySector: Record<string, Record<BenchKey, number | null>> = {};
  for (const sector of new Set(companies.map((c) => c.sector).filter(Boolean) as string[]))
    bySector[sector] = medOf(companies.filter((c) => c.sector === sector));
  return { market: medOf(companies), bySector, minPeers };
}

/**
 * Green when better than every reference available, red when worse than
 * all, amber in between; null without a value or references. A multiple at
 * or below zero is red (losses or negative equity).
 */
export function benchVerdict(
  key: BenchKey,
  value: number | null,
  refs: readonly (number | null)[],
): "good" | "mid" | "bad" | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (POSITIVE_ONLY.has(key) && value <= 0) return "bad";
  const rs = refs.filter((r): r is number => r !== null);
  if (rs.length === 0) return null;
  const better = (r: number) => (BENCH_METRICS[key] === "lower" ? value < r : value > r);
  const wins = rs.filter(better).length;
  return wins === rs.length ? "good" : wins === 0 ? "bad" : "mid";
}

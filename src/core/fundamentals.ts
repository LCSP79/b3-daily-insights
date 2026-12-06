/**
 * Company fundamentals from CVM open data (DFP yearly, ITR quarterly), for
 * P/L, P/VP, EV/EBITDA and the "healthy company" rules.
 *
 * Source files (semicolon CSV, latin1), consolidated statements first and
 * individual ones for companies that file no consolidated version:
 *   DRE (income statement), DFC_MI (cash flow, indirect), BPA/BPP (balance
 *   sheet), composicao_capital (share count, by CNPJ) and the document index
 *   (CNPJ ↔ CVM code). Amounts come "MIL" (thousands) or "UNIDADE".
 *
 * Everything here is pure; src/server/cvm.ts downloads and stores.
 */

export interface CvmRow {
  cvm: string;
  dtRefer: string;
  version: number;
  order: "ÚLTIMO" | "PENÚLTIMO" | string;
  dtIni?: string;
  dtFim: string;
  code: string;
  name: string;
  value: number;
}

/** Split a CVM CSV into rows keyed by header; quotes are not used by CVM. */
export function parseCvmCsv(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/);
  const header = (lines[0] ?? "").split(";");
  const out: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cells = line.split(";");
    const row: Record<string, string> = {};
    for (let k = 0; k < header.length; k++) row[header[k]!] = cells[k] ?? "";
    out.push(row);
  }
  return out;
}

const scaleOf = (s: string | undefined) => (s === "MIL" ? 1000 : 1);

/** Statement rows (DRE, DFC, BPA, BPP) for the wanted companies, latest version only. */
export function statementRows(text: string, wanted?: ReadonlySet<string>): CvmRow[] {
  const rows: CvmRow[] = [];
  for (const r of parseCvmCsv(text)) {
    const cvm = String(Number(r.CD_CVM));
    if (wanted && !wanted.has(cvm)) continue;
    rows.push({
      cvm,
      dtRefer: r.DT_REFER!,
      version: Number(r.VERSAO ?? 1),
      order: r.ORDEM_EXERC ?? "",
      dtIni: r.DT_INI_EXERC || undefined,
      dtFim: r.DT_FIM_EXERC!,
      code: r.CD_CONTA!,
      name: (r.DS_CONTA ?? "").trim(),
      value: Number(r.VL_CONTA) * scaleOf(r.ESCALA_MOEDA),
    });
  }
  // Keep the latest version of each (company, reference date).
  const latest = new Map<string, number>();
  for (const r of rows) {
    const k = `${r.cvm}|${r.dtRefer}`;
    latest.set(k, Math.max(latest.get(k) ?? 0, r.version));
  }
  return rows.filter((r) => r.version === latest.get(`${r.cvm}|${r.dtRefer}`));
}

/** One filing (DFP or ITR) reduced to what the metrics need. */
export interface Filing {
  cvm: string;
  /** Period end of the filing (DFP: 31/12; ITR: quarter end). */
  dtRefer: string;
  kind: "DFP" | "ITR";
  /** Year to date (DFP: the whole year). */
  revenue: number | null;
  ebit: number | null;
  netIncome: number | null;
  da: number | null;
  /** Same period of the year before (ITR only, from the "PENÚLTIMO" columns). */
  prevRevenue: number | null;
  prevEbit: number | null;
  prevNetIncome: number | null;
  prevDa: number | null;
  /** Balance sheet at dtRefer. */
  cash: number | null;
  debt: number | null;
  /** Equity attributable to the controlling shareholders. */
  equity: number | null;
  shares: number | null;
  /** Banks and insurers: no EBITDA or net debt. */
  financial: boolean;
}

const level = (code: string) => code.split(".").length;

/** Income-statement and cash-flow figures of one filing for one column (this year / last year). */
function flows(rows: CvmRow[], order: string, year: string) {
  // Year-to-date rows start on 1 January (ITRs also carry 3-month columns).
  const ytd = rows.filter((r) => r.order === order && (!r.dtIni || r.dtIni === `${year}-01-01`));
  const get = (code: string) => ytd.find((r) => r.code === code)?.value ?? null;
  const ni =
    ytd.find((r) => r.code.startsWith("3.") && /controladora/i.test(r.name) && level(r.code) >= 3)
      ?.value ??
    ytd.find((r) => level(r.code) === 2 && /lucro.*(l[ií]quido|per[ií]odo|exerc)/i.test(r.name))
      ?.value ??
    null;
  const da = ytd
    .filter(
      (r) =>
        r.code.startsWith("6.01.01.") &&
        /deprecia|amortiza|exaust/i.test(r.name) &&
        !/empr[eé]stim|financiament|deb[eê]nture|juros|[aá]gio|des[aá]gio|custo de capta/i.test(
          r.name,
        ),
    )
    .reduce<number | null>((s, r) => (s ?? 0) + Math.abs(r.value), null);
  return { revenue: get("3.01"), ebit: get("3.05"), netIncome: ni, da };
}

/** Build the filing of one company from its statement rows of one reference date. */
export function buildFiling(
  kind: "DFP" | "ITR",
  cvm: string,
  dtRefer: string,
  dre: CvmRow[],
  dfc: CvmRow[],
  bpa: CvmRow[],
  bpp: CvmRow[],
  shares: number | null,
): Filing {
  const year = dtRefer.slice(0, 4);
  const prevYear = String(Number(year) - 1);
  const now = flows([...dre, ...dfc], "ÚLTIMO", year);
  const prev = flows([...dre, ...dfc], "PENÚLTIMO", prevYear);
  const last = (rows: CvmRow[]) => rows.filter((r) => r.order === "ÚLTIMO");
  const a = last(bpa);
  const p = last(bpp);
  const sum = (rows: CvmRow[]) => (rows.length ? rows.reduce((s, r) => s + r.value, 0) : null);

  const cash = sum(
    a.filter(
      (r) =>
        level(r.code) === 3 &&
        r.code.startsWith("1.01.") &&
        /caixa|aplica[cç][oõ]es financeiras/i.test(r.name),
    ),
  );
  const debt = sum(
    p.filter(
      (r) =>
        level(r.code) === 3 &&
        (r.code.startsWith("2.01.") || r.code.startsWith("2.02.")) &&
        /empr[eé]stimos e financiamentos/i.test(r.name),
    ),
  );
  const equityRow = p.find((r) => level(r.code) === 2 && /patrim[oô]nio l[ií]quido/i.test(r.name));
  const minority = equityRow
    ? (p.find((r) => r.code.startsWith(`${equityRow.code}.`) && /n[ãa]o controlador/i.test(r.name))
        ?.value ?? 0)
    : 0;
  const revenueName = dre.find((r) => r.code === "3.01")?.name ?? "";
  const financial = /intermedia[cç][aã]o financeira|pr[eê]mios|seguros|resseguro/i.test(
    revenueName,
  );

  return {
    cvm,
    dtRefer,
    kind,
    revenue: now.revenue,
    ebit: now.ebit,
    netIncome: now.netIncome,
    da: now.da,
    prevRevenue: kind === "ITR" ? prev.revenue : null,
    prevEbit: kind === "ITR" ? prev.ebit : null,
    prevNetIncome: kind === "ITR" ? prev.netIncome : null,
    prevDa: kind === "ITR" ? prev.da : null,
    cash,
    debt,
    equity: equityRow ? equityRow.value - minority : null,
    shares,
    financial,
  };
}

/** Shares outstanding (total minus treasury) by CNPJ and reference date. */
export function sharesByCnpj(text: string): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  const version = new Map<string, number>();
  for (const r of parseCvmCsv(text)) {
    const k = `${r.CNPJ_CIA}|${r.DT_REFER}`;
    const v = Number(r.VERSAO ?? 1);
    if ((version.get(k) ?? 0) > v) continue;
    version.set(k, v);
    const total = Number(r.QT_ACAO_TOTAL_CAP_INTEGR) - Number(r.QT_ACAO_TOTAL_TESOURO || 0);
    let m = out.get(r.CNPJ_CIA!);
    if (!m) out.set(r.CNPJ_CIA!, (m = new Map()));
    if (total > 0) m.set(r.DT_REFER!, total);
  }
  return out;
}

/** CNPJ → CVM code from the document index file. */
export function cnpjToCvm(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of parseCvmCsv(text)) out.set(r.CNPJ_CIA!, String(Number(r.CD_CVM)));
  return out;
}

/* ------------------------------------------------------------------ */
/* Metrics                                                             */
/* ------------------------------------------------------------------ */

export interface Fundamentals {
  /** Latest filing used. */
  dtRefer: string;
  financial: boolean;
  netIncomeTtm: number | null;
  revenueTtm: number | null;
  ebitdaTtm: number | null;
  /** Operating profit (EBIT) of the last twelve months. */
  ebitTtm: number | null;
  equity: number | null;
  netDebt: number | null;
  shares: number | null;
  /** Net income of each of the last 5 closed years (DFP), oldest first. */
  annual: {
    year: number;
    netIncome: number | null;
    revenue: number | null;
    shares: number | null;
  }[];
}

/**
 * Trailing twelve months from the latest filing: a DFP is already a year;
 * an ITR adds this year to date and removes the same period of last year.
 */
export function summarize(filings: readonly Filing[]): Fundamentals | null {
  if (filings.length === 0) return null;
  const sorted = [...filings].sort((a, b) => a.dtRefer.localeCompare(b.dtRefer));
  const latest = sorted.at(-1)!;
  const year = Number(latest.dtRefer.slice(0, 4));
  const dfp = (y: number) =>
    sorted.find((f) => f.kind === "DFP" && f.dtRefer.startsWith(`${y}-12`));

  const ttm = (pick: (f: Filing) => number | null, prevPick: (f: Filing) => number | null) => {
    if (latest.kind === "DFP") return pick(latest);
    const lastYear = dfp(year - 1);
    const a = lastYear ? pick(lastYear) : null;
    const now = pick(latest);
    const before = prevPick(latest);
    return a === null || now === null || before === null ? null : a + now - before;
  };

  const ebit = ttm(
    (f) => f.ebit,
    (f) => f.prevEbit,
  );
  const da = ttm(
    (f) => f.da,
    (f) => f.prevDa,
  );
  const annual = [5, 4, 3, 2, 1].map((k) => {
    const y = (latest.kind === "DFP" ? year + 1 : year) - k;
    const f = dfp(y);
    return {
      year: y,
      netIncome: f?.netIncome ?? null,
      revenue: f?.revenue ?? null,
      shares: f?.shares ?? null,
    };
  });

  return {
    dtRefer: latest.dtRefer,
    financial: latest.financial,
    netIncomeTtm: ttm(
      (f) => f.netIncome,
      (f) => f.prevNetIncome,
    ),
    revenueTtm: ttm(
      (f) => f.revenue,
      (f) => f.prevRevenue,
    ),
    ebitdaTtm: latest.financial || ebit === null ? null : ebit + (da ?? 0),
    ebitTtm: latest.financial ? null : ebit,
    equity: latest.equity,
    netDebt: latest.financial || latest.debt === null ? null : latest.debt - (latest.cash ?? 0),
    shares: latest.shares ?? [...sorted].reverse().find((f) => f.shares)?.shares ?? null,
    annual,
  };
}

export interface Valuation {
  pl: number | null;
  /** EV ÷ EBIT (Greenblatt's "earnings yield", inverted). */
  evEbit: number | null;
  /** Benjamin Graham's fair price: √(22,5 × LPA × VPA). */
  graham: number | null;
  pvp: number | null;
  evEbitda: number | null;
  roe: number | null;
  netDebtEbitda: number | null;
  netMargin: number | null;
  /** Average net margin of the last 3 closed years. */
  netMargin3y: number | null;
  /** Average P/L at each of the last 5 year ends (positive years only). */
  plAvg5: number | null;
  /** Closed years with a profit, of those with data. */
  profitableYears: number | null;
  /** Price × every share of the company (all classes at this ticker's price). */
  marketCap: number | null;
}

/**
 * Price multiples with the ticker's price applied to all shares (the usual
 * approximation of Status Invest and Investidor10). `yearEndPrices` are the
 * raw closes at each annual year end, same order as `f.annual`.
 */
/**
 * CVM's share counts come in units for some companies and in thousands for
 * others (even the same company across years). Pick the scale that gives a
 * plausible price-to-book (0,05 to 50); if both or neither do, the one
 * closer to 1. Without equity, trust the number as filed.
 */
export function shareScale(price: number, equity: number | null, shares: number): 1 | 1000 {
  if (!equity || equity <= 0 || price <= 0 || shares <= 0) return 1;
  const pvp = (s: number) => price / (equity / (shares * s));
  const ok = (v: number) => v >= 0.05 && v <= 50;
  const a = pvp(1);
  const b = pvp(1000);
  if (ok(a) !== ok(b)) return ok(a) ? 1 : 1000;
  return Math.abs(Math.log(a)) <= Math.abs(Math.log(b)) ? 1 : 1000;
}

/** Bring a year's filed share count to the same scale as the latest normalized count. */
function alignShares(filed: number | null, latest: number | null): number | null {
  if (!filed || !latest) return filed;
  const ratio = latest / filed;
  return ratio > 300 ? filed * 1000 : ratio < 1 / 300 ? filed / 1000 : filed;
}

export function valuation(
  f: Fundamentals,
  price: number,
  yearEndPrices: readonly (number | null)[],
): Valuation {
  const shares = f.shares ? f.shares * shareScale(price, f.equity, f.shares) : null;
  const lpa = shares && f.netIncomeTtm !== null ? f.netIncomeTtm / shares : null;
  const vpa = shares && f.equity !== null ? f.equity / shares : null;
  const marketCap = shares ? price * shares : null;
  const ev = marketCap !== null && f.netDebt !== null ? marketCap + f.netDebt : null;
  const margins = f.annual
    .slice(-3)
    .map((a) => (a.netIncome !== null && a.revenue ? a.netIncome / a.revenue : null))
    .filter((v): v is number => v !== null);
  const pls = f.annual
    .map((a, i) => {
      const p = yearEndPrices[i];
      const n = alignShares(a.shares, shares);
      if (!p || a.netIncome === null || !n || a.netIncome <= 0) return null;
      return p / (a.netIncome / n);
    })
    .filter((v): v is number => v !== null);
  const withData = f.annual.filter((a) => a.netIncome !== null);
  return {
    pl: lpa ? price / lpa : null,
    evEbit: ev !== null && f.ebitTtm && f.ebitTtm > 0 ? ev / f.ebitTtm : null,
    graham: lpa && vpa && lpa > 0 && vpa > 0 ? Math.sqrt(22.5 * lpa * vpa) : null,
    pvp: vpa && vpa > 0 ? price / vpa : null,
    evEbitda: ev !== null && f.ebitdaTtm && f.ebitdaTtm > 0 ? ev / f.ebitdaTtm : null,
    roe: f.netIncomeTtm !== null && f.equity && f.equity > 0 ? f.netIncomeTtm / f.equity : null,
    netDebtEbitda:
      f.netDebt !== null && f.ebitdaTtm && f.ebitdaTtm > 0 ? f.netDebt / f.ebitdaTtm : null,
    netMargin: f.netIncomeTtm !== null && f.revenueTtm ? f.netIncomeTtm / f.revenueTtm : null,
    netMargin3y: margins.length ? margins.reduce((a, b) => a + b, 0) / margins.length : null,
    plAvg5: pls.length >= 3 ? pls.reduce((a, b) => a + b, 0) / pls.length : null,
    profitableYears: withData.length ? withData.filter((a) => (a.netIncome ?? 0) > 0).length : null,
    marketCap,
  };
}

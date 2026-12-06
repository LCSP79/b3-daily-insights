import type { Db } from "mongodb";
import { adjustSeries, periodReturn, rangeOver } from "@/core/adjust";
import { betaOf, rsiWilder } from "@/core/stats";
import { addDays, nextTradingDay, previousTradingDay, tradingDaysBetween } from "@/core/calendar";
import { issuerCode, type CorporateEvent } from "@/core/corporate-events";
import {
  evaluateDip,
  type DipFundamentals,
  historyYields,
  magicFormulaRanks,
  benchmarks,
  type Benchmarks,
  lastVsAverage,
  monthsWithCash,
  type DipKind,
  type DipMetrics,
  type DipResult,
} from "@/core/dip";
import { computePositions, openPositions } from "@/core/positions";
import { summarize, valuation } from "@/core/fundamentals";
import type { ScreenResult } from "@/core/screen";
import { eventsForTickers, toActions } from "./jobs";
import type { CvmSectors } from "./cvm";
import { fetchCashHistory, fetchCompany, shareClassOf } from "./b3-history";
import {
  COLLECTIONS,
  fetchedIssuers,
  getBars,
  getCashHistories,
  getSetting,
  setSetting,
  loadFilings,
  CASH_HISTORY_VERSION,
  saveCashHistory,
  cashHistoryToRefresh,
  loadTransactions,
  type AssetDoc,
} from "./store";

export const BENCHMARK = "BOVA11";
/** Décio Bazin's ceiling price: the price at which the average dividend yields 6%. */
export const BAZIN_YIELD = 0.06;
const KINDS: DipKind[] = ["stock", "unit", "fii"];
const RECOVERY_BDI = new Set(["07", "08"]);

/** Average daily volume over the last 20 sessions, and the tickers above the rules' floors. */
async function liquidity(db: Db, sessionDate: string, byTicker: Map<string, AssetDoc>) {
  const last20 = new Set(tradingDaysBetween(addDays(sessionDate, -40), sessionDate).slice(-20));
  const month = await getBars(db, addDays(sessionDate, -40), sessionDate);
  const volumes = new Map<string, number[]>();
  for (const b of month) {
    if (!byTicker.has(b.ticker) || !last20.has(b.date)) continue;
    let v = volumes.get(b.ticker);
    if (!v) volumes.set(b.ticker, (v = []));
    v.push(b.volume);
  }
  const avgVolume = new Map<string, number>();
  for (const [t, v] of volumes)
    if (v.length >= 15) avgVolume.set(t, v.reduce((s, x) => s + x, 0) / v.length);
  const liquid = [...avgVolume]
    .filter(([t, v]) => v >= (byTicker.get(t)!.kind === "fii" ? 2_000_000 : 10_000_000))
    .map(([t]) => t);
  return { avgVolume, liquid };
}

async function screenAssets(db: Db) {
  const assets = await db
    .collection<AssetDoc>(COLLECTIONS.assets)
    .find({ kind: { $in: KINDS } })
    .toArray();
  return new Map(assets.map((a) => [a._id, a]));
}

/**
 * Load the long proventos history (years with cash events) for the issuers
 * of liquid stocks and of holdings, oldest-fetched first, until the deadline.
 */
export async function refreshCashHistory(
  db: Db,
  sessionDate: string,
  opts: { deadline?: number; fetchImpl?: typeof fetch; staleDays?: number } = {},
) {
  const byTicker = await screenAssets(db);
  const { liquid } = await liquidity(db, sessionDate, byTicker);
  const heldTickers = openPositions(
    computePositions(await loadTransactions(db), { asOf: sessionDate }),
  ).map((p) => p.ticker);
  const stockTickers = [...new Set([...liquid, ...heldTickers])].filter(
    (t) => byTicker.get(t) && byTicker.get(t)!.kind !== "fii",
  );
  const codes = [...new Set(stockTickers.map(issuerCode))].sort();
  const stale = new Date(Date.now() - (opts.staleDays ?? 30) * 86_400_000);
  const todo = await cashHistoryToRefresh(db, codes, stale);
  const sinceYear = Number(sessionDate.slice(0, 4)) - 6;
  let done = 0;
  const errors: string[] = [];
  for (const code of todo) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    try {
      const company = await fetchCompany(code, { fetchImpl: opts.fetchImpl });
      const name = company?.tradingName;
      if (!name) {
        await saveCashHistory(db, code, { tradingName: null, cashHistoryStatus: "not_found" });
      } else {
        const h = await fetchCashHistory(name, sinceYear, { fetchImpl: opts.fetchImpl });
        await saveCashHistory(db, code, {
          tradingName: name,
          codeCVM: company?.codeCVM ?? null,
          cashYears: h.years,
          cashByType: h.byType,
          cashEvents: h.events,
          cashHistoryStatus: "ok",
          cashHistoryVersion: CASH_HISTORY_VERSION,
        });
      }
      done++;
    } catch (err) {
      errors.push(`${code}: ${err instanceof Error ? err.message : err}`);
      await saveCashHistory(db, code, { cashHistoryStatus: "error" });
    }
  }
  if (done > 0) await invalidateDipScreen(db);
  return { total: codes.length, todo: todo.length, done, remaining: todo.length - done, errors };
}

/**
 * Years with proventos among the last 5 closed years. The long B3 history
 * is joined with the last 12 months' events; an empty long history while the
 * company paid recently means B3 did not answer, so the answer is "no data"
 * (null), never 0.
 */
export function yearsInWindow(
  longYears: readonly number[] | null,
  recentYears: readonly number[],
  thisYear: number,
): number | null {
  if (longYears === null) return null;
  if (longYears.length === 0 && recentYears.length > 0) return null;
  const all = new Set([...longYears, ...recentYears]);
  return [...all].filter((y) => y >= thisYear - 5 && y <= thisYear - 1).length;
}

/**
 * Cash events of the ticker's own share class from the long B3 list. B3
 * types rows by class (ON, PN, PNA, PNB, UNT…); a company with one class
 * pays the same on every ticker. Null when it cannot be matched.
 */
export function ownClassCash(
  h: { cashEvents?: { d: string; t: string; v: number }[] } | undefined,
  spec: string | undefined,
) {
  if (!h?.cashEvents) return null;
  const norm = (x: string) => x.replace(/\s+/g, "").toUpperCase();
  const cls = shareClassOf(spec);
  const types = [...new Set(h.cashEvents.map((e) => norm(e.t)))];
  let own: string | null = null;
  if (cls && types.includes(norm(cls))) own = norm(cls);
  else if (types.length === 1) own = types[0]!;
  else if (cls?.startsWith("PN") && types.filter((x) => x.startsWith("PN")).length === 1)
    own = types.find((x) => x.startsWith("PN"))!;
  return own ? h.cashEvents.filter((e) => norm(e.t) === own) : null;
}

export interface DipRow extends DipResult {
  name: string;
  held: boolean;
  /**
   * Dividend yield per calendar year, aligned with DipScreen.dyYears: cash
   * per share with data-com in the year ÷ the year's last close (this year:
   * so far ÷ today's close). Null when the history is not loaded.
   */
  dyByYear: (number | null)[];
  /**
   * Average yearly cash per share over the last 60 months, the Bazin ceiling
   * price (that average ÷ 6%) and the margin of the current price to it.
   */
  avgCash5: number | null;
  bazinCeiling: number | null;
  /** Sector of activity in CVM's register; null when unknown. */
  sector?: string | null;
  /** Position in Greenblatt's magic formula among the examined stocks (1 = best). */
  magicRank?: number | null;
  magicOf?: number;
}

export interface DipScreen {
  sessionDate: string;
  /** Every asset that passed, best first. */
  hits: DipRow[];
  /** Every other asset examined (liquid but failing a rule), with the reasons. */
  others: DipRow[];
  /** Holdings that did not pass, with the reasons. */
  heldOthers: DipRow[];
  /** Assets examined after the liquidity pre-filter. */
  examined: number;
  /** The five years of DipRow.dyByYear, oldest first, ending with this year. */
  dyYears: number[];
  /** Per asset type: how many examined, and how many failed (or lacked data for) each rule. */
  /** Medians of multiples and health figures, per CVM sector and for the market. */
  benchmarks: Benchmarks;
  funnel: {
    kind: "stock" | "fii";
    examined: number;
    byRule: { id: string; failed: number; missing: number }[];
  }[];
}

/**
 * Run the owner's buy-the-dip rules over the B3 universe. Liquidity is
 * checked first on a month of bars; only liquid assets (and holdings) get
 * the year of history and proventos needed by the other rules.
 */
export async function runDipScreen(db: Db, sessionDate: string): Promise<DipScreen> {
  const byTicker = await screenAssets(db);

  const held = new Set(
    openPositions(computePositions(await loadTransactions(db), { asOf: sessionDate }))
      .filter((p) => byTicker.has(p.ticker))
      .map((p) => p.ticker),
  );

  // 1. Liquidity on the last 20 sessions.
  const { avgVolume, liquid } = await liquidity(db, sessionDate, byTicker);
  const tickers = [...new Set([...liquid, ...held])];

  // 2. A year of bars and the proventos history for those.
  // Two years of bars: the 24-month return needs them; the rest use the last year.
  const bars = await getBars(db, addDays(sessionDate, -745), sessionDate, [...tickers, BENCHMARK]);
  const events = await eventsForTickers(db, tickers);
  const fetched = await fetchedIssuers(db);
  // Long history (B3 cash-dividend list); the supplement keeps only ~12 months.
  const allHistories = await getCashHistories(db, [...new Set(tickers.map(issuerCode))]);
  const cashYears = new Map([...allHistories].map(([k, d]) => [k, d.cashYears ?? []]));
  const thisYear = Number(sessionDate.slice(0, 4));
  const series = new Map<string, { date: string; close: number }[]>();
  for (const b of bars) {
    let s = series.get(b.ticker);
    if (!s) series.set(b.ticker, (s = []));
    s.push({ date: b.date, close: b.close });
  }
  const bench = adjustSeries(series.get(BENCHMARK) ?? [], []);
  const yearAgo = addDays(sessionDate, -365);
  const yearEnd = `${Number(sessionDate.slice(0, 4)) - 1}-12-31`;

  // Last close of each closed year (five years back): the last bar in the final
  // weeks of December (B3 skips the last business day of the year, which varies).
  const decBars = (
    await Promise.all(
      [5, 4, 3, 2, 1].map((k) =>
        getBars(db, `${thisYear - k}-12-10`, `${thisYear - k}-12-31`, tickers),
      ),
    )
  ).flat();
  const yearEndClose = new Map<string, { date: string; close: number }>();
  for (const b of decBars) {
    const k = `${b.ticker}|${b.date.slice(0, 4)}`;
    const cur = yearEndClose.get(k);
    if (!cur || b.date > cur.date) yearEndClose.set(k, { date: b.date, close: b.close });
  }

  // Financial statements (CVM) of the companies behind the stocks.
  const cvmOf = (t: string) => allHistories.get(issuerCode(t))?.codeCVM ?? null;
  const filings = await loadFilings(db, [
    ...new Set(tickers.map(cvmOf).filter((c): c is string => Boolean(c))),
  ]);
  const fundamentalsOf = (t: string, price: number): DipFundamentals | null => {
    const cvm = cvmOf(t);
    const f = cvm ? summarize(filings.get(cvm) ?? []) : null;
    if (!f || price <= 0) return null;
    const v = valuation(
      f,
      price,
      f.annual.map((a) => yearEndClose.get(`${t}|${a.year}`)?.close ?? null),
    );
    return {
      dtRefer: f.dtRefer,
      financial: f.financial,
      netIncomeTtm: f.netIncomeTtm,
      netDebt: f.netDebt,
      ...v,
    };
  };

  const results: DipRow[] = [];
  for (const t of tickers) {
    const a = byTicker.get(t)!;
    const raw = series.get(t) ?? [];
    if (raw.length === 0 || raw.at(-1)!.date !== sessionDate) {
      if (!held.has(t)) continue;
    }
    // Without event data a split looks like a crash: leave those metrics unknown.
    const known = fetched.has(issuerCode(t));
    const supplement = (events.get(t) ?? []) as CorporateEvent[];
    // Stocks: cash events from the long B3 list when loaded, so windows that
    // start more than ~12 months back (12-month return, DY 12m) are complete.
    const longCash =
      a.kind === "fii" ? null : ownClassCash(allHistories.get(issuerCode(t)), a.spec);
    const ev: CorporateEvent[] = longCash
      ? [
          ...supplement.filter((e) => e.kind !== "cash"),
          ...longCash.map(
            (e) =>
              ({
                kind: "cash",
                isin: a.isin,
                cashKind: "dividendo",
                label: "",
                amount: e.v,
                dataCom: e.d,
                exDate: nextTradingDay(e.d),
              }) as CorporateEvent,
          ),
        ]
      : supplement;
    const cash = ev.filter(
      (e): e is Extract<CorporateEvent, { kind: "cash" }> => e.kind === "cash",
    );
    const adj = known ? adjustSeries(raw, toActions(ev)) : [];
    const range = adj.length >= 120 ? rangeOver(adj, yearAgo, sessionDate) : null;
    const lastAdj = adj.at(-1);
    const last5 = adj.slice(-5).map((b) => b.date);
    const r = (from: string) => (adj.length ? periodReturn(adj, from, sessionDate) : null);
    const benchSinceHigh =
      range && bench.length ? periodReturn(bench, range.highDate, sessionDate) : null;
    const close = raw.at(-1)?.close ?? 0;

    // Bazin ceiling from the long history, in today's share basis.
    const avgCash5 = longCash
      ? historyYields({
          cash: longCash,
          shareEvents: supplement.filter(
            (e): e is Extract<CorporateEvent, { kind: "split" | "reverse_split" | "bonus" }> =>
              e.kind !== "cash",
          ),
          years: [],
          yearEnds: [],
          close,
          asOf: sessionDate,
        }).avgCash5
      : null;
    const m: DipMetrics = {
      ticker: t,
      kind: a.kind as DipKind,
      close,
      bazinCeiling: avgCash5 === null ? null : avgCash5 / BAZIN_YIELD,
      fund: a.kind === "fii" ? null : fundamentalsOf(t, close),
      avgVolume20d: avgVolume.get(t) ?? null,
      listedSince: a.firstSeen ?? null,
      inRecovery: a.bdi ? RECOVERY_BDI.has(a.bdi) : null,
      drawdown52w: range && lastAdj ? lastAdj.adjClose / range.high - 1 : null,
      highDate: range?.highDate ?? null,
      newLowLast5: range ? last5.includes(range.lowDate) : null,
      benchmarkSinceHigh: benchSinceHigh,
      yearsWithProventos: yearsInWindow(
        a.kind === "fii" ? null : (cashYears.get(issuerCode(t)) ?? null),
        cash.map((e) => Number(e.dataCom.slice(0, 4))),
        thisYear,
      ),
      monthsPaid12:
        known && a.kind === "fii"
          ? monthsWithCash(
              cash.map((e) => e.exDate),
              sessionDate,
            )
          : null,
      lastVsAverage: known && a.kind === "fii" ? lastVsAverage(cash, sessionDate) : null,
      // Proventos with ex-date in the last 12 months ÷ today's price, each
      // amount brought to today's share basis (a bonus or split in between).
      dividendYield12m:
        known && close > 0
          ? cash
              .filter((e) => e.exDate > yearAgo && e.exDate <= sessionDate)
              .reduce(
                (sum, e) =>
                  sum +
                  e.amount /
                    ev
                      .filter((s) => s.kind !== "cash" && s.exDate > e.exDate)
                      .reduce((f, s) => f * ("ratio" in s ? s.ratio : 1), 1),
                0,
              ) / close
          : null,
      return1d: r(previousTradingDay(sessionDate)),
      return1w: r(addDays(sessionDate, -7)),
      return1m: r(addDays(sessionDate, -30)),
      return3m: r(addDays(sessionDate, -91)),
      return6m: r(addDays(sessionDate, -182)),
      returnYtd: r(yearEnd),
      return12m: r(yearAgo),
      beta2y: adj.length && bench.length ? betaOf(adj, bench, addDays(sessionDate, -730)) : null,
      rsi14: adj.length ? rsiWilder(adj.slice(-150).map((b) => b.adjClose)) : null,
      // Null when the history does not reach two years back.
      return24m:
        adj.length && adj[0]!.date <= addDays(sessionDate, -730)
          ? r(addDays(sessionDate, -730))
          : null,
    };
    results.push({
      ...evaluateDip(m, sessionDate),
      name: a.name?.trim() ?? "",
      held: held.has(t),
      dyByYear: [],
      avgCash5,
      bazinCeiling: m.bazinCeiling,
    });
  }

  // Greenblatt's magic formula over every examined stock (informative column).
  const magic = magicFormulaRanks(
    results
      .filter((x) => x.metrics.kind !== "fii")
      .map((x) => ({
        ticker: x.metrics.ticker,
        evEbit: x.metrics.fund?.evEbit ?? null,
        roe: x.metrics.fund?.roe ?? null,
      })),
  );
  for (const x of results) {
    x.magicRank = magic.get(x.metrics.ticker) ?? null;
    x.magicOf = magic.size;
  }

  const hits = results.filter((x) => x.passes).sort((x, y) => y.score - x.score);
  const heldOthers = results
    .filter((x) => !x.passes && x.held)
    .sort((x, y) => x.metrics.ticker.localeCompare(y.metrics.ticker));
  // Everything else examined, for "Por que não está na lista?".
  const others = results
    .filter((x) => !x.passes && !x.held)
    .sort((x, y) => x.metrics.ticker.localeCompare(y.metrics.ticker));
  // Yearly DY for every row (the list, holdings and the rest examined).
  const dyYears = [4, 3, 2, 1, 0].map((k) => thisYear - k);
  const shown = [...hits, ...heldOthers, ...others];
  const histories = await getCashHistories(db, [
    ...new Set(shown.map((x) => issuerCode(x.metrics.ticker))),
  ]);
  for (const x of shown) {
    const t = x.metrics.ticker;
    const asset = byTicker.get(t)!;
    // Splits, reverse splits and bonuses of this ticker, to bring old per-share
    // amounts and prices to today's share basis.
    const shareEvents = ((events.get(t) ?? []) as CorporateEvent[]).filter(
      (e): e is Extract<CorporateEvent, { kind: "split" | "reverse_split" | "bonus" }> =>
        e.kind !== "cash",
    );
    const yearEnd = (i: number) =>
      i === dyYears.length - 1
        ? { date: sessionDate, close: x.metrics.close }
        : (yearEndClose.get(`${t}|${dyYears[i]}`) ?? null);
    if (asset.kind === "fii") {
      // FIIs: only the ~12 months the B3 supplement keeps; this year only.
      const ev = ((events.get(t) ?? []) as CorporateEvent[]).filter(
        (e): e is Extract<CorporateEvent, { kind: "cash" }> => e.kind === "cash",
      );
      const ytd = ev
        .filter((e) => e.dataCom.startsWith(String(thisYear)))
        .reduce((sum, e) => sum + e.amount, 0);
      x.dyByYear = dyYears.map((_, i) =>
        i === dyYears.length - 1 && fetched.has(issuerCode(t)) && x.metrics.close > 0
          ? ytd / x.metrics.close
          : null,
      );
      continue;
    }
    const cashEvents = ownClassCash(histories.get(issuerCode(t)), asset.spec);
    if (cashEvents) {
      const r = historyYields({
        cash: cashEvents,
        shareEvents,
        years: dyYears,
        yearEnds: dyYears.map((_, i) => yearEnd(i)),
        close: x.metrics.close,
        asOf: sessionDate,
      });
      x.avgCash5 = r.avgCash5;
      x.bazinCeiling = r.avgCash5 / BAZIN_YIELD;
      x.dyByYear = r.dyByYear;
    } else {
      x.dyByYear = dyYears.map(() => null);
    }
  }

  const funnel = (["stock", "fii"] as const).map((group) => {
    const mine = results.filter((x) =>
      group === "fii" ? x.metrics.kind === "fii" : x.metrics.kind !== "fii",
    );
    const ids = [...new Set(mine.flatMap((x) => [...x.failedIds, ...x.missingIds]))];
    return {
      kind: group,
      examined: mine.length,
      byRule: ids
        .map((id) => ({
          id,
          failed: mine.filter((x) => x.failedIds.includes(id)).length,
          missing: mine.filter((x) => x.missingIds.includes(id)).length,
        }))
        .sort((a, b) => b.failed + b.missing - (a.failed + a.missing)),
    };
  });
  // Peers for the multiples and health figures: CVM sector and the whole market
  // (one entry per company, so PETR3 and PETR4 count once).
  const sectors = (await getSetting<CvmSectors>(db, "cvm_sectors"))?.byCvm ?? {};
  const seen = new Set<string>();
  const companies: Parameters<typeof benchmarks>[0][number][] = [];
  for (const x of results) {
    const cvm = cvmOf(x.metrics.ticker);
    x.sector = cvm ? (sectors[cvm] ?? null) : null;
    const f = x.metrics.fund;
    if (x.metrics.kind === "fii" || !f || !cvm || seen.has(cvm)) continue;
    seen.add(cvm);
    companies.push({
      sector: x.sector,
      values: {
        pl: f.pl,
        pvp: f.pvp,
        evEbitda: f.evEbitda,
        evEbit: f.evEbit,
        netDebtEbitda: f.netDebtEbitda,
        roe: f.roe,
        netMargin: f.netMargin,
      },
    });
  }
  const peers = benchmarks(companies);

  // The stocks on the list, for the weekly search of analysts' target prices.
  await setSetting(db, "dip_hits", {
    date: sessionDate,
    tickers: hits
      .filter((x) => x.metrics.kind !== "fii")
      .slice(0, 30)
      .map((x) => x.metrics.ticker),
  });

  return {
    sessionDate,
    hits,
    heldOthers,
    examined: tickers.length,
    dyYears,
    funnel,
    benchmarks: peers,
    others,
  };
}

/** Bump when the screen's output changes shape or rules, to drop cached copies. */
const SCREEN_VERSION = 4;

/**
 * The screen for a session, computed once and kept in the database: the
 * daily email, Oportunidades and the Painel all read the same copy, and the
 * pages load faster. New data (proventos history, CVM filings) clears it.
 */
export async function cachedDipScreen(db: Db, sessionDate: string): Promise<DipScreen> {
  const c = await getSetting<{ session: string; version: number; json: string }>(db, "dip_screen");
  if (c && c.session === sessionDate && c.version === SCREEN_VERSION)
    return JSON.parse(c.json) as DipScreen;
  const s = await runDipScreen(db, sessionDate);
  await setSetting(db, "dip_screen", {
    session: sessionDate,
    version: SCREEN_VERSION,
    json: JSON.stringify(s),
  });
  return s;
}

/** Drop the cached screen (after loading data that changes it). */
export async function invalidateDipScreen(db: Db) {
  await setSetting(db, "dip_screen", null);
}

/** The list for the daily email: the 10 best, in the digest's format. */
export async function dipScreenForDigest(db: Db, sessionDate: string): Promise<ScreenResult> {
  const s = await cachedDipScreen(db, sessionDate);
  const pct = (v: number) => `${(v * 100).toFixed(1).replace(".", ",")}%`;
  return {
    ruleSetName: "comprar na queda",
    provisional: false,
    ruleLabels: [],
    hits: s.hits.slice(0, 10).map((x) => ({
      ticker: x.metrics.ticker,
      kind: x.metrics.kind,
      close: x.metrics.close,
      score: x.score,
      reasons: [
        ...(x.metrics.drawdown52w !== null
          ? [`${pct(x.metrics.drawdown52w)} da máxima de 52 semanas`]
          : []),
        ...(x.metrics.dividendYield12m !== null
          ? [`DY 12m ${pct(x.metrics.dividendYield12m)}`]
          : []),
        ...(x.metrics.bazinCeiling !== null && x.metrics.close > 0
          ? [`${pct(1 - x.metrics.close / x.metrics.bazinCeiling)} abaixo do teto de Bazin`]
          : []),
        ...(x.specificFall ? ["caiu bem mais que o BOVA11"] : []),
        ...(x.held ? ["já na carteira"] : []),
      ],
    })),
    skipped: 0,
    excludedHeld: 0,
  };
}

/**
 * Bazin ceiling and Graham fair price for a few stocks (the owner's
 * holdings), whatever their liquidity: the same sources and rules as the
 * Oportunidades screen, without the rest of it.
 */
export async function stockValuations(
  db: Db,
  sessionDate: string,
  items: readonly { ticker: string; close: number }[],
): Promise<Map<string, { bazin: number | null; graham: number | null }>> {
  const out = new Map<string, { bazin: number | null; graham: number | null }>();
  if (items.length === 0) return out;
  const tickers = items.map((i) => i.ticker);
  const assets = new Map(
    (
      await db
        .collection<AssetDoc>(COLLECTIONS.assets)
        .find({ _id: { $in: tickers } })
        .toArray()
    ).map((a) => [a._id, a]),
  );
  const histories = await getCashHistories(db, [...new Set(tickers.map(issuerCode))]);
  const events = await eventsForTickers(db, tickers);
  const thisYear = Number(sessionDate.slice(0, 4));
  const decBars = (
    await Promise.all(
      [5, 4, 3, 2, 1].map((k) =>
        getBars(db, `${thisYear - k}-12-10`, `${thisYear - k}-12-31`, tickers),
      ),
    )
  ).flat();
  const yearEndClose = new Map<string, number>();
  const yearEndDate = new Map<string, string>();
  for (const b of decBars) {
    const k = `${b.ticker}|${b.date.slice(0, 4)}`;
    if (!yearEndDate.has(k) || b.date > yearEndDate.get(k)!) {
      yearEndDate.set(k, b.date);
      yearEndClose.set(k, b.close);
    }
  }
  const cvmOf = (t: string) => histories.get(issuerCode(t))?.codeCVM ?? null;
  const filings = await loadFilings(db, [
    ...new Set(tickers.map(cvmOf).filter((c): c is string => Boolean(c))),
  ]);
  for (const { ticker: t, close } of items) {
    const a = assets.get(t);
    if (!a || a.kind === "fii" || close <= 0) continue;
    const longCash = ownClassCash(histories.get(issuerCode(t)), a.spec);
    const avgCash5 = longCash
      ? historyYields({
          cash: longCash,
          shareEvents: ((events.get(t) ?? []) as CorporateEvent[]).filter(
            (e): e is Extract<CorporateEvent, { kind: "split" | "reverse_split" | "bonus" }> =>
              e.kind !== "cash",
          ),
          years: [],
          yearEnds: [],
          close,
          asOf: sessionDate,
        }).avgCash5
      : null;
    const cvm = cvmOf(t);
    const f = cvm ? summarize(filings.get(cvm) ?? []) : null;
    const graham = f
      ? valuation(
          f,
          close,
          f.annual.map((y) => yearEndClose.get(`${t}|${y.year}`) ?? null),
        ).graham
      : null;
    out.set(t, {
      bazin: avgCash5 === null || avgCash5 <= 0 ? null : avgCash5 / BAZIN_YIELD,
      graham,
    });
  }
  return out;
}

/**
 * Backtest: buying Brazilian stocks after market panics, with public data
 * only — B3 COTAHIST yearly files (prices), B3 listed-company endpoints
 * (cash dividends, share events) and BCB SGS 12 (CDI). Prints aggregate
 * tables; nothing about the owner.
 *
 * Panic = BOVA11 (Ibovespa ETF) falling X% below its 52-week high (X = 10,
 * 15, 20, 25, 30), re-armed once it recovers half the threshold, plus single
 * sessions of −5% or worse. On each trigger, equal-weight groups of liquid
 * stocks (R$ 10 mi/day) are "bought" at that close and measured 3, 6 and 12
 * months later (total return: prices adjusted for dividends and splits),
 * against BOVA11 and the CDI.
 */
import { adjustSeries, type CorporateAction } from "../src/core/adjust";
import { addDays, nextTradingDay } from "../src/core/calendar";
import { issuerCode, type CorporateEvent } from "../src/core/corporate-events";
import { betaOf } from "../src/core/stats";
import { parseYear } from "../src/server/b3";
import { fetchSupplement } from "../src/server/b3-events";
import { fetchCashHistory, fetchCompany } from "../src/server/b3-history";
import { fetchCdi } from "../src/server/bcb";
import { ownClassCash } from "../src/server/opportunities";

const FIRST_YEAR = 2008;
const LAST_YEAR = 2026;
const LIQUIDITY = 10_000_000;
const LEVELS = [-0.1, -0.15, -0.2, -0.25, -0.3];

interface Series {
  isin: string;
  ticker: string;
  spec: string;
  kind: string;
  dates: string[];
  close: number[];
  vol: number[];
}

const pct = (v: number | null | undefined, d = 1) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Index of the last date ≤ d (binary search), or -1. */
function lastIdx(dates: readonly string[], d: string): number {
  let lo = 0;
  let hi = dates.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid]! <= d) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

async function pool<T, R>(items: readonly T[], n: number, f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i]!);
      }
    }),
  );
  return out;
}

/** Splits not in B3's list: a jump to ~k× or ~1/k× the previous close in one session. */
function guessSplits(s: Series, known: readonly string[]): CorporateAction[] {
  const out: CorporateAction[] = [];
  const ks = [2, 3, 4, 5, 8, 10, 20, 25, 50, 100];
  for (let i = 1; i < s.close.length; i++) {
    const r = s.close[i]! / s.close[i - 1]!;
    if (r > 0.6 && r < 1.7) continue;
    const date = s.dates[i]!;
    if (known.some((k) => Math.abs(Date.parse(k) - Date.parse(date)) < 8 * 86_400_000)) continue;
    for (const k of ks) {
      if (Math.abs(r * k - 1) < 0.08) out.push({ exDate: date, kind: "split", ratio: k });
      else if (Math.abs(r / k - 1) < 0.08) out.push({ exDate: date, kind: "split", ratio: 1 / k });
    }
  }
  return out;
}

async function main() {
  const t0 = Date.now();
  const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);

  // 1. Prices: stocks and units by ISIN (tickers change, ISINs stay), plus BOVA11.
  //    Three years at a time, merged in date order.
  interface Row0 {
    isin: string;
    ticker: string;
    spec: string;
    kind: string;
    date: string;
    close: number;
    vol: number;
  }
  const years = Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (_, k) => FIRST_YEAR + k);
  const perYear = await pool(years, 3, async (y) => {
    let r = await parseYear(y, { timeoutMs: 900_000 });
    for (let attempt = 2; r.status === "error" && attempt <= 4; attempt++) {
      log(`${y}: ${r.message}, retrying (${attempt})`);
      await new Promise((ok) => setTimeout(ok, 5_000 * attempt));
      r = await parseYear(y, { timeoutMs: 900_000 });
    }
    if (r.status !== "ok") {
      log(`${y}: ${r.status} ${"message" in r ? r.message : ""}`);
      return [] as Row0[];
    }
    const rows: Row0[] = [];
    for (const q of r.result.quotes) {
      if (!(q.close > 0)) continue;
      if (q.ticker !== "BOVA11" && q.kind !== "stock" && q.kind !== "unit") continue;
      rows.push({
        isin: q.isin,
        ticker: q.ticker,
        spec: q.specification,
        kind: q.kind,
        date: q.date,
        close: q.close,
        vol: q.volume,
      });
    }
    log(`${y}: ${rows.length} rows`);
    return rows;
  });
  const byIsin = new Map<string, Series>();
  const bova: { date: string; close: number }[] = [];
  for (const rows of perYear) {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    for (const q of rows) {
      if (q.ticker === "BOVA11") {
        bova.push({ date: q.date, close: q.close });
        continue;
      }
      let s = byIsin.get(q.isin);
      if (!s) {
        s = {
          isin: q.isin,
          ticker: q.ticker,
          spec: q.spec,
          kind: q.kind,
          dates: [],
          close: [],
          vol: [],
        };
        byIsin.set(q.isin, s);
      }
      if (s.dates.length && s.dates.at(-1)! >= q.date) continue;
      s.ticker = q.ticker;
      s.spec = q.spec;
      s.dates.push(q.date);
      s.close.push(q.close);
      s.vol.push(q.vol);
    }
  }
  perYear.length = 0;
  log(`${byIsin.size} stock/unit ISINs`);
  bova.sort((a, b) => a.date.localeCompare(b.date));
  const bovaSeries: Series = {
    isin: "BOVA11",
    ticker: "BOVA11",
    spec: "",
    kind: "etf",
    dates: bova.map((b) => b.date),
    close: bova.map((b) => b.close),
    vol: [],
  };
  const idx = adjustSeries(bova, guessSplits(bovaSeries, []));
  const cal = idx.map((b) => b.date);
  const lvl = idx.map((b) => b.adjClose);
  log(`BOVA11: ${cal.length} sessions, ${cal[0]} → ${cal.at(-1)}`);

  // 2. CDI (SGS 12), in 5-year chunks (SGS caps long daily ranges).
  const cdi: { date: string; value: number }[] = [];
  for (let y = FIRST_YEAR; y <= LAST_YEAR; y += 5) {
    const part = await fetchCdi(`${y}-01-01`, `${Math.min(y + 4, LAST_YEAR)}-12-31`);
    cdi.push(...part);
  }
  cdi.sort((a, b) => a.date.localeCompare(b.date));
  const cdiDates = cdi.map((c) => c.date);
  const cdiAcc: number[] = [];
  let acc = 1;
  for (const c of cdi) cdiAcc.push((acc *= 1 + c.value / 100));
  const cdiAt = (d: string) => {
    const i = lastIdx(cdiDates, d);
    return i < 0 ? 1 : cdiAcc[i]!;
  };
  log(`CDI: ${cdi.length} days`);

  // 3. Panic triggers on BOVA11.
  const dd52 = lvl.map((v, i) => {
    const from = addDays(cal[i]!, -365);
    let hi = v;
    for (let j = i; j >= 0 && cal[j]! >= from; j--) hi = Math.max(hi, lvl[j]!);
    return v / hi - 1;
  });
  const startAt = cal.findIndex((d) => d >= addDays(cal[0]!, 365));
  interface Trigger {
    kind: string;
    i: number;
    date: string;
  }
  const triggers: Trigger[] = [];
  for (const L of LEVELS) {
    let armed = true;
    for (let i = startAt; i < cal.length; i++) {
      if (armed && dd52[i]! <= L) {
        triggers.push({ kind: `queda ${Math.round(-L * 100)}%`, i, date: cal[i]! });
        armed = false;
      } else if (!armed && dd52[i]! >= L / 2) armed = true;
    }
  }
  let lastCrash = -1_000;
  for (let i = Math.max(1, startAt); i < cal.length; i++) {
    if (lvl[i]! / lvl[i - 1]! - 1 <= -0.05 && i - lastCrash > 63) {
      triggers.push({ kind: "dia −5%", i, date: cal[i]! });
      lastCrash = i;
    }
  }
  for (const k of [...new Set(triggers.map((t) => t.kind))])
    log(
      `${k}: ${triggers
        .filter((t) => t.kind === k)
        .map((t) => t.date)
        .join(", ")}`,
    );

  // 4. Dates to evaluate: each trigger, one month after it, and the −20% and
  //    −30% steps inside each −10% episode (buying in thirds).
  const WAIT = 21; // sessions ≈ 1 month
  const steps = new Map<number, number[]>(); // −10% trigger index → [i, i20 | -1, i30 | -1]
  for (const t of triggers.filter((x) => x.kind === "queda 10%")) {
    const end = t.i + 252;
    const st = [t.i];
    for (const L of [-0.2, -0.3]) {
      let k = -1;
      for (let i = t.i + 1; i < Math.min(end, cal.length); i++)
        if (dd52[i]! <= L) {
          k = i;
          break;
        }
      st.push(k);
    }
    steps.set(t.i, st);
  }
  const evalIdx = new Set<number>();
  for (const t of triggers) {
    evalIdx.add(t.i);
    if (t.i + WAIT < cal.length) evalIdx.add(t.i + WAIT);
  }
  for (const st of steps.values()) st.filter((k) => k >= 0).forEach((k) => evalIdx.add(k));

  const all = [...byIsin.values()];
  const liquidAt = new Map<number, Series[]>();
  const needed = new Set<Series>();
  for (const i of evalIdx) {
    const date = cal[i]!;
    const list = all.filter((s) => {
      const j = lastIdx(s.dates, date);
      if (j < 250 || s.dates[j]! < addDays(date, -5)) return false;
      return mean(s.vol.slice(Math.max(0, j - 19), j + 1)) >= LIQUIDITY;
    });
    liquidAt.set(i, list);
    list.forEach((x) => needed.add(x));
  }
  const codes = [...new Set([...needed].map((x) => issuerCode(x.ticker)))].sort();
  log(`dates evaluated: ${evalIdx.size}; liquid ISINs: ${needed.size}; issuers: ${codes.length}`);

  // 5. Events: share events (supplement, full history) and cash (long list).
  const shareEv = new Map<string, CorporateEvent[]>();
  const cashHist = new Map<string, { d: string; t: string; v: number }[]>();
  let okCash = 0;
  let okShare = 0;
  let found = 0;
  await pool(codes, 4, async (code) => {
    try {
      const sup = await fetchSupplement(code, "company");
      if (sup.status === "ok") {
        shareEv.set(
          code,
          sup.events.filter((e) => e.kind !== "cash"),
        );
        okShare++;
      }
    } catch {
      /* price-only for this issuer */
    }
    try {
      const c = await fetchCompany(code);
      if (c) {
        found++;
        const h = await fetchCashHistory(c.tradingName, FIRST_YEAR - 6);
        cashHist.set(code, h.events);
        if (h.events.length) okCash++;
      }
    } catch {
      /* price-only for this issuer */
    }
  });
  log(
    `events: ${found}/${codes.length} issuers still listed at B3; share lists for ${okShare}, cash payments for ${okCash}`,
  );

  // 6. Total-return series per liquid ISIN.
  interface Adj {
    s: Series;
    adj: number[];
    cash: { d: string; v: number }[];
  }
  const adjOf = new Map<string, Adj>();
  let noCash = 0;
  let guessed = 0;
  for (const x of needed) {
    const code = issuerCode(x.ticker);
    const share = (shareEv.get(code) ?? []).filter(
      (e): e is Extract<CorporateEvent, { kind: "split" | "reverse_split" | "bonus" }> =>
        e.kind !== "cash" && e.isin === x.isin,
    );
    const cash = ownClassCash({ cashEvents: cashHist.get(code) }, x.spec) ?? [];
    if (!cash.length) noCash++;
    // B3's share-event list is complete when present; guess only without it.
    const g = shareEv.has(code) ? [] : guessSplits(x, []);
    guessed += g.length;
    const actions: CorporateAction[] = [
      ...share.map((e) => ({ exDate: e.exDate, kind: "split" as const, ratio: e.ratio })),
      ...g,
      ...cash.map((e) => ({
        exDate: nextTradingDay(e.d),
        kind: "cash" as const,
        amountPerUnit: e.v,
      })),
    ];
    const bars = x.dates.map((date, k) => ({ date, close: x.close[k]! }));
    let adj: number[];
    try {
      adj = adjustSeries(bars, actions).map((b) => b.adjClose);
    } catch {
      adj = adjustSeries(
        bars,
        actions.filter((a) => a.kind === "split"),
      ).map((b) => b.adjClose);
    }
    adjOf.set(x.isin, { s: x, adj, cash: cash.map((e) => ({ d: e.d, v: e.v })) });
  }
  log(`adjusted ${adjOf.size} series (${noCash} price-only, ${guessed} splits guessed from jumps)`);

  // 7. Features and groups at a date.
  interface Feat {
    a: Adj;
    j: number;
    dd: number;
    newLow5: boolean;
    paid: number;
    dy12: number;
    beta: number | null;
    vol20: number;
  }
  const retTo = (f: Feat, date: string) => {
    const k = lastIdx(f.a.s.dates, date);
    return k < f.j ? null : Math.min(f.a.adj[k]! / f.a.adj[f.j]! - 1, 3);
  };
  /** A session moving more than 2× or below 0.4× is a data error (e.g. a split B3 does not list). */
  const clean = (a: Adj, from: number, to: number) => {
    for (let k = Math.max(1, from); k <= Math.min(to, a.adj.length - 1); k++) {
      const r = a.adj[k]! / a.adj[k - 1]!;
      if (!(r < 2 && r > 0.4)) return false;
    }
    return true;
  };
  let dropped = 0;
  type Group =
    | "todas"
    | "qualidade"
    | "qualidade_dy5"
    | "qual_caiu_com_mercado"
    | "qual_caiu_mais"
    | "nossa_regra"
    | "mais_castigadas"
    | "beta_alto";
  const GROUPS: Group[] = [
    "todas",
    "qualidade",
    "qualidade_dy5",
    "qual_caiu_com_mercado",
    "qual_caiu_mais",
    "nossa_regra",
    "mais_castigadas",
    "beta_alto",
  ];
  const groupsMemo = new Map<number, Record<Group, Feat[]>>();
  const groupsAt = (i: number): Record<Group, Feat[]> => {
    const hit = groupsMemo.get(i);
    if (hit) return hit;
    const date = cal[i]!;
    const bench = cal
      .slice(0, i + 1)
      .map((d, k) => ({ date: d, adjClose: lvl[k]! }))
      .slice(-700);
    const feats: Feat[] = [];
    for (const x of liquidAt.get(i) ?? []) {
      const a = adjOf.get(x.isin);
      if (!a) continue;
      const j = lastIdx(x.dates, date);
      if (!clean(a, j - 260, j + 260)) {
        dropped++;
        continue;
      }
      const from52 = addDays(date, -365);
      let hi = 0;
      let lo = Infinity;
      let loDate = "";
      for (let k = j; k >= 0 && x.dates[k]! >= from52; k--) {
        hi = Math.max(hi, a.adj[k]!);
        if (a.adj[k]! < lo) {
          lo = a.adj[k]!;
          loDate = x.dates[k]!;
        }
      }
      const y = Number(date.slice(0, 4));
      const paid = new Set(
        a.cash.map((c) => Number(c.d.slice(0, 4))).filter((v) => v >= y - 5 && v <= y - 1),
      ).size;
      const dy12 =
        a.cash
          .filter((c) => c.d > addDays(date, -365) && c.d <= date)
          .reduce((z, c) => z + c.v, 0) / x.close[j]!;
      const sub = x.dates
        .slice(Math.max(0, j - 600), j + 1)
        .map((d, k) => ({ date: d, adjClose: a.adj[Math.max(0, j - 600) + k]! }));
      feats.push({
        a,
        j,
        dd: a.adj[j]! / hi - 1,
        newLow5: x.dates.slice(Math.max(0, j - 4), j + 1).includes(loDate),
        paid,
        dy12,
        beta: betaOf(sub, bench, addDays(date, -730)),
        vol20: mean(x.vol.slice(Math.max(0, j - 19), j + 1)),
      });
    }
    const top60 = new Set(
      [...feats]
        .sort((p, q) => q.vol20 - p.vol20)
        .slice(0, 60)
        .map((f) => f.a.s.isin),
    );
    const idxDd = dd52[i]!;
    const qual = feats.filter(
      (f) => top60.has(f.a.s.isin) && f.beta !== null && f.beta <= 1.0 && f.paid >= 4,
    );
    const out: Record<Group, Feat[]> = {
      todas: feats,
      qualidade: qual,
      qualidade_dy5: qual.filter((f) => f.dy12 >= 0.05),
      qual_caiu_com_mercado: qual.filter((f) => f.dd >= idxDd - 0.1),
      qual_caiu_mais: qual.filter((f) => f.dd < idxDd - 0.1),
      nossa_regra: feats.filter((f) => f.dd <= -0.2 && !f.newLow5 && f.paid >= 4 && f.dy12 >= 0.05),
      mais_castigadas: [...feats].sort((p, q) => p.dd - q.dd).slice(0, 20),
      beta_alto: feats.filter((f) => f.beta !== null && f.beta >= 1.3),
    };
    groupsMemo.set(i, out);
    return out;
  };
  /** Equal-weight return of a group bought at cal[i], valued at `date`. */
  const groupRet = (fs: Feat[], date: string) => {
    const xs = fs
      .map((f) => retTo(f, date))
      .filter((v): v is number => v !== null && Number.isFinite(v));
    return xs.length ? mean(xs) : null;
  };
  const idxRet = (i: number, k: number) => (k < cal.length ? lvl[k]! / lvl[i]! - 1 : null);
  const cdiRet = (i: number, k: number) =>
    k < cal.length ? cdiAt(cal[k]!) / cdiAt(cal[i]!) - 1 : null;

  // 8. Reports per trigger kind.
  const cols = ["bova11", "cdi", ...GROUPS] as const;
  type Col = (typeof cols)[number];
  const value = (i: number, c: Col, h: number): number | null => {
    const k = i + h;
    if (k >= cal.length) return null;
    if (c === "bova11") return idxRet(i, k);
    if (c === "cdi") return cdiRet(i, k);
    return groupRet(groupsAt(i)[c], cal[k]!);
  };
  for (const kind of [...new Set(triggers.map((t) => t.kind))]) {
    const ts = triggers.filter((t) => t.kind === kind);
    console.log(`\n=== ${kind}: ${ts.length} episódios ===`);
    console.log(
      [
        "data",
        "ibov_dd52",
        "ibov_caiu_mais_6m",
        ...cols.map((c) => `${c}_12m`),
        "n_qual",
        "n_regra",
        "ibov_ate_hoje",
      ].join(" | "),
    );
    for (const t of ts) {
      const g = groupsAt(t.i);
      console.log(
        [
          t.date,
          pct(dd52[t.i]),
          pct(Math.min(...lvl.slice(t.i, t.i + 127)) / lvl[t.i]! - 1),
          ...cols.map((c) => pct(value(t.i, c, 252))),
          g.qualidade.length,
          g.nossa_regra.length,
          pct(idxRet(t.i, cal.length - 1)),
        ].join(" | "),
      );
    }
    for (const [h, name] of [
      [126, "6m"],
      [252, "12m"],
    ] as const) {
      const done = ts.filter((t) => t.i + h < cal.length);
      if (!done.length) continue;
      console.log(
        `-- ${name} (${done.length} episódios completos): média | mediana | pior | melhor | % bate CDI | % bate BOVA11`,
      );
      for (const c of cols) {
        const pairs = done.map((t) => ({
          v: value(t.i, c, h),
          cdi: value(t.i, "cdi", h)!,
          idx: value(t.i, "bova11", h)!,
        }));
        const xs = pairs.map((p) => p.v).filter((v): v is number => v !== null);
        const beatCdi = pairs.filter((p) => p.v !== null && p.v > p.cdi).length / done.length;
        const beatIdx = pairs.filter((p) => p.v !== null && p.v > p.idx).length / done.length;
        console.log(
          `   ${c.padEnd(22)} ${pct(mean(xs))} | ${pct(median(xs))} | ${pct(Math.min(...xs))} | ${pct(Math.max(...xs))} | ${pct(beatCdi, 0)} | ${pct(beatIdx, 0)}`,
        );
      }
    }
    // Waiting one month after the trigger.
    const w = ts.filter((t) => t.i + WAIT + 252 < cal.length);
    if (w.length) {
      const now = w.map((t) => ({
        b: value(t.i, "bova11", 252)!,
        q: value(t.i, "qualidade", 252),
      }));
      const later = w.map((t) => ({
        b: value(t.i + WAIT, "bova11", 252)!,
        q: value(t.i + WAIT, "qualidade", 252),
      }));
      const m = (xs: (number | null)[]) => mean(xs.filter((v): v is number => v !== null));
      console.log(
        `-- esperar 1 mês após o gatilho (${w.length} episódios), retorno 12m: BOVA11 ${pct(m(now.map((x) => x.b)))} → ${pct(m(later.map((x) => x.b)))}; qualidade ${pct(m(now.map((x) => x.q)))} → ${pct(m(later.map((x) => x.q)))}`,
      );
    }
  }

  // 9. Buying in thirds (−10%, −20%, −30%) vs all at −10%, value 12 months after the first buy.
  console.log("\n=== Compra em 3 etapas (−10%, −20%, −30%) × tudo a −10%, 12 meses depois ===");
  console.log(
    "data | etapas usadas | BOVA11 tudo | BOVA11 etapas | qualidade tudo | qualidade etapas | CDI",
  );
  const agg = {
    bt: [] as number[],
    be: [] as number[],
    qt: [] as number[],
    qe: [] as number[],
    cdi: [] as number[],
  };
  for (const [i0, st] of steps) {
    const end = i0 + 252;
    if (end >= cal.length) continue;
    const endDate = cal[end]!;
    let be = 0;
    let qe = 0;
    for (const k of st) {
      if (k < 0) {
        be += (1 / 3) * (cdiAt(endDate) / cdiAt(cal[i0]!));
        qe += (1 / 3) * (cdiAt(endDate) / cdiAt(cal[i0]!));
        continue;
      }
      const waited = cdiAt(cal[k]!) / cdiAt(cal[i0]!);
      be += (1 / 3) * waited * (lvl[end]! / lvl[k]!);
      const q = groupRet(groupsAt(k).qualidade, endDate);
      qe += (1 / 3) * waited * (1 + (q ?? lvl[end]! / lvl[k]! - 1));
    }
    const bt = lvl[end]! / lvl[i0]! - 1;
    const qt = groupRet(groupsAt(i0).qualidade, endDate);
    const c = cdiAt(endDate) / cdiAt(cal[i0]!) - 1;
    agg.bt.push(bt);
    agg.be.push(be - 1);
    if (qt !== null) agg.qt.push(qt);
    agg.qe.push(qe - 1);
    agg.cdi.push(c);
    console.log(
      [
        cal[i0],
        st.filter((k) => k >= 0).length,
        pct(bt),
        pct(be - 1),
        pct(qt),
        pct(qe - 1),
        pct(c),
      ].join(" | "),
    );
  }
  console.log(
    `média | ${pct(mean(agg.bt))} | ${pct(mean(agg.be))} | ${pct(mean(agg.qt))} | ${pct(mean(agg.qe))} | ${pct(mean(agg.cdi))}`,
  );

  console.log(`\n(stock windows dropped as data errors: ${dropped})`);

  // 10. Who was in the "qualidade" group on crash days (public tickers).
  console.log("\n=== Grupo qualidade nos dias de −5% ===");
  for (const t of triggers.filter((x) => x.kind === "dia −5%")) {
    const q = groupsAt(t.i).qualidade;
    console.log(`${t.date} (${q.length}): ${q.map((f) => f.a.s.ticker).join(", ")}`);
  }
  log("done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

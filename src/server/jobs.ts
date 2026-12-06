import type { Db } from "mongodb";
import { isComplete, type AssetKind } from "@/core/cotahist";
import {
  addDays,
  isTradingDay,
  previousTradingDay,
  sessionToReport,
  tradingDaysBetween,
} from "@/core/calendar";
import { adjustSeries, periodReturn, rangeOver, type CorporateAction } from "@/core/adjust";
import { cashBetween, issuerCode, type CorporateEvent } from "@/core/corporate-events";
import { computePositions, openPositions, type Transaction } from "@/core/positions";
import { parseTransactionsCsv } from "@/core/seed";
import { buildDailyPosition, type Quote } from "@/core/report";
import { generateInsights } from "@/core/insights";
import type { Candidate } from "@/core/screen";
import { digestSubject, renderDigestText, type Digest } from "@/core/digest";
import { parseDaily, parseYear, type DownloadOptions } from "./b3";
import { fetchSupplement, type IssuerKind } from "./b3-events";
import { ingestCrypto } from "./crypto";
import {
  getCdi,
  loadFixedIncome,
  ensureSchema,
  finishRun,
  getBars,
  getCloses,
  getDigestRecord,
  getRun,
  loadTransactions,
  replaceQuotes,
  saveDigestRecord,
  startRun,
  upsertAssets,
  upsertTransactions,
  COLLECTIONS,
  fetchedIssuers,
  getEventsByIsin,
  getIsins,
  issuersToRefresh,
  saveIssuerEvents,
  type AssetDoc,
} from "./store";
import { sendEmail, type SendEmail } from "./email";
import { valueFixedIncome } from "@/core/fixed-income";
import { dipScreenForDigest } from "./opportunities";

/* ------------------------------------------------------------------ */
/* Ingest                                                              */
/* ------------------------------------------------------------------ */

export type IngestResult =
  | { status: "ok"; date: string; rows: number }
  | { status: "already"; date: string; rows?: number }
  | { status: "not_trading_day"; date: string }
  | { status: "not_published"; date: string }
  | { status: "error"; date: string; message: string };

export async function ingestDay(
  db: Db,
  date: string,
  opts: { force?: boolean; download?: DownloadOptions } = {},
): Promise<IngestResult> {
  if (!isTradingDay(date)) return { status: "not_trading_day", date };
  await ensureSchema(db);

  if (!opts.force) {
    const run = await getRun(db, "day", date);
    if (run?.status === "ok") return { status: "already", date, rows: run.rows };
  }

  await startRun(db, "day", date);
  const dl = await parseDaily(date, opts.download);
  if (dl.status === "not_found") {
    await finishRun(db, "day", date, { status: "not_published" });
    return { status: "not_published", date };
  }
  if (dl.status === "error") {
    await finishRun(db, "day", date, { status: "error", message: dl.message });
    return { status: "error", date, message: dl.message };
  }

  const parsed = dl.result;
  const problem = !isComplete(parsed)
    ? `incomplete file (declared ${parsed.declaredRecords}, seen ${parsed.seenRecords})`
    : parsed.errors.length > 0
      ? `${parsed.errors.length} parse errors`
      : parsed.quotes.some((q) => q.date !== date)
        ? "file contains another date"
        : null;
  if (problem) {
    await finishRun(db, "day", date, { status: "error", message: problem, fileBytes: dl.bytes });
    return { status: "error", date, message: problem };
  }

  const rows = await replaceQuotes(db, parsed.quotes);
  await upsertAssets(db, parsed.quotes);
  await finishRun(db, "day", date, { status: "ok", rows, fileBytes: dl.bytes });
  return { status: "ok", date, rows };
}

/** Load a whole year (backfill). Also marks each trading day as ingested. */
export async function ingestYear(
  db: Db,
  year: number,
  opts: { download?: DownloadOptions } = {},
): Promise<{
  status: "ok" | "not_published" | "error";
  year: number;
  rows?: number;
  days?: number;
  message?: string;
}> {
  await ensureSchema(db);
  const key = String(year);
  await startRun(db, "year", key);

  const dl = await parseYear(year, opts.download);
  if (dl.status !== "ok") {
    const status = dl.status === "not_found" ? "not_published" : "error";
    const message = dl.status === "error" ? dl.message : undefined;
    await finishRun(db, "year", key, { status, message });
    return { status, year, message };
  }

  const parsed = dl.result;
  if (!isComplete(parsed)) {
    const message = `incomplete file (declared ${parsed.declaredRecords}, seen ${parsed.seenRecords})`;
    await finishRun(db, "year", key, { status: "error", message, fileBytes: dl.bytes });
    return { status: "error", year, message };
  }

  const rows = await replaceQuotes(db, parsed.quotes);
  await upsertAssets(db, parsed.quotes);
  const perDay = new Map<string, number>();
  for (const q of parsed.quotes) perDay.set(q.date, (perDay.get(q.date) ?? 0) + 1);
  const days = [...perDay.keys()];
  const now = new Date();
  await db.collection(COLLECTIONS.ingestRuns).bulkWrite(
    days.map((d) => ({
      updateOne: {
        filter: { _id: `day:${d}` } as never,
        update: {
          $set: {
            scope: "day",
            key: d,
            status: "ok",
            rows: perDay.get(d),
            startedAt: now,
            finishedAt: now,
            message: `from yearly ${year}`,
          },
          $setOnInsert: { attempts: 0 },
        },
        upsert: true,
      },
    })),
    { ordered: false },
  );
  await finishRun(db, "year", key, { status: "ok", rows, fileBytes: dl.bytes });
  return { status: "ok", year, rows, days: days.length };
}

/* ------------------------------------------------------------------ */
/* Seed import                                                         */
/* ------------------------------------------------------------------ */

export async function importTransactionsCsv(db: Db, csv: string, source: string) {
  await ensureSchema(db);
  const parsed = parseTransactionsCsv(csv);
  if (parsed.errors.length > 0)
    return { status: "error" as const, ...parsed, inserted: 0, existing: 0 };
  // Validate before writing: the engine throws on impossible sequences.
  computePositions(parsed.transactions);
  const { inserted, existing } = await upsertTransactions(db, parsed.transactions, source);
  return { status: "ok" as const, ...parsed, inserted, existing };
}

/* ------------------------------------------------------------------ */
/* Digest                                                              */
/* ------------------------------------------------------------------ */

const SCREEN_KINDS: readonly AssetKind[] = ["stock", "unit", "fii"];

/* ------------------------------------------------------------------ */
/* Corporate events (proventos, splits)                                */
/* ------------------------------------------------------------------ */

export interface RefreshSummary {
  ok: number;
  empty: number;
  errors: { code: string; message: string }[];
  events: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fetch issuers one at a time, with a pause between requests. */
export async function refreshIssuers(
  db: Db,
  issuers: readonly { code: string; kind: IssuerKind }[],
  opts: { fetchImpl?: typeof fetch; delayMs?: number; deadline?: number } = {},
): Promise<RefreshSummary> {
  await ensureSchema(db);
  const summary: RefreshSummary = { ok: 0, empty: 0, errors: [], events: 0 };
  for (const [i, { code, kind }] of issuers.entries()) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    if (i > 0) await sleep(opts.delayMs ?? 400);
    const r = await fetchSupplement(code, kind, { fetchImpl: opts.fetchImpl });
    if (r.status === "ok") {
      await saveIssuerEvents(db, code, kind, { status: "ok", events: r.events });
      summary.ok++;
      summary.events += r.events.length;
    } else if (r.status === "empty") {
      await saveIssuerEvents(db, code, kind, { status: "empty", events: [] });
      summary.empty++;
    } else {
      await saveIssuerEvents(db, code, kind, { status: "error", message: r.message });
      summary.errors.push({ code, message: r.message });
    }
  }
  return summary;
}

/** Refresh the issuers of the given tickers (e.g. current holdings). */
export async function refreshTickers(
  db: Db,
  tickers: readonly string[],
  opts: { fetchImpl?: typeof fetch; delayMs?: number; deadline?: number } = {},
): Promise<RefreshSummary> {
  const kinds = new Map(
    (
      await db
        .collection<AssetDoc>(COLLECTIONS.assets)
        .find({ _id: { $in: [...tickers] } }, { projection: { kind: 1 } })
        .toArray()
    ).map((a) => [a._id, a.kind]),
  );
  const issuers = new Map<string, IssuerKind>();
  for (const t of tickers) {
    const kind = kinds.get(t);
    if (kind === "etf" || kind === "crypto") continue; // no B3 distributions to fetch
    issuers.set(issuerCode(t), kind === "fii" ? "fund" : "company");
  }
  return refreshIssuers(
    db,
    [...issuers].map(([code, kind]) => ({ code, kind })),
    opts,
  );
}

/** Refresh the next batch of issuers in rotation (never fetched first). */
export async function refreshNextBatch(
  db: Db,
  now: Date,
  limit: number,
  opts: { fetchImpl?: typeof fetch; delayMs?: number; deadline?: number } = {},
): Promise<RefreshSummary & { batch: number }> {
  const since = addDays(now.toISOString().slice(0, 10), -30);
  const batch = await issuersToRefresh(db, since, limit);
  return { ...(await refreshIssuers(db, batch, opts)), batch: batch.length };
}

/** Per-ticker events (via ISIN). */
export async function eventsForTickers(db: Db, tickers: readonly string[]) {
  const isins = await getIsins(db, tickers);
  const byIsin = await getEventsByIsin(db, [...new Set(isins.values())]);
  const out = new Map<string, CorporateEvent[]>();
  for (const t of tickers) {
    const isin = isins.get(t);
    out.set(t, (isin && byIsin.get(isin)) || []);
  }
  return out;
}

/** Splits, reverse splits and bonus shares as position-engine transactions. */
export function shareEventsAsTransactions(
  events: ReadonlyMap<string, readonly CorporateEvent[]>,
  transactions: readonly Transaction[],
  upTo: string,
): Transaction[] {
  const firstTrade = new Map<string, { date: string; account: string; assetClass: string }>();
  for (const t of transactions) {
    const cur = firstTrade.get(t.ticker);
    if (!cur || t.tradeDate < cur.date) {
      firstTrade.set(t.ticker, { date: t.tradeDate, account: t.account, assetClass: t.assetClass });
    }
  }
  const out: Transaction[] = [];
  for (const [ticker, list] of events) {
    const first = firstTrade.get(ticker);
    if (!first) continue;
    for (const e of list) {
      if (e.kind === "cash" || e.exDate <= first.date || e.exDate > upTo) continue;
      out.push({
        account: first.account,
        ticker,
        assetClass: first.assetClass,
        tradeDate: e.exDate,
        type: e.kind,
        quantity: 0,
        unitPrice: 0, // bonus cost basis is not in B3's data; treated as zero
        fees: 0,
        ratio: e.ratio,
        note: `B3: ${e.label}`,
      });
    }
  }
  return out;
}

export function toActions(events: readonly CorporateEvent[]): CorporateAction[] {
  return events.map((e) =>
    e.kind === "cash"
      ? { exDate: e.exDate, kind: "cash" as const, amountPerUnit: e.amount }
      : { exDate: e.exDate, kind: "split" as const, ratio: e.ratio },
  );
}

/* ------------------------------------------------------------------ */
/* Digest                                                              */
/* ------------------------------------------------------------------ */

/** Build the three-section digest for a session from what is in the database. */
export async function buildDigest(db: Db, sessionDate: string): Promise<Digest> {
  const lots = await loadFixedIncome(db);
  const otherAssetsValue = valueFixedIncome(lots, sessionDate, await getCdi(db)).reduce(
    (sum, v) => sum + v.value,
    0,
  );
  const { position, insights } = await buildHoldings(db, sessionDate, { otherAssetsValue });
  // The owner's buy-the-dip rules (approved 06/12/2026); see src/core/dip.ts.
  const screen = await dipScreenForDigest(db, sessionDate);
  return { sessionDate, position, insights, screen };
}

export interface UpcomingDistribution {
  ticker: string;
  exDate: string;
  payDate?: string;
  amountPerUnit: number;
  kind: "dividendo" | "jcp" | "rendimento";
}

/** B3 and crypto holdings on a session: position table, insights and events. */
export interface Receivable {
  ticker: string;
  account: string;
  cashKind: string;
  /** Empty for manual entries copied from the broker. */
  dataCom: string;
  /** "b3" = computed from B3 events and the trade history; "manual" = typed from the broker's screen. */
  source?: "b3" | "manual";
  paymentDate?: string;
  units: number;
  gross: number;
  /** Estimate after the 15% withheld on JCP (some JCP now withhold 17,5%); other proventos are exempt. */
  net: number;
}

export const JCP_WITHHOLDING = 0.15;

export async function buildHoldings(
  db: Db,
  sessionDate: string,
  opts: {
    account?: string;
    /**
     * Proventos paid after this date are not in the account cash figure yet,
     * so they count as receivable. Defaults to the session.
     */
    cashAsOf?: string;
    /** Fixed income + cash of the same scope, so concentration uses the whole portfolio. */
    otherAssetsValue?: number;
  } = {},
) {
  const stored = await loadTransactions(db);
  const tickers = [...new Set(stored.map((t) => t.ticker))];
  const events = await eventsForTickers(db, tickers);
  const transactions = [...stored, ...shareEventsAsTransactions(events, stored, sessionDate)];

  const positions = openPositions(computePositions(transactions, { asOf: sessionDate })).filter(
    (p) => !opts.account || p.account === opts.account,
  );
  const held = [...new Set(positions.map((p) => p.ticker))];
  const prevDate = previousTradingDay(sessionDate);

  const closes = await getCloses(db, held, [sessionDate, prevDate]);
  const today = closes.get(sessionDate)!;
  const prev = closes.get(prevDate)!;

  // Fall back to the latest earlier close for holdings without a price today.
  const quotes = new Map<string, Quote>();
  const missing = held.filter((t) => !today.has(t));
  const fallback = missing.length
    ? await getBars(db, addDays(sessionDate, -30), sessionDate, missing)
    : [];
  for (const t of held) {
    const c = today.get(t);
    if (c !== undefined) quotes.set(t, { date: sessionDate, close: c, prevClose: prev.get(t) });
    else {
      const last = fallback.filter((b) => b.ticker === t).at(-1);
      if (last) quotes.set(t, { date: last.date, close: last.close });
    }
  }

  // Income received: units held at each data-com × value per unit (gross).
  // Those not paid yet (or paid after the cash figure's date) are receivable.
  const incomeReceived = new Map<string, number>();
  /** Proventos with data-com in the last 12 months, per account|ticker. */
  const income12m = new Map<string, number>();
  const yearBack = addDays(sessionDate, -365);
  const receivables: Receivable[] = [];
  const cashAsOf = opts.cashAsOf ?? sessionDate;
  for (const p of positions) {
    let total = 0;
    for (const e of events.get(p.ticker) ?? []) {
      if (
        e.kind !== "cash" ||
        !p.firstBuyDate ||
        e.dataCom < p.firstBuyDate ||
        e.dataCom > sessionDate
      )
        continue;
      const atDataCom = computePositions(transactions, { asOf: e.dataCom }).find(
        (x) => x.ticker === p.ticker && x.account === p.account,
      );
      const units = atDataCom?.quantity ?? 0;
      total += units * e.amount;
      if (e.dataCom > yearBack) {
        const k = `${p.account}|${p.ticker}`;
        income12m.set(k, (income12m.get(k) ?? 0) + units * e.amount);
      }
      const pending = e.paymentDate
        ? e.paymentDate > cashAsOf
        : e.dataCom > addDays(sessionDate, -400); // payment date not set yet
      if (pending && units > 0) {
        const gross = units * e.amount;
        receivables.push({
          ticker: p.ticker,
          account: p.account,
          cashKind: e.cashKind,
          dataCom: e.dataCom,
          paymentDate: e.paymentDate,
          units,
          gross,
          net: e.cashKind === "jcp" ? gross * (1 - JCP_WITHHOLDING) : gross,
        });
      }
    }
    if (total > 0) incomeReceived.set(p.ticker, total);
  }

  const position = buildDailyPosition({ sessionDate, positions, quotes, incomeReceived });

  // 52-week ranges on split- and distribution-adjusted closes.
  const yearBars = await getBars(db, addDays(sessionDate, -365), sessionDate, held);
  const range52w = new Map<string, { low: number; high: number; lowDate: string }>();
  for (const t of held) {
    const series = adjustSeries(
      yearBars.filter((b) => b.ticker === t).map((b) => ({ date: b.date, close: b.close })),
      toActions(events.get(t) ?? []),
    );
    const r = rangeOver(series, addDays(sessionDate, -365), sessionDate);
    if (r && series.length >= 120) range52w.set(t, r);
  }

  const upcomingDistributions = held.flatMap((t) =>
    (events.get(t) ?? [])
      .filter((e) => e.kind === "cash" && e.exDate > sessionDate)
      .map((e) => {
        const c = e as Extract<CorporateEvent, { kind: "cash" }>;
        const kind: "dividendo" | "jcp" | "rendimento" =
          c.cashKind === "jcp" ? "jcp" : c.cashKind === "rendimento" ? "rendimento" : "dividendo";
        return {
          ticker: t,
          exDate: c.exDate,
          payDate: c.paymentDate,
          amountPerUnit: c.amount,
          kind,
        };
      }),
  );

  const insights = generateInsights(position, {
    range52w,
    upcomingDistributions,
    portfolioTotal:
      opts.otherAssetsValue !== undefined
        ? position.total.marketValue + opts.otherAssetsValue
        : undefined,
  });
  return {
    position,
    insights,
    held,
    transactions,
    events,
    upcomingDistributions: upcomingDistributions as UpcomingDistribution[],
    income12m,
    receivables: receivables.sort((a, b) =>
      (a.paymentDate ?? "9").localeCompare(b.paymentDate ?? "9"),
    ),
  };
}

export async function screenCandidates(db: Db, sessionDate: string): Promise<Candidate[]> {
  const bars = await getBars(db, addDays(sessionDate, -100), sessionDate);
  const kinds = new Map(
    (
      await db
        .collection<AssetDoc>(COLLECTIONS.assets)
        .find({ kind: { $in: [...SCREEN_KINDS] } }, { projection: { kind: 1 } })
        .toArray()
    ).map((a) => [a._id, a.kind as AssetKind]),
  );
  const fetched = await fetchedIssuers(db);
  const tickers = [...kinds.keys()].filter((t) => fetched.has(issuerCode(t)));
  const events = await eventsForTickers(db, tickers);

  const start3m = addDays(sessionDate, -91);
  const last20 = new Set(tradingDaysBetween(addDays(sessionDate, -40), sessionDate).slice(-20));

  const byTicker = new Map<string, typeof bars>();
  for (const b of bars) {
    if (!kinds.has(b.ticker)) continue;
    let list = byTicker.get(b.ticker);
    if (!list) byTicker.set(b.ticker, (list = []));
    list.push(b);
  }

  const out: Candidate[] = [];
  for (const [ticker, list] of byTicker) {
    const last = list.at(-1)!;
    if (last.date !== sessionDate) continue;
    const vols = list.filter((b) => last20.has(b.date)).map((b) => b.volume);
    const known = fetched.has(issuerCode(ticker));
    const ev = events.get(ticker) ?? [];
    let return3m: number | undefined;
    let dividendYield12m: number | undefined;
    if (known) {
      // Without event data a split would look like a crash, so only
      // compute returns for issuers whose events are loaded.
      const series = adjustSeries(
        list.map((b) => ({ date: b.date, close: b.close })),
        toActions(ev),
      );
      const r = periodReturn(series, start3m, sessionDate);
      return3m = r ?? undefined;
      dividendYield12m = cashBetween(ev, addDays(sessionDate, -365), sessionDate) / last.close;
    }
    out.push({
      ticker,
      kind: kinds.get(ticker)!,
      close: last.close,
      return3m,
      dividendYield12m,
      avgVolume20d: vols.length >= 15 ? vols.reduce((s, v) => s + v, 0) / vols.length : undefined,
    });
  }
  return out;
}

export interface Performance {
  /** Since the previous session. */
  return1d: number | null;
  /** Since the last close of the previous month (month to date). */
  returnMtd: number | null;
  return1w: number | null;
  return1m: number | null;
  return3m: number | null;
  return6m: number | null;
  returnYtd: number | null;
  return12m: number | null;
}

/**
 * Total return (prices adjusted for splits and proventos) today, month to
 * date, over 3, 6 and 12 months and year to date, for a few tickers.
 */
export async function performanceFor(
  db: Db,
  tickers: readonly string[],
  sessionDate: string,
): Promise<Map<string, Performance>> {
  const out = new Map<string, Performance>();
  if (tickers.length === 0) return out;
  const bars = await getBars(db, addDays(sessionDate, -380), sessionDate, tickers);
  const events = await eventsForTickers(db, tickers);
  const yearEnd = `${Number(sessionDate.slice(0, 4)) - 1}-12-31`;
  for (const t of tickers) {
    const series = adjustSeries(
      bars.filter((b) => b.ticker === t).map((b) => ({ date: b.date, close: b.close })),
      toActions(events.get(t) ?? []),
    );
    const r = (from: string) => periodReturn(series, from, sessionDate);
    out.set(t, {
      return1d: r(previousTradingDay(sessionDate)),
      returnMtd: r(monthEndBefore(sessionDate)),
      return1w: r(addDays(sessionDate, -7)),
      return1m: r(addDays(sessionDate, -30)),
      return3m: r(addDays(sessionDate, -91)),
      return6m: r(addDays(sessionDate, -182)),
      returnYtd: r(yearEnd),
      return12m: r(addDays(sessionDate, -365)),
    });
  }
  return out;
}

/** Last day of the month before `date`'s month. */
export function monthEndBefore(date: string) {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}

export interface SendResult {
  status: "sent" | "already_sent" | "error";
  sessionDate: string;
  subject?: string;
  message?: string;
}

export async function sendDigest(
  db: Db,
  digest: Digest,
  to: string,
  opts: { force?: boolean; send?: SendEmail } = {},
): Promise<SendResult> {
  const sessionDate = digest.sessionDate;
  if (!opts.force && (await getDigestRecord(db, sessionDate))) {
    return { status: "already_sent", sessionDate };
  }
  const subject = digestSubject(digest);
  const result = await (opts.send ?? sendEmail)({ to, subject, text: renderDigestText(digest) });
  if (!result.ok) return { status: "error", sessionDate, subject, message: result.message };
  await saveDigestRecord(db, {
    _id: sessionDate,
    subject,
    sentAt: new Date(),
    to,
    providerId: result.id,
  });
  return { status: "sent", sessionDate, subject };
}

/* ------------------------------------------------------------------ */
/* Daily job (called by the scheduler, safe to call repeatedly)        */
/* ------------------------------------------------------------------ */

export type DailyResult =
  | { status: "sent"; session: string; ingest: IngestResult; subject: string }
  | { status: "already_sent"; session: string }
  | { status: "waiting_for_b3"; session: string }
  | { status: "error"; session: string; step: "ingest" | "email"; message: string };

export async function runDaily(
  db: Db,
  now: Date,
  to: string,
  opts: {
    download?: DownloadOptions;
    send?: SendEmail;
    /** For tests: fake B3 company/fund pages. */
    eventsFetch?: typeof fetch;
    /** For tests: fake Binance market data. */
    cryptoFetch?: typeof fetch;
    eventsBatch?: number;
  } = {},
): Promise<DailyResult> {
  const session = sessionToReport(now);
  if (await getDigestRecord(db, session)) return { status: "already_sent", session };

  const ingest = await ingestDay(db, session, { download: opts.download });
  if (ingest.status === "not_published") return { status: "waiting_for_b3", session };
  if (ingest.status === "error")
    return { status: "error", session, step: "ingest", message: ingest.message };

  // Crypto holdings: price at the B3 close for this session and the one before.
  const stored = await loadTransactions(db);
  const cryptoTickers = [
    ...new Set(stored.filter((t) => t.assetClass === "crypto").map((t) => t.ticker)),
  ];
  await ingestCrypto(db, cryptoTickers, session, { fetchImpl: opts.cryptoFetch }).catch(
    () => undefined,
  );

  // Proventos: holdings every day, plus the next issuers in rotation.
  // Failures here never block the email.
  const deadline = Date.now() + 120_000;
  const tickers = [...new Set((await loadTransactions(db)).map((t) => t.ticker))];
  await refreshTickers(db, tickers, { fetchImpl: opts.eventsFetch, deadline }).catch(
    () => undefined,
  );
  await refreshNextBatch(db, now, opts.eventsBatch ?? 60, {
    fetchImpl: opts.eventsFetch,
    deadline,
  }).catch(() => undefined);

  const digest = await buildDigest(db, session);
  const sent = await sendDigest(db, digest, to, { send: opts.send });
  if (sent.status === "error")
    return { status: "error", session, step: "email", message: sent.message ?? "" };
  if (sent.status === "already_sent") return { status: "already_sent", session };
  return { status: "sent", session, ingest, subject: sent.subject! };
}

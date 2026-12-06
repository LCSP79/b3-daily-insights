import { createHash } from "node:crypto";
import type { AnyBulkWriteOperation, Db } from "mongodb";
import type { CotahistQuote } from "@/core/cotahist";
import type { Transaction } from "@/core/positions";
import type { CorporateEvent } from "@/core/corporate-events";
import type { FixedIncomeLot } from "@/core/fixed-income";
import type { Filing } from "@/core/fundamentals";
import type { TargetQuote } from "@/core/targets";

/**
 * MongoDB layer. Atlas free tier: 512 MB including indexes and about 100
 * operations per second, so writes go in large batches and prices are stored
 * in a time-series collection with short field names.
 */

export const COLLECTIONS = {
  quotes: "quotes",
  assets: "assets",
  transactions: "transactions",
  ingestRuns: "ingest_runs",
  digests: "digests",
  events: "corporate_events",
  issuers: "issuers",
  rates: "rates",
  cashFlows: "cash_flows",
  fixedIncome: "fixed_income",
  valuations: "valuations",
  settings: "settings",
  manualReceivables: "manual_receivables",
  fundamentals: "fundamentals",
  targetQuotes: "target_quotes",
} as const;

/** One session's prices for one ticker. Prices are raw (unadjusted). */
export interface QuoteDoc {
  /** Trading date at 00:00 UTC. */
  date: Date;
  /** Time-series meta field. */
  ticker: string;
  o: number;
  h: number;
  l: number;
  c: number;
  /** Number of trades. */
  n: number;
  /** Quantity traded. */
  q: number;
  /** Volume traded, BRL. */
  v: number;
}

export interface AssetDoc {
  _id: string; // ticker
  kind: string;
  name: string;
  /** BDI code of the latest quote; 07/08 = company in recovery (extrajudicial/judicial). */
  bdi?: string;
  spec: string;
  isin: string;
  firstSeen: string;
  lastSeen: string;
}

export interface TransactionDoc extends Transaction {
  _id: string;
  source: string;
  importedAt: Date;
}

export type RunStatus = "ok" | "not_published" | "not_trading_day" | "error" | "running";

export interface IngestRunDoc {
  _id: string; // "day:2026-12-04" | "year:2025"
  scope: "day" | "year";
  key: string;
  status: RunStatus;
  rows?: number;
  fileBytes?: number;
  message?: string;
  attempts: number;
  startedAt: Date;
  finishedAt?: Date;
}

export type EventDoc = CorporateEvent & { _id: string; fetchedAt: Date };

/** One B3 issuer (first 4 letters of a ticker) and when its events were fetched. */
export interface IssuerDoc {
  _id: string; // "BBAS"
  kind: "company" | "fund";
  lastFetched?: Date;
  lastStatus?: "ok" | "empty" | "error";
  lastMessage?: string;
  events?: number;
  /** Long proventos history (B3 cash-dividend list), for "paid in 4 of 5 years". */
  tradingName?: string | null;
  /** CVM registration code, for the financial statements. */
  codeCVM?: string | null;
  cashYears?: number[];
  /** Cash per share by share class and year (B3 cash-dividend list). */
  cashByType?: Record<string, Record<string, number>>;
  /** Each cash event (data-com, share class, value as declared). */
  cashEvents?: { d: string; t: string; v: number }[];
  /** 4 = carries cashEvents and codeCVM. */
  cashHistoryVersion?: number;
  cashHistoryFetched?: Date;
  cashHistoryStatus?: "ok" | "not_found" | "error";
}

export interface DigestDoc {
  _id: string; // session date
  subject: string;
  sentAt: Date;
  to: string;
  providerId?: string;
}

const BATCH = 5000;

export const isoToDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const dateToIso = (d: Date) => d.toISOString().slice(0, 10);

export function toQuoteDoc(q: CotahistQuote): QuoteDoc {
  return {
    date: isoToDate(q.date),
    ticker: q.ticker,
    o: q.open,
    h: q.high,
    l: q.low,
    c: q.close,
    n: q.trades,
    q: q.quantity,
    v: q.volume,
  };
}

/** Create collections and indexes if missing. Safe to call on every job run. */
export async function ensureSchema(db: Db): Promise<void> {
  const existing = new Set(
    (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name),
  );

  if (!existing.has(COLLECTIONS.quotes)) {
    await db.createCollection(COLLECTIONS.quotes, {
      timeseries: {
        timeField: "date",
        metaField: "ticker",
        // Daily bars: one bucket per ticker per ~year compresses best.
        bucketMaxSpanSeconds: 31_536_000,
        bucketRoundingSeconds: 31_536_000,
      },
    });
  }
  await db.collection(COLLECTIONS.quotes).createIndex({ ticker: 1, date: 1 });
  await db.collection(COLLECTIONS.transactions).createIndex({ ticker: 1, tradeDate: 1 });
  await db.collection(COLLECTIONS.ingestRuns).createIndex({ startedAt: -1 });
  await db.collection(COLLECTIONS.events).createIndex({ isin: 1, dataCom: 1 });
  await db.collection(COLLECTIONS.issuers).createIndex({ lastFetched: 1 });
  await db.collection(COLLECTIONS.rates).createIndex({ series: 1, date: 1 });
  await db.collection(COLLECTIONS.cashFlows).createIndex({ date: 1 });
}

/**
 * Replace the quotes of the tickers in this file for its trading dates
 * (idempotent re-ingest). Only those tickers are touched, so crypto prices
 * stored for the same dates survive a B3 re-ingest.
 */
export async function replaceQuotes(db: Db, quotes: readonly CotahistQuote[]): Promise<number> {
  if (quotes.length === 0) return 0;
  const coll = db.collection<QuoteDoc>(COLLECTIONS.quotes);
  const dates = [...new Set(quotes.map((q) => q.date))].sort();
  const tickers = [...new Set(quotes.map((q) => q.ticker))];
  await coll.deleteMany({
    date: { $gte: isoToDate(dates[0]!), $lte: isoToDate(dates.at(-1)!) },
    ticker: { $in: tickers },
  });

  const docs = quotes.map(toQuoteDoc);
  for (let i = 0; i < docs.length; i += BATCH) {
    await coll.insertMany(docs.slice(i, i + BATCH), { ordered: false });
  }
  return docs.length;
}

/** Upsert the asset list (one entry per ticker) from a file's quotes. */
export async function upsertAssets(db: Db, quotes: readonly CotahistQuote[]): Promise<void> {
  const latest = new Map<string, CotahistQuote>();
  const earliest = new Map<string, string>();
  for (const q of quotes) {
    const cur = latest.get(q.ticker);
    if (!cur || q.date > cur.date) latest.set(q.ticker, q);
    const first = earliest.get(q.ticker);
    if (!first || q.date < first) earliest.set(q.ticker, q.date);
  }
  const ops: AnyBulkWriteOperation<AssetDoc>[] = [...latest.values()].map((q) => ({
    updateOne: {
      filter: { _id: q.ticker },
      update: {
        $set: { kind: q.kind, name: q.shortName, spec: q.specification, isin: q.isin, bdi: q.bdi },
        $max: { lastSeen: q.date },
        $min: { firstSeen: earliest.get(q.ticker)! },
      },
      upsert: true,
    },
  }));
  for (let i = 0; i < ops.length; i += BATCH) {
    await db
      .collection<AssetDoc>(COLLECTIONS.assets)
      .bulkWrite(ops.slice(i, i + BATCH), { ordered: false });
  }
}

/** Stable id so re-importing the same row never duplicates it. */
export function transactionKey(t: Transaction): string {
  const raw = [
    t.account,
    t.ticker,
    t.tradeDate,
    t.type,
    t.quantity,
    t.unitPrice,
    t.fees,
    t.ratio ?? "",
  ].join("|");
  return createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

export async function upsertTransactions(
  db: Db,
  transactions: readonly Transaction[],
  source: string,
): Promise<{ inserted: number; existing: number }> {
  if (transactions.length === 0) return { inserted: 0, existing: 0 };
  const now = new Date();
  const ops: AnyBulkWriteOperation<TransactionDoc>[] = transactions.map((t) => ({
    updateOne: {
      filter: { _id: transactionKey(t) },
      update: { $setOnInsert: { ...t, _id: transactionKey(t), source, importedAt: now } },
      upsert: true,
    },
  }));
  const res = await db
    .collection<TransactionDoc>(COLLECTIONS.transactions)
    .bulkWrite(ops, { ordered: false });
  return { inserted: res.upsertedCount, existing: transactions.length - res.upsertedCount };
}

export async function loadTransactions(db: Db): Promise<Transaction[]> {
  const docs = await db
    .collection<TransactionDoc>(COLLECTIONS.transactions)
    .find({}, { projection: { _id: 0, source: 0, importedAt: 0 } })
    .toArray();
  return docs as unknown as Transaction[];
}

/** Closes for a set of tickers on given dates → Map<date, Map<ticker, close>>. */
export async function getCloses(
  db: Db,
  tickers: readonly string[],
  dates: readonly string[],
): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>(dates.map((d) => [d, new Map()]));
  if (tickers.length === 0 || dates.length === 0) return out;
  const docs = await db
    .collection<QuoteDoc>(COLLECTIONS.quotes)
    .find(
      { ticker: { $in: [...tickers] }, date: { $in: dates.map(isoToDate) } },
      { projection: { _id: 0, ticker: 1, date: 1, c: 1 } },
    )
    .toArray();
  for (const d of docs) out.get(dateToIso(d.date))?.set(d.ticker, d.c);
  return out;
}

/** All bars in [from, to], optionally for some tickers only. */
export async function getBars(
  db: Db,
  from: string,
  to: string,
  tickers?: readonly string[],
): Promise<{ ticker: string; date: string; close: number; volume: number }[]> {
  const filter: Record<string, unknown> = { date: { $gte: isoToDate(from), $lte: isoToDate(to) } };
  if (tickers) filter.ticker = { $in: [...tickers] };
  const docs = await db
    .collection<QuoteDoc>(COLLECTIONS.quotes)
    .find(filter, { projection: { _id: 0, ticker: 1, date: 1, c: 1, v: 1 } })
    .sort({ ticker: 1, date: 1 })
    .toArray();
  return docs.map((d) => ({ ticker: d.ticker, date: dateToIso(d.date), close: d.c, volume: d.v }));
}

export async function startRun(db: Db, scope: "day" | "year", key: string): Promise<void> {
  await db.collection<IngestRunDoc>(COLLECTIONS.ingestRuns).updateOne(
    { _id: `${scope}:${key}` },
    {
      $set: { scope, key, status: "running", startedAt: new Date() },
      $unset: { finishedAt: "", message: "" },
      $inc: { attempts: 1 },
    },
    { upsert: true },
  );
}

export async function finishRun(
  db: Db,
  scope: "day" | "year",
  key: string,
  result: { status: RunStatus; rows?: number; fileBytes?: number; message?: string },
): Promise<void> {
  await db
    .collection<IngestRunDoc>(COLLECTIONS.ingestRuns)
    .updateOne({ _id: `${scope}:${key}` }, { $set: { ...result, finishedAt: new Date() } });
}

export async function getRun(db: Db, scope: "day" | "year", key: string) {
  return db.collection<IngestRunDoc>(COLLECTIONS.ingestRuns).findOne({ _id: `${scope}:${key}` });
}

/** Recent runs, leaving out the per-day markers written by yearly loads. */
export async function recentRuns(db: Db, limit = 10) {
  return db
    .collection<IngestRunDoc>(COLLECTIONS.ingestRuns)
    .find({ message: { $not: /^from yearly/ } })
    .sort({ startedAt: -1 })
    .limit(limit)
    .toArray();
}

/** A run still "running" after this long was cut off (functions stop at 300 s). */
export const STALE_RUN_MS = 6 * 60 * 1000;

export function displayStatus(
  run: Pick<IngestRunDoc, "status" | "startedAt">,
  now = new Date(),
): RunStatus | "interrupted" {
  if (run.status === "running" && now.getTime() - run.startedAt.getTime() > STALE_RUN_MS) {
    return "interrupted";
  }
  return run.status;
}

export async function getDigestRecord(db: Db, sessionDate: string) {
  return db.collection<DigestDoc>(COLLECTIONS.digests).findOne({ _id: sessionDate });
}

export async function saveDigestRecord(db: Db, doc: DigestDoc): Promise<void> {
  await db
    .collection<DigestDoc>(COLLECTIONS.digests)
    .replaceOne({ _id: doc._id }, doc, { upsert: true });
}

export interface StorageStats {
  dataSizeMB: number;
  storageSizeMB: number;
  indexSizeMB: number;
  totalMB: number;
  quoteDays: number;
  firstQuoteDate: string | null;
  lastQuoteDate: string | null;
  assets: number;
  transactions: number;
}

export async function storageStats(db: Db): Promise<StorageStats> {
  const s = (await db.command({ dbStats: 1, scale: 1 })) as {
    dataSize: number;
    storageSize: number;
    indexSize: number;
  };
  const mb = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;
  const quotes = db.collection<QuoteDoc>(COLLECTIONS.quotes);
  const [first, last, days, assets, transactions] = await Promise.all([
    quotes
      .find({}, { projection: { date: 1 } })
      .sort({ date: 1 })
      .limit(1)
      .next(),
    quotes
      .find({}, { projection: { date: 1 } })
      .sort({ date: -1 })
      .limit(1)
      .next(),
    db
      .collection<IngestRunDoc>(COLLECTIONS.ingestRuns)
      .countDocuments({ scope: "day", status: "ok" }),
    db.collection(COLLECTIONS.assets).estimatedDocumentCount(),
    db.collection(COLLECTIONS.transactions).estimatedDocumentCount(),
  ]);
  return {
    dataSizeMB: mb(s.dataSize),
    storageSizeMB: mb(s.storageSize),
    indexSizeMB: mb(s.indexSize),
    totalMB: mb(s.storageSize + s.indexSize),
    quoteDays: days,
    firstQuoteDate: first ? dateToIso(first.date) : null,
    lastQuoteDate: last ? dateToIso(last.date) : null,
    assets,
    transactions,
  };
}

/* Corporate events ------------------------------------------------------ */

export function eventKey(e: CorporateEvent): string {
  const value =
    e.kind === "cash"
      ? `${e.amount}|${e.label}|${e.paymentDate ?? ""}|${e.relatedTo ?? ""}`
      : `${e.ratio}|${e.label}`;
  return createHash("sha256")
    .update(`${e.isin}|${e.kind}|${e.dataCom}|${value}`)
    .digest("hex")
    .slice(0, 24);
}

/** Replace an issuer's events with a fresh fetch (B3's list is the source of truth). */
export async function saveIssuerEvents(
  db: Db,
  code: string,
  kind: "company" | "fund",
  result: {
    status: "ok" | "empty" | "error";
    events?: readonly CorporateEvent[];
    message?: string;
  },
): Promise<void> {
  const now = new Date();
  if (result.status === "ok" && result.events) {
    const isins = [...new Set(result.events.map((e) => e.isin))];
    const coll = db.collection<EventDoc>(COLLECTIONS.events);
    if (isins.length) await coll.deleteMany({ isin: { $in: isins } });
    const docs = result.events.map((e) => ({
      ...e,
      _id: eventKey(e),
      fetchedAt: now,
    })) as EventDoc[];
    // Same event listed twice by B3 → one document.
    const unique = [...new Map(docs.map((d) => [d._id, d])).values()];
    if (unique.length) await coll.insertMany(unique, { ordered: false });
  }
  await db.collection<IssuerDoc>(COLLECTIONS.issuers).updateOne(
    { _id: code },
    {
      $set: {
        kind,
        lastFetched: now,
        lastStatus: result.status,
        lastMessage: result.message ?? "",
        events: result.events?.length ?? 0,
      },
    },
    { upsert: true },
  );
}

/** Events for a set of ISINs → Map<isin, events sorted by data-com>. */
export async function getEventsByIsin(
  db: Db,
  isins: readonly string[],
): Promise<Map<string, CorporateEvent[]>> {
  const out = new Map<string, CorporateEvent[]>();
  if (isins.length === 0) return out;
  const docs = await db
    .collection<EventDoc>(COLLECTIONS.events)
    .find({ isin: { $in: [...isins] } }, { projection: { _id: 0, fetchedAt: 0 } })
    .sort({ dataCom: 1 })
    .toArray();
  for (const d of docs) {
    const list = out.get(d.isin) ?? [];
    list.push(d as unknown as CorporateEvent);
    out.set(d.isin, list);
  }
  return out;
}

/** Ticker → ISIN (from COTAHIST) for the given tickers, or all when omitted. */
export async function getIsins(db: Db, tickers?: readonly string[]): Promise<Map<string, string>> {
  const filter = tickers ? { _id: { $in: [...tickers] } } : {};
  const docs = await db
    .collection<AssetDoc>(COLLECTIONS.assets)
    .find(filter, { projection: { isin: 1 } })
    .toArray();
  return new Map(docs.filter((d) => d.isin).map((d) => [d._id, d.isin]));
}

/** Issuer codes whose events have been fetched successfully at least once. */
export async function fetchedIssuers(db: Db): Promise<Set<string>> {
  const docs = await db
    .collection<IssuerDoc>(COLLECTIONS.issuers)
    .find({ lastStatus: { $in: ["ok", "empty"] } }, { projection: { _id: 1 } })
    .toArray();
  return new Set(docs.map((d) => d._id));
}

/**
 * Next issuers to refresh: active assets (seen in the last 30 days) of the
 * screened kinds, never-fetched first, then least recently fetched.
 */
export async function issuersToRefresh(db: Db, sinceIso: string, limit: number) {
  const assets = await db
    .collection<AssetDoc>(COLLECTIONS.assets)
    .find(
      { kind: { $in: ["stock", "unit", "fii"] }, lastSeen: { $gte: sinceIso } },
      { projection: { kind: 1 } },
    )
    .toArray();
  const wanted = new Map<string, "company" | "fund">();
  for (const a of assets) wanted.set(a._id.slice(0, 4), a.kind === "fii" ? "fund" : "company");
  const known = new Map(
    (await db.collection<IssuerDoc>(COLLECTIONS.issuers).find({}).toArray()).map((i) => [i._id, i]),
  );
  return [...wanted]
    .map(([code, kind]) => ({ code, kind, last: known.get(code)?.lastFetched?.getTime() ?? 0 }))
    .sort((a, b) => a.last - b.last || a.code.localeCompare(b.code))
    .slice(0, limit)
    .map(({ code, kind }) => ({ code, kind }));
}

export async function issuerCoverage(
  db: Db,
  sinceIso: string,
): Promise<{ fetched: number; total: number }> {
  const all = await issuersToRefresh(db, sinceIso, 100_000);
  const done = await fetchedIssuers(db);
  return { fetched: all.filter((i) => done.has(i.code)).length, total: all.length };
}

/* ------------------------------------------------------------------ */
/* Phase 3: rates, cash flows, fixed income, valuations                */
/* ------------------------------------------------------------------ */

export interface RateDoc {
  _id: string;
  series: "cdi" | "aud";
  date: string;
  /** CDI: % per day. */
  value?: number;
  /** AUD: BRL per AUD. */
  buy?: number;
  sell?: number;
}

export async function saveRates(db: Db, docs: readonly RateDoc[]): Promise<number> {
  if (docs.length === 0) return 0;
  const r = await db.collection<RateDoc>(COLLECTIONS.rates).bulkWrite(
    docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })),
    { ordered: false },
  );
  return r.upsertedCount + r.modifiedCount;
}

export async function getCdi(db: Db, from = "2000-01-01", to = "9999-12-31") {
  const docs = await db
    .collection<RateDoc>(COLLECTIONS.rates)
    .find({ series: "cdi", date: { $gte: from, $lte: to } }, { projection: { date: 1, value: 1 } })
    .sort({ date: 1 })
    .toArray();
  return docs.map((d) => ({ date: d.date, value: d.value! }));
}

export async function lastRateDate(db: Db, series: RateDoc["series"]) {
  const d = await db
    .collection<RateDoc>(COLLECTIONS.rates)
    .find({ series })
    .sort({ date: -1 })
    .limit(1)
    .next();
  return d?.date ?? null;
}

export async function latestAud(db: Db, onOrBefore = "9999-12-31") {
  return db
    .collection<RateDoc>(COLLECTIONS.rates)
    .find({ series: "aud", date: { $lte: onOrBefore } })
    .sort({ date: -1 })
    .limit(1)
    .next();
}

export interface CashFlowDoc {
  _id: string;
  date: string;
  account: string;
  type: "aporte" | "retirada";
  amount: number;
  source: string;
}

export async function upsertCashFlows(db: Db, docs: readonly CashFlowDoc[]) {
  if (docs.length === 0) return { inserted: 0, existing: 0 };
  const r = await db.collection<CashFlowDoc>(COLLECTIONS.cashFlows).bulkWrite(
    docs.map((d) => ({
      updateOne: { filter: { _id: d._id }, update: { $setOnInsert: d }, upsert: true },
    })),
    { ordered: false },
  );
  return { inserted: r.upsertedCount, existing: docs.length - r.upsertedCount };
}

export async function loadCashFlows(db: Db) {
  return db.collection<CashFlowDoc>(COLLECTIONS.cashFlows).find().sort({ date: 1 }).toArray();
}

export async function deleteCashFlow(db: Db, id: string) {
  await db.collection<CashFlowDoc>(COLLECTIONS.cashFlows).deleteOne({ _id: id });
}

export type FixedIncomeDoc = FixedIncomeLot & { _id: string; updatedAt: Date };

export async function replaceFixedIncome(db: Db, lots: readonly FixedIncomeLot[]) {
  const col = db.collection<FixedIncomeDoc>(COLLECTIONS.fixedIncome);
  const now = new Date();
  await col.bulkWrite(
    lots.map((l) => ({
      replaceOne: {
        filter: { _id: l.id },
        replacement: { ...l, _id: l.id, updatedAt: now },
        upsert: true,
      },
    })),
  );
  // Drop lots no longer in the file.
  await col.deleteMany({ _id: { $nin: lots.map((l) => l.id) } });
  return lots.length;
}

export async function loadFixedIncome(db: Db): Promise<FixedIncomeLot[]> {
  const docs = await db.collection<FixedIncomeDoc>(COLLECTIONS.fixedIncome).find().toArray();
  return docs.map(({ _id, updatedAt, ...lot }) => {
    void _id;
    void updatedAt;
    return lot;
  });
}

export interface ValuationDoc {
  _id: string; // date
  date: string;
  total: number;
  /** BRL by asset class. */
  byClass: Record<string, number>;
  /** BRL by broker account (computed snapshots only). */
  byAccount?: Record<string, number>;
  /** "manual" = typed in the owner's workbook; "computed" = the app. */
  source: "manual" | "computed";
  savedAt: Date;
}

export async function saveValuations(db: Db, docs: readonly ValuationDoc[], keepManual = true) {
  if (docs.length === 0) return 0;
  const col = db.collection<ValuationDoc>(COLLECTIONS.valuations);
  const filter = (d: ValuationDoc) =>
    keepManual ? { _id: d._id, source: { $ne: "manual" as const } } : { _id: d._id };
  let n = 0;
  for (const d of docs) {
    try {
      const r = await col.replaceOne(filter(d), d, { upsert: true });
      n += r.upsertedCount + r.modifiedCount;
    } catch {
      // Duplicate key: a manual snapshot exists for that date and wins.
    }
  }
  return n;
}

export async function loadValuations(db: Db) {
  return db.collection<ValuationDoc>(COLLECTIONS.valuations).find().sort({ date: 1 }).toArray();
}

export async function getSetting<T>(db: Db, id: string): Promise<T | null> {
  const d = await db
    .collection<{ _id: string; value: T }>(COLLECTIONS.settings)
    .findOne({ _id: id });
  return d?.value ?? null;
}

export async function setSetting<T>(db: Db, id: string, value: T) {
  await db
    .collection<{ _id: string; value: T; updatedAt: Date }>(COLLECTIONS.settings)
    .updateOne({ _id: id }, { $set: { value, updatedAt: new Date() } }, { upsert: true });
}

/** Most recent date with any stored quote. */
export async function latestQuoteDate(db: Db): Promise<string | null> {
  const d = await db
    .collection<QuoteDoc>(COLLECTIONS.quotes)
    .find({}, { projection: { date: 1 } })
    .sort({ date: -1 })
    .limit(1)
    .next();
  return d ? dateToIso(d.date) : null;
}

/** Short company/fund names from B3's quote files (e.g. "PETROBRAS"), by ticker. */
export async function getAssetNames(db: Db, tickers: readonly string[]) {
  const docs = await db
    .collection<AssetDoc>(COLLECTIONS.assets)
    .find({ _id: { $in: [...tickers] } }, { projection: { name: 1 } })
    .toArray();
  return new Map(docs.map((d) => [d._id, d.name?.trim() ?? ""]));
}

export interface ManualReceivableDoc {
  _id: string;
  account: string;
  ticker: string;
  cashKind: string;
  paymentDate: string;
  units: number;
  gross: number;
  net: number;
  note?: string;
}

/** Replace the manual receivables with the seed's content. */
export async function replaceManualReceivables(db: Db, docs: readonly ManualReceivableDoc[]) {
  const col = db.collection<ManualReceivableDoc>(COLLECTIONS.manualReceivables);
  await col.deleteMany({ _id: { $nin: docs.map((d) => d._id) } });
  if (docs.length)
    await col.bulkWrite(
      docs.map((d) => ({ replaceOne: { filter: { _id: d._id }, replacement: d, upsert: true } })),
    );
  return docs.length;
}

export async function loadManualReceivables(db: Db) {
  return db.collection<ManualReceivableDoc>(COLLECTIONS.manualReceivables).find().toArray();
}

// 5: every page read (a second share class used to be cut off).
export const CASH_HISTORY_VERSION = 5;

/** Years with cash proventos per issuer code, where the long history is loaded. */
export async function getCashYears(db: Db, codes: readonly string[]) {
  const docs = await getCashHistories(db, codes);
  return new Map([...docs].map(([k, d]) => [k, d.cashYears ?? []]));
}

export async function getCashHistories(db: Db, codes: readonly string[]) {
  const docs = await db
    .collection<IssuerDoc>(COLLECTIONS.issuers)
    .find(
      { _id: { $in: [...codes] }, cashHistoryStatus: "ok" },
      { projection: { cashYears: 1, cashByType: 1, cashEvents: 1, codeCVM: 1 } },
    )
    .toArray();
  return new Map(docs.map((d) => [d._id, d]));
}

export async function saveCashHistory(
  db: Db,
  code: string,
  update: Pick<
    IssuerDoc,
    | "tradingName"
    | "codeCVM"
    | "cashYears"
    | "cashByType"
    | "cashEvents"
    | "cashHistoryStatus"
    | "cashHistoryVersion"
  >,
) {
  await db
    .collection<IssuerDoc>(COLLECTIONS.issuers)
    .updateOne(
      { _id: code },
      { $set: { ...update, cashHistoryFetched: new Date() }, $setOnInsert: { kind: "company" } },
      { upsert: true },
    );
}

/** Of `codes`, those whose long history is missing or older than `staleBefore`. */
export async function cashHistoryToRefresh(db: Db, codes: readonly string[], staleBefore: Date) {
  const fresh = new Set(
    (
      await db
        .collection<IssuerDoc>(COLLECTIONS.issuers)
        .find(
          {
            _id: { $in: [...codes] },
            cashHistoryFetched: { $gte: staleBefore },
            cashHistoryVersion: CASH_HISTORY_VERSION,
            // An empty history is retried: B3 may not have answered to the
            // trading name (see cashNameVariants).
            cashYears: { $exists: true, $ne: [] },
          },
          { projection: { _id: 1 } },
        )
        .toArray()
    ).map((d) => d._id),
  );
  return codes.filter((c) => !fresh.has(c));
}

/* ------------------------------------------------------------------ */
/* CVM filings (fundamentals)                                          */
/* ------------------------------------------------------------------ */

export type FilingDoc = Filing & { _id: string; savedAt: Date };

export async function saveFilings(db: Db, filings: readonly Filing[]) {
  if (filings.length === 0) return 0;
  const now = new Date();
  const ops = filings.map((f) => ({
    replaceOne: {
      filter: { _id: `${f.cvm}|${f.dtRefer}|${f.kind}` },
      replacement: { ...f, _id: `${f.cvm}|${f.dtRefer}|${f.kind}`, savedAt: now },
      upsert: true,
    },
  }));
  for (let i = 0; i < ops.length; i += BATCH)
    await db.collection<FilingDoc>(COLLECTIONS.fundamentals).bulkWrite(ops.slice(i, i + BATCH), {
      ordered: false,
    });
  return filings.length;
}

export async function loadFilings(db: Db, cvms: readonly string[]) {
  const docs = await db
    .collection<FilingDoc>(COLLECTIONS.fundamentals)
    .find({ cvm: { $in: [...cvms] } })
    .toArray();
  const out = new Map<string, Filing[]>();
  for (const { _id, savedAt, ...f } of docs) {
    void _id;
    void savedAt;
    let list = out.get(f.cvm);
    if (!list) out.set(f.cvm, (list = []));
    list.push(f);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Analysts' target prices found in news                              */
/* ------------------------------------------------------------------ */

export interface TargetQuoteDoc extends TargetQuote {
  _id: string;
  ticker: string;
  foundAt: Date;
}

/** Store target quotes once each (same ticker, house, date and target). */
export async function saveTargetQuotes(db: Db, ticker: string, quotes: readonly TargetQuote[]) {
  if (quotes.length === 0) return 0;
  const r = await db.collection<TargetQuoteDoc>(COLLECTIONS.targetQuotes).bulkWrite(
    quotes.map((q) => ({
      updateOne: {
        filter: { _id: `${ticker}|${q.house}|${q.date}|${q.target}` },
        update: { $setOnInsert: { ...q, ticker, foundAt: new Date() } },
        upsert: true,
      },
    })),
  );
  return r.upsertedCount;
}

/** Quotes for some tickers with a date on or after `since`. */
export async function loadTargetQuotes(db: Db, tickers: readonly string[], since: string) {
  const out = new Map<string, TargetQuote[]>();
  if (tickers.length === 0) return out;
  const docs = await db
    .collection<TargetQuoteDoc>(COLLECTIONS.targetQuotes)
    .find({ ticker: { $in: [...tickers] }, date: { $gte: since } })
    .toArray();
  for (const d of docs) {
    const list = out.get(d.ticker) ?? [];
    list.push({
      house: d.house,
      target: d.target,
      recommendation: d.recommendation,
      date: d.date,
      url: d.url,
    });
    out.set(d.ticker, list);
  }
  return out;
}

import type { Db } from "mongodb";
import { isComplete, type AssetKind } from "@/core/cotahist";
import {
  addDays,
  isTradingDay,
  previousTradingDay,
  sessionToReport,
  tradingDaysBetween,
} from "@/core/calendar";
import { adjustSeries, rangeOver } from "@/core/adjust";
import { computePositions, openPositions } from "@/core/positions";
import { parseTransactionsCsv } from "@/core/seed";
import { buildDailyPosition, type Quote } from "@/core/report";
import { generateInsights } from "@/core/insights";
import { PROVISIONAL_RULES, runScreen, type Candidate } from "@/core/screen";
import { digestSubject, renderDigestText, type Digest } from "@/core/digest";
import { parseDaily, parseYear, type DownloadOptions } from "./b3";
import {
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
  type AssetDoc,
} from "./store";
import { sendEmail, type SendEmail } from "./email";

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

/**
 * Build the three-section digest for a session from what is in the database.
 * Distributions are not loaded yet (source chosen later in Phase 2), so
 * returns are price-only and the buy screen reports missing data honestly.
 */
export async function buildDigest(db: Db, sessionDate: string): Promise<Digest> {
  const transactions = await loadTransactions(db);
  const positions = openPositions(computePositions(transactions, { asOf: sessionDate }));
  const held = positions.map((p) => p.ticker);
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

  const position = buildDailyPosition({ sessionDate, positions, quotes });

  // 52-week ranges for holdings (price-only until distributions are loaded).
  const yearBars = await getBars(db, addDays(sessionDate, -365), sessionDate, held);
  const range52w = new Map<string, { low: number; high: number; lowDate: string }>();
  for (const t of held) {
    const series = adjustSeries(
      yearBars.filter((b) => b.ticker === t).map((b) => ({ date: b.date, close: b.close })),
      [],
    );
    const r = rangeOver(series, addDays(sessionDate, -365), sessionDate);
    if (r && series.length >= 120) range52w.set(t, r);
  }

  const insights = generateInsights(position, { range52w });
  const screen = runScreen(await screenCandidates(db, sessionDate), PROVISIONAL_RULES, {
    excludeTickers: new Set(held),
  });

  return { sessionDate, position, insights, screen };
}

async function screenCandidates(db: Db, sessionDate: string): Promise<Candidate[]> {
  const from = addDays(sessionDate, -100);
  const bars = await getBars(db, from, sessionDate);
  const kinds = new Map(
    (
      await db
        .collection<AssetDoc>(COLLECTIONS.assets)
        .find({ kind: { $in: [...SCREEN_KINDS] } }, { projection: { kind: 1 } })
        .toArray()
    ).map((a) => [a._id, a.kind as AssetKind]),
  );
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
    const base = list.filter((b) => b.date <= start3m).at(-1);
    const vols = list.filter((b) => last20.has(b.date)).map((b) => b.volume);
    out.push({
      ticker,
      kind: kinds.get(ticker)!,
      close: last.close,
      return3m: base ? last.close / base.close - 1 : undefined,
      avgVolume20d: vols.length >= 15 ? vols.reduce((s, v) => s + v, 0) / vols.length : undefined,
      // Distribution history not loaded yet.
      yearsPaying: undefined,
    });
  }
  return out;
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
  opts: { download?: DownloadOptions; send?: SendEmail } = {},
): Promise<DailyResult> {
  const session = sessionToReport(now);
  if (await getDigestRecord(db, session)) return { status: "already_sent", session };

  const ingest = await ingestDay(db, session, { download: opts.download });
  if (ingest.status === "not_published") return { status: "waiting_for_b3", session };
  if (ingest.status === "error")
    return { status: "error", session, step: "ingest", message: ingest.message };

  const digest = await buildDigest(db, session);
  const sent = await sendDigest(db, digest, to, { send: opts.send });
  if (sent.status === "error")
    return { status: "error", session, step: "email", message: sent.message ?? "" };
  if (sent.status === "already_sent") return { status: "already_sent", session };
  return { status: "sent", session, ingest, subject: sent.subject! };
}

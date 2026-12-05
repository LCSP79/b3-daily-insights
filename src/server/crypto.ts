import type { Db } from "mongodb";
import { previousTradingDay } from "@/core/calendar";
import { COLLECTIONS, ensureSchema, isoToDate, type AssetDoc, type QuoteDoc } from "./store";

/**
 * Crypto prices in BRL from Binance's public market-data mirror
 * (data-api.binance.vision; api.binance.com refuses some server regions).
 *
 * Crypto trades around the clock, so it is valued at the B3 close: the 1-hour
 * candle from 20:00 to 21:00 UTC (17:00–18:00 in São Paulo, which has no
 * daylight saving), close price. That keeps every holding in the daily
 * position priced at the same moment.
 */

export const BINANCE_DATA_API = "https://data-api.binance.vision";

/** Our ticker (e.g. "BTC") → Binance symbol ("BTCBRL"). */
export const cryptoSymbol = (ticker: string) => `${ticker.toUpperCase()}BRL`;

/** 20:00 UTC on a date, in epoch milliseconds: the candle that closes at the B3 close. */
export function closeCandleStart(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d, 20, 0, 0);
}

export interface Candle {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Base-asset volume. */
  volume: number;
  /** Quote volume, BRL. */
  quoteVolume: number;
  trades: number;
}

export type CandleResult =
  | { status: "ok"; candle: Candle }
  | { status: "not_available"; message: string }
  | { status: "error"; message: string };

export async function fetchCloseCandle(
  ticker: string,
  date: string,
  opts: { fetchImpl?: typeof fetch; baseUrl?: string } = {},
): Promise<CandleResult> {
  const start = closeCandleStart(date);
  const url = `${opts.baseUrl ?? BINANCE_DATA_API}/api/v3/klines?symbol=${cryptoSymbol(ticker)}&interval=1h&startTime=${start}&limit=1`;
  try {
    const res = await (opts.fetchImpl ?? fetch)(url, { headers: { accept: "application/json" } });
    if (!res.ok) return { status: "error", message: `HTTP ${res.status}` };
    const rows = (await res.json()) as unknown[][];
    const row = rows[0];
    if (!row || Number(row[0]) !== start) {
      return { status: "not_available", message: "no candle for the B3 close yet" };
    }
    return {
      status: "ok",
      candle: {
        openTime: Number(row[0]),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
        quoteVolume: Number(row[7]),
        trades: Number(row[8]),
      },
    };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : String(err) };
  }
}

export interface CryptoIngestResult {
  date: string;
  saved: string[];
  missing: { ticker: string; date: string; message: string }[];
}

/**
 * Store the B3-close price of each crypto ticker for `date` and the previous
 * trading day (needed for the day change). Idempotent: replaces only these
 * tickers on these dates.
 */
export async function ingestCrypto(
  db: Db,
  tickers: readonly string[],
  date: string,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<CryptoIngestResult> {
  const result: CryptoIngestResult = { date, saved: [], missing: [] };
  if (tickers.length === 0) return result;
  await ensureSchema(db);
  const quotes = db.collection<QuoteDoc>(COLLECTIONS.quotes);
  const dates = [previousTradingDay(date), date];

  for (const ticker of tickers) {
    for (const d of dates) {
      const r = await fetchCloseCandle(ticker, d, opts);
      if (r.status !== "ok") {
        result.missing.push({ ticker, date: d, message: r.message });
        continue;
      }
      const c = r.candle;
      await quotes.deleteMany({ ticker, date: isoToDate(d) });
      await quotes.insertOne({
        date: isoToDate(d),
        ticker,
        o: c.open,
        h: c.high,
        l: c.low,
        c: c.close,
        n: c.trades,
        q: c.volume,
        v: c.quoteVolume,
      });
      if (d === date) result.saved.push(ticker);
    }
    await db.collection<AssetDoc>(COLLECTIONS.assets).updateOne(
      { _id: ticker },
      {
        $set: { kind: "crypto", name: cryptoSymbol(ticker), spec: "CRIPTO", isin: "" },
        $max: { lastSeen: date },
        $min: { firstSeen: date },
      },
      { upsert: true },
    );
  }
  return result;
}

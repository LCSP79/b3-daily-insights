/**
 * Parser for B3 COTAHIST files (yearly COTAHIST_AYYYY.TXT, monthly and daily
 * variants). Fixed-width ASCII/Latin-1 records of 245 characters.
 *
 * Layout: B3 "SeriesHistoricas_Layout.pdf" (COTAHIST.AAAA.TXT). Positions in
 * the PDF are 1-based and inclusive; here they are converted to 0-based
 * slice(start - 1, end).
 *
 * Prices in the file are unadjusted for corporate actions and are quoted per
 * FATCOT units (usually 1, sometimes 1000). We return prices per single unit.
 */

export const RECORD_LENGTH = 245;

/** BDI codes we keep. */
export const BDI = {
  standardLot: "02",
  /** Companies in extrajudicial / judicial recovery. */
  recoveryExtrajudicial: "07",
  recoveryJudicial: "08",
  fii: "12",
  /** Investment certificates — ETFs appear here with ESPECI starting "CI". */
  investmentCertificate: "14",
  fractional: "96",
} as const;

/** Market types we keep. */
export const MARKET = {
  spot: "010",
  fractional: "020",
} as const;

export type AssetKind = "stock" | "unit" | "fii" | "etf" | "other";

export interface CotahistQuote {
  /** Trading date, YYYY-MM-DD (B3 local date). */
  date: string;
  bdi: string;
  ticker: string;
  marketType: string;
  shortName: string;
  specification: string;
  currency: string;
  open: number;
  high: number;
  low: number;
  average: number;
  close: number;
  bestBid: number;
  bestAsk: number;
  trades: number;
  quantity: number;
  /** Traded volume in BRL. */
  volume: number;
  quoteFactor: number;
  isin: string;
  distribution: number;
  kind: AssetKind;
}

export interface CotahistHeader {
  fileName: string;
  origin: string;
  generatedOn: string;
}

export interface ParseResult {
  header?: CotahistHeader;
  quotes: CotahistQuote[];
  /**
   * Record count declared by the trailer. The layout PDF says it includes
   * header and trailer, but real files (checked 04/12/2026) count only the
   * quote records.
   */
  declaredRecords?: number;
  /** Records seen in the file (includes header and trailer). */
  seenRecords: number;
  /** Lines that were not valid records, with 1-based line numbers. */
  errors: { line: number; reason: string }[];
}

export interface ParseOptions {
  /** Keep only these BDI codes. Default: standard lot, FIIs, investment certificates. */
  bdi?: readonly string[];
  /** Keep only these market types. Default: spot. */
  marketTypes?: readonly string[];
  /** Keep only these asset kinds. Default: stock, unit, fii, etf. */
  kinds?: readonly AssetKind[];
}

const DEFAULT_BDI = [
  BDI.standardLot,
  BDI.recoveryExtrajudicial,
  BDI.recoveryJudicial,
  BDI.fii,
  BDI.investmentCertificate,
];
const DEFAULT_MARKETS = [MARKET.spot];
const DEFAULT_KINDS: AssetKind[] = ["stock", "unit", "fii", "etf"];

function field(line: string, start: number, end: number): string {
  return line.slice(start - 1, end);
}

function int(line: string, start: number, end: number): number {
  const raw = field(line, start, end).trim();
  if (!/^\d+$/.test(raw)) throw new Error(`not a number at ${start}-${end}: "${raw}"`);
  return Number(raw);
}

/** N(n)V99 → value with two implied decimals. */
function money(line: string, start: number, end: number): number {
  return int(line, start, end) / 100;
}

function isoDate(raw: string): string {
  if (!/^\d{8}$/.test(raw)) throw new Error(`invalid date "${raw}"`);
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

export function classify(bdi: string, ticker: string, specification: string): AssetKind {
  const spec = specification.trim().toUpperCase();
  if (bdi === BDI.fii) return "fii";
  if (bdi === BDI.investmentCertificate && spec.startsWith("CI")) return "etf";
  if (
    bdi === BDI.standardLot ||
    bdi === BDI.fractional ||
    bdi === BDI.recoveryExtrajudicial ||
    bdi === BDI.recoveryJudicial
  ) {
    if (spec.startsWith("UNT")) return "unit";
    if (/^(ON|PN|PNA|PNB|PNC|PND|PNE|PNF|PNG|PNH|PNV)\b/.test(spec)) return "stock";
    // ETFs/FIIs sometimes listed under standard lot with a CI spec.
    if (spec.startsWith("CI") && ticker.endsWith("11")) return "etf";
  }
  return "other";
}

function round(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

export function parseQuoteRecord(line: string): Omit<CotahistQuote, "kind"> & { kind: AssetKind } {
  const quoteFactor = int(line, 211, 217) || 1;
  const perUnit = (v: number) => round(v / quoteFactor, 6);
  const bdi = field(line, 11, 12);
  const ticker = field(line, 13, 24).trim();
  const specification = field(line, 40, 49).trim();

  return {
    date: isoDate(field(line, 3, 10)),
    bdi,
    ticker,
    marketType: field(line, 25, 27),
    shortName: field(line, 28, 39).trim(),
    specification,
    currency: field(line, 53, 56).trim(),
    open: perUnit(money(line, 57, 69)),
    high: perUnit(money(line, 70, 82)),
    low: perUnit(money(line, 83, 95)),
    average: perUnit(money(line, 96, 108)),
    close: perUnit(money(line, 109, 121)),
    bestBid: perUnit(money(line, 122, 134)),
    bestAsk: perUnit(money(line, 135, 147)),
    trades: int(line, 148, 152),
    quantity: int(line, 153, 170),
    volume: money(line, 171, 188),
    quoteFactor,
    isin: field(line, 231, 242).trim(),
    distribution: int(line, 243, 245),
    kind: classify(bdi, ticker, specification),
  };
}

/**
 * Incremental parser: feed text in chunks of any size with push(), then call
 * end(). Lines are processed as they complete, so a 700 MB yearly file never
 * has to sit in memory as one string. Rows outside the filters are discarded
 * by looking at two fixed positions, before any full parse.
 */
export class CotahistParser {
  private readonly bdi: Set<string>;
  private readonly markets: Set<string>;
  private readonly kinds: Set<AssetKind>;
  private readonly result: ParseResult = { quotes: [], seenRecords: 0, errors: [] };
  private carry = "";
  private lineNo = 0;

  constructor(options: ParseOptions = {}) {
    this.bdi = new Set(options.bdi ?? DEFAULT_BDI);
    this.markets = new Set(options.marketTypes ?? DEFAULT_MARKETS);
    this.kinds = new Set(options.kinds ?? DEFAULT_KINDS);
  }

  push(chunk: string): void {
    const text = this.carry + chunk;
    let start = 0;
    for (;;) {
      const nl = text.indexOf("\n", start);
      if (nl === -1) break;
      this.line(text.slice(start, nl));
      start = nl + 1;
    }
    this.carry = text.slice(start);
  }

  end(): ParseResult {
    if (this.carry !== "") this.line(this.carry);
    this.carry = "";
    return this.result;
  }

  private line(rawLine: string): void {
    this.lineNo += 1;
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.trim() === "") return;
    const lineNo = this.lineNo;
    const result = this.result;

    const type = line.slice(0, 2);
    // Header/trailer carry only blanks after their last field, which some
    // tools strip; quote records must be complete.
    const minLength = type === "00" ? 31 : type === "99" ? 42 : RECORD_LENGTH;
    if (line.length < minLength) {
      result.errors.push({ line: lineNo, reason: `short record (${line.length} chars)` });
      return;
    }
    result.seenRecords += 1;

    try {
      if (type === "00") {
        result.header = {
          fileName: field(line, 3, 15).trim(),
          origin: field(line, 16, 23).trim(),
          generatedOn: isoDate(field(line, 24, 31)),
        };
      } else if (type === "99") {
        result.declaredRecords = int(line, 32, 42);
      } else if (type === "01") {
        if (!this.bdi.has(field(line, 11, 12)) || !this.markets.has(field(line, 25, 27))) return;
        const quote = parseQuoteRecord(line);
        if (!this.kinds.has(quote.kind)) return;
        result.quotes.push(quote);
      } else {
        result.errors.push({ line: lineNo, reason: `unknown record type "${type}"` });
      }
    } catch (err) {
      result.errors.push({
        line: lineNo,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

/**
 * Parse a whole COTAHIST file's text. Decode the bytes as Latin-1 before
 * calling this (B3 files are not UTF-8). For large files use CotahistParser.
 */
export function parseCotahist(text: string, options: ParseOptions = {}): ParseResult {
  const parser = new CotahistParser(options);
  parser.push(text);
  return parser.end();
}

/**
 * True when the trailer count matches the records seen. B3 is not
 * consistent: the 2025 and 2026 files count only quote records (seen − 2),
 * while the 2023 yearly file counts header and trailer too (seen), as the
 * layout PDF says. Accept either. The small cost: a file missing exactly two
 * lines in the second style would pass, which the per-day row counts in the
 * admin page would still show.
 */
export function isComplete(result: ParseResult): boolean {
  const d = result.declaredRecords;
  if (d === undefined || result.header === undefined) return false;
  return d === result.seenRecords - 2 || d === result.seenRecords;
}

/** B3 daily file name for a trading date, e.g. COTAHIST_D05122026.ZIP. */
export function dailyFileName(date: string): string {
  const [y, m, d] = date.split("-");
  return `COTAHIST_D${d}${m}${y}.ZIP`;
}

/** B3 yearly file name, e.g. COTAHIST_A2025.ZIP. */
export function yearlyFileName(year: number): string {
  return `COTAHIST_A${year}.ZIP`;
}

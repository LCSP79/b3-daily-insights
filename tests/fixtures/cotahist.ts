/**
 * Builds COTAHIST records in B3's fixed-width layout for tests.
 * Positions follow SeriesHistoricas_Layout.pdf (1-based, inclusive).
 * Real-file fixtures replace these in Phase 2 once B3 downloads work.
 */

type Spec = { start: number; end: number; value: string | number; numeric?: boolean };

function place(buf: string[], { start, end, value, numeric }: Spec) {
  const width = end - start + 1;
  const text = String(value);
  const padded = numeric ? text.padStart(width, "0") : text.padEnd(width, " ");
  if (padded.length !== width) throw new Error(`value "${text}" too wide for ${start}-${end}`);
  for (let i = 0; i < width; i++) buf[start - 1 + i] = padded[i]!;
}

const cents = (v: number) => Math.round(v * 100);

export interface QuoteFields {
  date: string; // YYYYMMDD
  bdi: string;
  ticker: string;
  market?: string;
  name?: string;
  spec: string;
  open: number;
  high: number;
  low: number;
  avg: number;
  close: number;
  bid?: number;
  ask?: number;
  trades: number;
  qty: number;
  volume: number;
  factor?: number;
  isin?: string;
  dist?: number;
}

export function quoteRecord(f: QuoteFields): string {
  const buf = Array<string>(245).fill(" ");
  const specs: Spec[] = [
    { start: 1, end: 2, value: "01" },
    { start: 3, end: 10, value: f.date },
    { start: 11, end: 12, value: f.bdi },
    { start: 13, end: 24, value: f.ticker },
    { start: 25, end: 27, value: f.market ?? "010" },
    { start: 28, end: 39, value: f.name ?? f.ticker.slice(0, 4) },
    { start: 40, end: 49, value: f.spec },
    { start: 50, end: 52, value: "" },
    { start: 53, end: 56, value: "R$" },
    { start: 57, end: 69, value: cents(f.open), numeric: true },
    { start: 70, end: 82, value: cents(f.high), numeric: true },
    { start: 83, end: 95, value: cents(f.low), numeric: true },
    { start: 96, end: 108, value: cents(f.avg), numeric: true },
    { start: 109, end: 121, value: cents(f.close), numeric: true },
    { start: 122, end: 134, value: cents(f.bid ?? f.close), numeric: true },
    { start: 135, end: 147, value: cents(f.ask ?? f.close), numeric: true },
    { start: 148, end: 152, value: f.trades, numeric: true },
    { start: 153, end: 170, value: f.qty, numeric: true },
    { start: 171, end: 188, value: cents(f.volume), numeric: true },
    { start: 189, end: 201, value: 0, numeric: true },
    { start: 202, end: 202, value: 0, numeric: true },
    { start: 203, end: 210, value: "99991231" },
    { start: 211, end: 217, value: f.factor ?? 1, numeric: true },
    { start: 218, end: 230, value: 0, numeric: true },
    { start: 231, end: 242, value: f.isin ?? "BRXXXXACNOR0" },
    { start: 243, end: 245, value: f.dist ?? 100, numeric: true },
  ];
  specs.forEach((s) => place(buf, s));
  return buf.join("");
}

export function headerRecord(fileName: string, generatedOn: string): string {
  const buf = Array<string>(245).fill(" ");
  place(buf, { start: 1, end: 2, value: "00" });
  place(buf, { start: 3, end: 15, value: fileName });
  place(buf, { start: 16, end: 23, value: "BOVESPA" });
  place(buf, { start: 24, end: 31, value: generatedOn });
  return buf.join("");
}

export function trailerRecord(fileName: string, generatedOn: string, total: number): string {
  const buf = Array<string>(245).fill(" ");
  place(buf, { start: 1, end: 2, value: "99" });
  place(buf, { start: 3, end: 15, value: fileName });
  place(buf, { start: 16, end: 23, value: "BOVESPA" });
  place(buf, { start: 24, end: 31, value: generatedOn });
  place(buf, { start: 32, end: 42, value: total, numeric: true });
  return buf.join("");
}

/**
 * A small daily file for 04/12/2026 with a mix of kept and filtered rows.
 * Trailer counts quote records only, as real B3 files do.
 */
export function sampleDailyFile(): string {
  const date = "20261204";
  const rows = [
    quoteRecord({
      date,
      bdi: "02",
      ticker: "BBAS3",
      name: "BRASIL",
      spec: "ON      NM",
      open: 16.1,
      high: 16.42,
      low: 15.98,
      avg: 16.2,
      close: 16.35,
      trades: 41230,
      qty: 38_500_100,
      volume: 623_701_620.5,
      isin: "BRBBASACNOR3",
    }),
    quoteRecord({
      date,
      bdi: "02",
      ticker: "BBDC4",
      name: "BRADESCO",
      spec: "PN  EJ  N1",
      open: 14.5,
      high: 14.81,
      low: 14.41,
      avg: 14.66,
      close: 14.77,
      trades: 30112,
      qty: 41_002_300,
      volume: 601_093_718.0,
    }),
    quoteRecord({
      date,
      bdi: "02",
      ticker: "TAEE11",
      name: "TAESA",
      spec: "UNT     N2",
      open: 36.0,
      high: 36.4,
      low: 35.8,
      avg: 36.1,
      close: 36.22,
      trades: 8000,
      qty: 1_200_000,
      volume: 43_320_000,
    }),
    quoteRecord({
      date,
      bdi: "12",
      ticker: "XPML11",
      name: "XP MALLS",
      spec: "CI",
      open: 84.9,
      high: 85.6,
      low: 84.5,
      avg: 85.1,
      close: 85.4,
      trades: 6020,
      qty: 210_000,
      volume: 17_871_000,
    }),
    quoteRecord({
      date,
      bdi: "14",
      ticker: "GOLD11",
      name: "TREND OURO",
      spec: "CI",
      open: 22.4,
      high: 22.7,
      low: 22.3,
      avg: 22.55,
      close: 22.61,
      trades: 5100,
      qty: 900_000,
      volume: 20_295_000,
    }),
    // Quoted per 1000 units (FATCOT = 1000): 1234.56 per lot → 1.23456 per unit.
    quoteRecord({
      date,
      bdi: "02",
      ticker: "OLDQ3",
      name: "OLD QUOTE",
      spec: "ON",
      open: 1234.56,
      high: 1234.56,
      low: 1234.56,
      avg: 1234.56,
      close: 1234.56,
      trades: 1,
      qty: 1000,
      volume: 1234.56,
      factor: 1000,
    }),
    // Filtered out: fractional market, option, and a forward.
    quoteRecord({
      date,
      bdi: "96",
      ticker: "BBAS3F",
      market: "020",
      spec: "ON      NM",
      open: 16.1,
      high: 16.42,
      low: 15.98,
      avg: 16.2,
      close: 16.34,
      trades: 900,
      qty: 12_000,
      volume: 194_400,
    }),
    quoteRecord({
      date,
      bdi: "78",
      ticker: "BBASA170",
      market: "070",
      spec: "ON      NM",
      open: 0.5,
      high: 0.6,
      low: 0.4,
      avg: 0.5,
      close: 0.55,
      trades: 10,
      qty: 1000,
      volume: 500,
    }),
    quoteRecord({
      date,
      bdi: "02",
      ticker: "BBAS3T",
      market: "030",
      spec: "ON      NM",
      open: 16.4,
      high: 16.4,
      low: 16.4,
      avg: 16.4,
      close: 16.4,
      trades: 1,
      qty: 100,
      volume: 1640,
    }),
  ];
  const name = "COTAHIST.2026";
  return (
    [headerRecord(name, date), ...rows, trailerRecord(name, date, rows.length)].join("\r\n") +
    "\r\n"
  );
}

/** Seed holdings with plausible closes for 03/12 and 04/12/2026. */
export const SEED_PRICES_D1: Record<string, number> = {
  BBAS3: 16.0,
  BBDC4: 14.5,
  RENT3: 33.0,
  B3SA3: 14.0,
  ECOR3: 6.5,
  LREN3: 10.2,
  RADL3: 15.2,
  AZZA3: 15.0,
  TFCO4: 9.4,
  USIM3: 4.8,
  MRVE3: 4.5,
  PLPL3: 3.7,
  PGMN3: 2.4,
  TRXF11: 53.0,
  XPML11: 85.0,
  GOLD11: 22.4,
  AXIA3: 48.0,
  MCCI11: 90.0,
  MXRF11: 8.7,
  TGAR11: 30.0,
  GARE11: 8.0,
  PVBI11: 61.0,
  GGRC11: 8.1,
};
export const SEED_PRICES_D2: Record<string, number> = {
  ...SEED_PRICES_D1,
  BBAS3: 16.35,
  RENT3: 35.0,
  PLPL3: 3.5,
  GOLD11: 22.61,
};

/** Distinct 12-character ISIN per ticker; TRXF11 uses its real one. */
export function fixtureIsin(ticker: string): string {
  if (ticker === "TRXF11") return "BRTRXFCTF003";
  return `BR${ticker.slice(0, 4)}T${ticker.slice(4)}`.padEnd(12, "0").slice(0, 12);
}

/** A COTAHIST file (header, quotes, trailer) for one or more days of closes. */
export function cotahistFile(days: { date: string; prices: Record<string, number> }[]): string {
  const rows = days.flatMap(({ date, prices }) =>
    Object.entries(prices).map(([ticker, close]) =>
      quoteRecord({
        date,
        bdi: ticker.endsWith("11") ? (ticker === "GOLD11" ? "14" : "12") : "02",
        ticker,
        spec: ticker.endsWith("11") ? "CI" : "ON      NM",
        open: close,
        high: close,
        low: close,
        avg: close,
        close,
        trades: 100,
        qty: 10_000,
        volume: close * 10_000,
        isin: fixtureIsin(ticker),
      }),
    ),
  );
  const d = days[0]!.date;
  return (
    [
      headerRecord("COTAHIST.2026", d),
      ...rows,
      trailerRecord("COTAHIST.2026", d, rows.length),
    ].join("\r\n") + "\r\n"
  );
}

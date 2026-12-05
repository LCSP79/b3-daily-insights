import { describe, expect, it } from "vitest";
import { computePositions, type Transaction } from "@/core/positions";
import { buildDailyPosition, type Quote } from "@/core/report";

const tx = (ticker: string, assetClass: string, qty: number, price: number): Transaction => ({
  account: "XP",
  ticker,
  assetClass,
  tradeDate: "2026-11-03",
  type: "buy",
  quantity: qty,
  unitPrice: price,
  fees: 0,
});

const positions = computePositions([
  tx("BBAS3", "stock", 400, 15.85),
  tx("BBDC4", "stock", 200, 13.92),
  tx("XPML11", "fii", 20, 89.425),
  tx("GOLD11", "etf", 1000, 23.54),
]);

const session = "2026-12-04";
const quotes = new Map<string, Quote>([
  ["BBAS3", { date: session, close: 16.35, prevClose: 16.0 }],
  ["BBDC4", { date: session, close: 14.77, prevClose: 14.5 }],
  ["XPML11", { date: session, close: 85.4, prevClose: 85.0 }],
  ["GOLD11", { date: "2026-12-03", close: 22.61 }], // stale
]);

describe("buildDailyPosition", () => {
  const r = buildDailyPosition({ sessionDate: session, positions, quotes });

  it("values each holding and computes P&L against average cost", () => {
    const bbas3 = r.rows.find((x) => x.ticker === "BBAS3")!;
    expect(bbas3.marketValue).toBeCloseTo(6540, 6);
    expect(bbas3.pnl).toBeCloseTo(6540 - 6340, 6);
    expect(bbas3.pnlPct).toBeCloseTo(200 / 6340, 10);
    expect(bbas3.dayChangePct).toBeCloseTo(16.35 / 16 - 1, 10);
    expect(bbas3.dayChangeValue).toBeCloseTo(0.35 * 400, 6);
  });

  it("orders rows by class then value, with subtotals per class", () => {
    expect(r.rows.map((x) => x.ticker)).toEqual(["BBAS3", "BBDC4", "XPML11", "GOLD11"]);
    expect(r.byClass.map((c) => c.assetClass)).toEqual(["stock", "fii", "etf"]);
    const stocks = r.byClass[0]!;
    expect(stocks.marketValue).toBeCloseTo(6540 + 2954, 6);
  });

  it("weights add up to 100% overall and within each class", () => {
    expect(r.rows.reduce((s, x) => s + x.weight, 0)).toBeCloseTo(1, 10);
    const stockWeights = r.rows
      .filter((x) => x.assetClass === "stock")
      .reduce((s, x) => s + x.weightInClass, 0);
    expect(stockWeights).toBeCloseTo(1, 10);
  });

  it("flags stale prices, skips their day change, still values them", () => {
    const gold = r.rows.find((x) => x.ticker === "GOLD11")!;
    expect(gold.stalePrice).toBe(true);
    expect(gold.dayChangePct).toBeNull();
    expect(gold.marketValue).toBeCloseTo(22610, 6);
    expect(r.missingPrices).toEqual(["GOLD11"]);
  });

  it("reports the day change as unknown when there is no previous close", () => {
    const noPrev = new Map<string, Quote>(
      [...quotes].map(([t, q]) => [t, { date: q.date, close: q.close }]),
    );
    const r4 = buildDailyPosition({ sessionDate: session, positions, quotes: noPrev });
    expect(r4.total.dayChangeValue).toBeNull();
    expect(r4.total.dayChangePct).toBeNull();
    expect(r4.rows.every((x) => x.dayChangePct === null)).toBe(true);
  });

  it("falls back to cost when there is no price at all", () => {
    const r2 = buildDailyPosition({ sessionDate: session, positions, quotes: new Map() });
    expect(r2.total.marketValue).toBeCloseTo(r2.total.costBasis, 6);
    expect(r2.rows.every((x) => x.pnl === null)).toBe(true);
    expect(r2.missingPrices).toHaveLength(4);
  });

  it("totals: value, P&L and day change", () => {
    const value = 6540 + 2954 + 1708 + 22610;
    const cost = 6340 + 2784 + 1788.5 + 23540;
    expect(r.total.marketValue).toBeCloseTo(value, 6);
    expect(r.total.pnl).toBeCloseTo(value - cost, 6);
    const day = 0.35 * 400 + 0.27 * 200 + 0.4 * 20;
    expect(r.total.dayChangeValue).toBeCloseTo(day, 6);
    expect(r.total.dayChangePct).toBeCloseTo(day / (value - day), 10);
  });

  it("adds income received to total return", () => {
    const r3 = buildDailyPosition({
      sessionDate: session,
      positions,
      quotes,
      incomeReceived: new Map([["XPML11", 16]]),
    });
    const x = r3.rows.find((y) => y.ticker === "XPML11")!;
    expect(x.totalReturnPct).toBeCloseTo((1708 - 1788.5 + 16) / 1788.5, 10);
  });
});

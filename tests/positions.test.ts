import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computePositions, openPositions, PositionError, type Transaction } from "@/core/positions";
import { parseTransactionsCsv } from "@/core/seed";

const base = { account: "XP", assetClass: "stock", fees: 0 } as const;
const buy = (ticker: string, date: string, qty: number, price: number, fees = 0): Transaction => ({
  ...base,
  ticker,
  tradeDate: date,
  type: "buy",
  quantity: qty,
  unitPrice: price,
  fees,
});
const sell = (ticker: string, date: string, qty: number, price: number, fees = 0): Transaction => ({
  ...base,
  ticker,
  tradeDate: date,
  type: "sell",
  quantity: qty,
  unitPrice: price,
  fees,
});

describe("average cost", () => {
  it("averages buys", () => {
    const [p] = computePositions([
      buy("AAAA3", "2026-01-02", 100, 10),
      buy("AAAA3", "2026-01-03", 300, 14),
    ]);
    expect(p!.quantity).toBe(400);
    expect(p!.avgCost).toBeCloseTo(13, 10);
    expect(p!.costBasis).toBeCloseTo(5200, 10);
  });

  it("sells keep the average and realize P&L", () => {
    const [p] = computePositions([
      buy("AAAA3", "2026-01-02", 100, 10),
      buy("AAAA3", "2026-01-03", 100, 20),
      sell("AAAA3", "2026-01-04", 50, 25),
    ]);
    expect(p!.quantity).toBe(150);
    expect(p!.avgCost).toBeCloseTo(15, 10);
    expect(p!.realizedPnl).toBeCloseTo(500, 10); // 50 × (25 − 15)
    expect(p!.realized).toHaveLength(1);
  });

  it("closing a position resets cost, and a new buy starts a new holding period", () => {
    const [p] = computePositions([
      buy("AAAA3", "2026-01-02", 100, 10),
      sell("AAAA3", "2026-02-02", 100, 12),
      buy("AAAA3", "2026-03-02", 100, 8),
    ]);
    expect(p!.quantity).toBe(100);
    expect(p!.avgCost).toBeCloseTo(8, 10);
    expect(p!.realizedPnl).toBeCloseTo(200, 10);
    expect(p!.firstBuyDate).toBe("2026-03-02");
  });

  it("excludes fees from the average by default (matches XP) and tracks them", () => {
    const [p] = computePositions([buy("AAAA3", "2026-01-02", 100, 10, 5)]);
    expect(p!.avgCost).toBe(10);
    expect(p!.feesPaid).toBe(5);
  });

  it("includes fees in the average and P&L when asked (tax view)", () => {
    const [p] = computePositions(
      [buy("AAAA3", "2026-01-02", 100, 10, 5), sell("AAAA3", "2026-01-05", 100, 11, 5)],
      { includeFeesInCost: true },
    );
    expect(p!.realizedPnl).toBeCloseTo(100 * (11 - 10.05) - 5, 10);
  });

  it("processes same-day buys before sells regardless of input order", () => {
    const [p] = computePositions([
      sell("AAAA3", "2026-01-02", 100, 11),
      buy("AAAA3", "2026-01-02", 100, 10),
    ]);
    expect(p!.quantity).toBe(0);
    expect(p!.realizedPnl).toBeCloseTo(100, 10);
  });

  it("rejects selling more than held", () => {
    expect(() =>
      computePositions([buy("AAAA3", "2026-01-02", 100, 10), sell("AAAA3", "2026-01-03", 101, 10)]),
    ).toThrow(PositionError);
  });

  it("respects asOf", () => {
    const txs = [buy("AAAA3", "2026-01-02", 100, 10), buy("AAAA3", "2026-02-02", 100, 20)];
    expect(computePositions(txs, { asOf: "2026-01-31" })[0]!.quantity).toBe(100);
  });
});

describe("corporate events", () => {
  it("split multiplies quantity and divides the average; cost basis unchanged", () => {
    const [p] = computePositions([
      buy("AAAA3", "2026-01-02", 100, 30),
      {
        ...base,
        ticker: "AAAA3",
        tradeDate: "2026-03-01",
        type: "split",
        quantity: 0,
        unitPrice: 0,
        ratio: 3,
      },
    ]);
    expect(p!.quantity).toBe(300);
    expect(p!.avgCost).toBeCloseTo(10, 10);
    expect(p!.costBasis).toBeCloseTo(3000, 10);
  });

  it("reverse split (grupamento 10:1)", () => {
    const [p] = computePositions([
      buy("AAAA3", "2026-01-02", 1000, 0.5),
      {
        ...base,
        ticker: "AAAA3",
        tradeDate: "2026-03-01",
        type: "reverse_split",
        quantity: 0,
        unitPrice: 0,
        ratio: 0.1,
      },
    ]);
    expect(p!.quantity).toBeCloseTo(100, 10);
    expect(p!.avgCost).toBeCloseTo(5, 10);
  });

  it("bonus shares add quantity at the declared cost", () => {
    const [p] = computePositions([
      buy("AAAA3", "2026-01-02", 100, 22),
      {
        ...base,
        ticker: "AAAA3",
        tradeDate: "2026-04-01",
        type: "bonus",
        quantity: 10,
        unitPrice: 11,
      },
    ]);
    expect(p!.quantity).toBe(110);
    expect(p!.costBasis).toBeCloseTo(2310, 10);
    expect(p!.avgCost).toBeCloseTo(21, 10);
  });

  it("bonus by ratio applies to whatever is held that day", () => {
    const [p] = computePositions([
      buy("AAAA3", "2026-01-02", 200, 21),
      {
        ...base,
        ticker: "AAAA3",
        tradeDate: "2026-04-01",
        type: "bonus",
        quantity: 0,
        unitPrice: 0,
        ratio: 1.05,
      },
    ]);
    expect(p!.quantity).toBeCloseTo(210, 10);
    expect(p!.costBasis).toBeCloseTo(4200, 10);
    expect(p!.avgCost).toBeCloseTo(20, 10);
  });

  it("opening balance seeds a position without history", () => {
    const [p] = computePositions([
      {
        ...base,
        ticker: "AAAA3",
        tradeDate: "2026-01-01",
        type: "opening_balance",
        quantity: 200,
        unitPrice: 12.5,
      },
      buy("AAAA3", "2026-01-05", 200, 13.5),
    ]);
    expect(p!.avgCost).toBeCloseTo(13, 10);
  });

  it("rejects invalid ratios", () => {
    expect(() =>
      computePositions([
        buy("AAAA3", "2026-01-02", 100, 30),
        {
          ...base,
          ticker: "AAAA3",
          tradeDate: "2026-03-01",
          type: "split",
          quantity: 0,
          unitPrice: 0,
          ratio: 0.5,
        },
      ]),
    ).toThrow(/ratio/);
  });
});

describe("XP seed reconciliation", () => {
  const text = readFileSync(join(process.cwd(), "data/seed/transactions_seed.csv"), "utf8");
  const seed = parseTransactionsCsv(text);
  const positions = computePositions(seed.transactions);
  const open = Object.fromEntries(openPositions(positions).map((p) => [p.ticker, p]));

  it("parses without errors and has nothing pending", () => {
    expect(seed.errors).toEqual([]);
    expect(seed.pending).toEqual([]);
  });

  // Quantities and average prices from XP's position screen of 06/12/2026.
  it.each([
    ["GOLD11", 1300, 22.95],
    ["BBAS3", 400, 15.85],
    ["AXIA3", 100, 47.93],
    ["BBDC4", 200, 13.92],
    ["RENT3", 100, 27.98],
    ["B3SA3", 100, 13.32],
    ["ECOR3", 100, 5.42],
    ["LREN3", 100, 9.6],
    ["RADL3", 100, 14.35],
    ["AZZA3", 100, 14.42],
    ["TFCO4", 100, 9.34],
    ["USIM3", 100, 4.86],
    ["MRVE3", 100, 4.37],
    ["PLPL3", 100, 4.13],
    ["PGMN3", 100, 2.34],
    ["TRXF11", 60, 55.99],
    ["XPML11", 30, 88.28],
    ["MCCI11", 12, 88.62],
    ["MXRF11", 120, 8.69],
    ["TGAR11", 35, 31.36],
    ["GARE11", 130, 8.05],
    ["PVBI11", 15, 62.21],
    ["GGRC11", 110, 8.2],
    // Binance, from the app on 06/12/2026 (value + unrealized loss).
    ["BTC", 0.04206429, 554826.91],
    ["ETH", 0.28958468, 14938.74],
  ])("%s: %i units at R$ %f", (ticker, qty, avg) => {
    expect(open[ticker]!.quantity).toBe(qty);
    expect(Math.abs(open[ticker]!.avgCost - avg)).toBeLessThanOrEqual(0.005);
  });

  it("holds 23 XP positions plus BTC and ETH at Binance", () => {
    expect(Object.keys(open)).toHaveLength(25);
  });

  it("records the closed BBAS3 trade of Aug/Sep 2026 (gross, before fees)", () => {
    const bbas3 = positions.find((p) => p.ticker === "BBAS3")!;
    expect(bbas3.realized).toHaveLength(1);
    expect(bbas3.realizedPnl).toBeCloseTo(300 * (22.32 - 18.66), 6); // R$ 1.098,00
    expect(bbas3.firstBuyDate).toBe("2026-11-03");
  });
});

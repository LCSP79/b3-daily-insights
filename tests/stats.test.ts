import { describe, expect, it } from "vitest";
import { betaOf, rsiWilder } from "@/core/stats";

const day = (i: number) => `2026-01-${String(i + 1).padStart(2, "0")}`;

describe("beta against the market", () => {
  it("is 2 when the stock moves twice as much as the market every day", () => {
    const bench = [100];
    const asset = [50];
    const moves = [0.01, -0.02, 0.015, -0.005, 0.02, -0.01];
    for (let i = 0; i < 24; i++) {
      const m = moves[i % moves.length]!;
      bench.push(bench.at(-1)! * (1 + m));
      asset.push(asset.at(-1)! * (1 + 2 * m));
    }
    const s = (xs: number[]) => xs.map((adjClose, i) => ({ date: day(i), adjClose }));
    expect(betaOf(s(asset), s(bench), day(0), 10)).toBeCloseTo(2, 9);
  });

  it("uses only days both traded, and needs enough of them", () => {
    const asset = [10, 11, 12].map((adjClose, i) => ({ date: day(i), adjClose }));
    const bench = [100, 101].map((adjClose, i) => ({ date: day(i), adjClose }));
    expect(betaOf(asset, bench, day(0), 2)).toBeNull();
  });
});

describe("relative strength index (Wilder, 14)", () => {
  it("is 100 after only rises and 0 after only falls", () => {
    const up = Array.from({ length: 20 }, (_, i) => 10 + i);
    expect(rsiWilder(up)).toBe(100);
    expect(rsiWilder([...up].reverse())).toBe(0);
  });

  it("matches the textbook example", () => {
    // Wilder's sample closes: 14 changes, average gain 0.2386, average loss
    // 0.1000 → RS 2.386 → RSI 70.46 (StockCharts rounds its table to 70.53).
    const closes = [
      44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61,
      46.28, 46.28,
    ];
    expect(rsiWilder(closes)).toBeCloseTo(70.464, 2);
  });

  it("needs more closes than the period", () => {
    expect(rsiWilder([1, 2, 3], 14)).toBeNull();
  });
});

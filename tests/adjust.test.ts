import { describe, expect, it } from "vitest";
import { adjustSeries, eventFactor, periodReturn, rangeOver, type Bar } from "@/core/adjust";

const bars: Bar[] = [
  { date: "2026-01-02", close: 20 },
  { date: "2026-01-05", close: 20 },
  { date: "2026-01-06", close: 19 }, // ex-dividend of R$ 1,00 (prev close 20 → factor 0.95)
  { date: "2026-01-07", close: 19.5 },
  { date: "2026-01-08", close: 9.75 }, // 1:2 split (factor 0.5)
  { date: "2026-01-09", close: 10 },
];

describe("eventFactor", () => {
  it("cash: 1 − amount / previous close", () => {
    expect(eventFactor({ exDate: "x", kind: "cash", amountPerUnit: 1 }, 20)).toBeCloseTo(0.95, 12);
  });
  it("split: 1 / ratio; reverse split works too", () => {
    expect(eventFactor({ exDate: "x", kind: "split", ratio: 2 }, 10)).toBe(0.5);
    expect(eventFactor({ exDate: "x", kind: "split", ratio: 0.1 }, 10)).toBeCloseTo(10, 12);
  });
  it("ignores cash events with no prior price, rejects impossible ones", () => {
    expect(eventFactor({ exDate: "x", kind: "cash", amountPerUnit: 1 }, undefined)).toBe(1);
    expect(() => eventFactor({ exDate: "x", kind: "cash", amountPerUnit: 25 }, 20)).toThrow();
  });
});

describe("adjustSeries", () => {
  const actions = [
    { exDate: "2026-01-06", kind: "cash" as const, amountPerUnit: 1 },
    { exDate: "2026-01-08", kind: "split" as const, ratio: 2 },
  ];
  const adj = adjustSeries(bars, actions);

  it("leaves the latest prices untouched", () => {
    expect(adj.at(-1)!.adjClose).toBe(10);
    expect(adj.at(-2)!.adjClose).toBe(9.75);
  });

  it("applies only the split to prices between the two events", () => {
    expect(adj[2]!.adjClose).toBeCloseTo(9.5, 12); // 19 × 0.5
    expect(adj[3]!.adjClose).toBeCloseTo(9.75, 12);
  });

  it("applies both factors before the dividend", () => {
    expect(adj[0]!.adjClose).toBeCloseTo(20 * 0.95 * 0.5, 12); // 9.5
    expect(adj[0]!.factor).toBeCloseTo(0.475, 12);
  });

  it("a flat total return through ex-date: dividend reinvested equals no change", () => {
    // 20 → 19 + R$1 dividend is a 0% total return.
    expect(periodReturn(adj, "2026-01-05", "2026-01-06")).toBeCloseTo(0, 12);
  });

  it("price-only series adjusts for splits but not cash", () => {
    const priceOnly = adjustSeries(bars, actions, { includeCash: false });
    expect(priceOnly[0]!.adjClose).toBeCloseTo(10, 12);
    expect(periodReturn(priceOnly, "2026-01-05", "2026-01-06")).toBeCloseTo(-0.05, 12);
  });

  it("is order-independent for inputs", () => {
    const shuffled = adjustSeries([...bars].reverse(), [...actions].reverse());
    expect(shuffled.map((b) => b.adjClose)).toEqual(adj.map((b) => b.adjClose));
  });
});

describe("periodReturn and rangeOver", () => {
  const adj = adjustSeries(bars, [{ exDate: "2026-01-08", kind: "split", ratio: 2 }]);

  it("uses the last bar on or before each date", () => {
    // From 2026-01-03 (holiday-like gap) uses 01-02; adjusted 10 → 10 = 0%.
    expect(periodReturn(adj, "2026-01-03", "2026-01-09")).toBeCloseTo(0, 12);
    expect(periodReturn(adj, "2025-12-01", "2026-01-09")).toBeNull();
  });

  it("finds the low and high in a window", () => {
    expect(rangeOver(adj, "2026-01-01", "2026-01-09")).toEqual({
      low: 9.5,
      high: 10,
      lowDate: "2026-01-06",
      highDate: "2026-01-02",
    });
  });
});

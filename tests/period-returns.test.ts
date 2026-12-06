import { describe, expect, it } from "vitest";
import { periodResult, periodStarts, sumResults } from "@/core/period-returns";

describe("period result", () => {
  it("is the plain change when nothing moved in or out", () => {
    const r = periodResult({
      from: "2026-11-30",
      to: "2026-12-04",
      start: 1000,
      end: 1050,
      flows: [],
    });
    expect(r.gain).toBe(50);
    expect(r.pct).toBeCloseTo(0.05, 9);
  });

  it("does not count a purchase as gain", () => {
    // Bought 500 half-way through, ended at 1600: 100 of real gain.
    const r = periodResult({
      from: "2026-11-30",
      to: "2026-12-10",
      start: 1000,
      end: 1600,
      flows: [{ date: "2026-12-05", amount: 500 }],
    });
    expect(r.gain).toBeCloseTo(100, 9);
    expect(r.pct).toBeCloseTo(100 / 1250, 9);
  });

  it("does not count a sale as loss, and adds proventos", () => {
    const r = periodResult({
      from: "2026-12-03",
      to: "2026-12-04",
      start: 1000,
      end: 480,
      flows: [{ date: "2026-12-04", amount: -500 }],
      income: 10,
    });
    expect(r.gain).toBeCloseTo(-10, 9);
    expect(r.pct).toBeCloseTo(-0.01, 9);
  });

  it("starts from zero for something bought inside the period", () => {
    const r = periodResult({
      from: "2025-12-31",
      to: "2026-12-31",
      start: 0,
      end: 110,
      flows: [{ date: "2025-12-31", amount: 100 }],
    });
    expect(r.pct).toBeCloseTo(0.1, 9);
  });

  it("adds groups by money, not by averaging %", () => {
    const a = periodResult({
      from: "2026-12-03",
      to: "2026-12-04",
      start: 100,
      end: 110,
      flows: [],
    });
    const b = periodResult({
      from: "2026-12-03",
      to: "2026-12-04",
      start: 900,
      end: 900,
      flows: [],
    });
    expect(sumResults([a, b]).pct).toBeCloseTo(0.01, 9);
  });

  it("picks the previous session, last month's end and last year's end", () => {
    expect(periodStarts("2026-12-04", "2026-12-03")).toEqual({
      day: "2026-12-03",
      month: "2026-11-30",
      year: "2025-12-31",
      l12m: "2025-12-04",
    });
    expect(periodStarts("2026-01-05", "2026-01-02").month).toBe("2025-12-31");
    expect(periodStarts("2026-12-04", "2026-12-03").l12m).toBe("2025-12-04");
    expect(periodStarts("2028-02-29", "2028-02-28").l12m).toBe("2027-02-28");
  });
});

import { describe, expect, it } from "vitest";
import { reconcile } from "@/server/portfolio";
import type { PeriodTable } from "@/server/class-returns";

const r = (gain: number, base: number) => ({ gain, base, pct: base ? gain / base : null });
const cls = (key: string, value: number, cost: number) => ({
  key,
  label: key,
  value,
  day: r(0, 0),
  month: r(0, 0),
  year: r(0, 0),
  l12m: r(0, 0),
  vsCost: r(value - cost, cost),
});

describe("reconciliation of patrimônio − aportes", () => {
  it("splits the result and leaves the unexplained part last, summing to the gain", () => {
    const t = {
      classes: [
        cls("stock", 1_100, 1_000),
        cls("fii", 480, 500),
        cls("fixed_income", 2_050, 2_000),
      ],
      ledger: { realized: 30, fees: 5, income: 40 },
    } as unknown as PeriodTable;
    const lines = reconcile(200, t);
    const by = Object.fromEntries(lines.map((l) => [l.key, l.value]));
    expect(by).toEqual({
      positions: 80,
      fixedIncome: 50,
      income: 40,
      realized: 30,
      fees: -5,
      other: 5,
    });
    expect(lines.reduce((s, l) => s + l.value, 0)).toBeCloseTo(200, 9);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  accrueByCdi,
  annualFromDaily,
  cdiShadow,
  dailyFromAnnual,
  monthEnds,
  xirr,
  xirrFlows,
  type CashFlow,
  type DailyRate,
} from "@/core/finance";
import { parseCsv } from "@/core/csv";

const cdi: DailyRate[] = parseCsv(
  readFileSync(join(process.cwd(), "tests/fixtures/cdi-bcb-2025-2026.csv"), "utf8"),
).map((r) => ({ date: r.date!, value: Number(r.value) }));

const flows: CashFlow[] = parseCsv(
  readFileSync(join(process.cwd(), "data/seed/cash_flows_seed.csv"), "utf8"),
).map((r) => ({ date: r.date!, amount: (r.type === "retirada" ? -1 : 1) * Number(r.amount) }));

describe("CDI shadow portfolio — reproduces the owner's workbook (v8)", () => {
  const shadow = cdiShadow(flows, cdi);
  const at = (d: string) => shadow.find((p) => p.date === d)!;

  it.each([
    ["2025-12-31", 99981.75, 105368.85547313356],
    ["2026-06-30", 214981.75, 230255.88054468966],
    ["2026-12-04", 249981.75, 279633.98781647626],
  ])("%s: contributed %f, value %f", (date, contributed, value) => {
    expect(at(date).contributed).toBeCloseTo(contributed, 6);
    expect(Math.abs(at(date).value - value)).toBeLessThan(1); // acceptance: within R$ 1
  });

  it("month-end points start in May 2025", () => {
    const m = monthEnds(shadow);
    expect(m[0]!.date).toBe("2025-05-30");
    expect(m.find((p) => p.date === "2026-11-30")).toBeDefined();
  });
});

describe("rates", () => {
  it("converts daily ⇄ annual over 252 days", () => {
    expect(annualFromDaily(0.050788)).toBeCloseTo(0.1365, 3);
    expect(dailyFromAnnual(0.1365)).toBeCloseTo(0.050788, 5);
  });

  it("accrues a value at a % of CDI between two dates", () => {
    const v = accrueByCdi(10_000, "2026-12-01", "2026-12-03", 0.815, cdi);
    expect(v).toBeCloseTo(10_000 * (1 + 0.00050788 * 0.815) ** 2, 6);
  });
});

describe("xirr", () => {
  it("is 10% for -100 → +110 after one year", () => {
    expect(
      xirr([
        { date: "2025-01-01", amount: -100 },
        { date: "2026-01-01", amount: 110 },
      ]),
    ).toBeCloseTo(0.1, 6);
  });

  it("returns null without a sign change", () => {
    expect(
      xirr([
        { date: "2025-01-01", amount: -100 },
        { date: "2026-01-01", amount: -10 },
      ]),
    ).toBeNull();
  });

  it("CDI shadow's XIRR equals the CDI's annual rate over the period (~14,2% a.a.)", () => {
    const end = cdiShadow(flows, cdi).find((p) => p.date === "2026-12-04")!;
    const r = xirr(xirrFlows(flows, end.date, end.value))!;
    expect(r).toBeGreaterThan(0.135);
    expect(r).toBeLessThan(0.15);
  });

  it("owner's portfolio on 04/12/2026 (R$ 256.851) returned ~3,3% a.a.", () => {
    const r = xirr(xirrFlows(flows, "2026-12-04", 256_851))!;
    expect(r).toBeCloseTo(0.033, 2);
  });
});

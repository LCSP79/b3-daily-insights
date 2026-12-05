import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseFixedIncomeCsv, valueFixedIncome } from "@/core/fixed-income";

const lots = parseFixedIncomeCsv(
  readFileSync(join(process.cwd(), "data/seed/fixed_income_seed.csv"), "utf8"),
);

describe("fixed income seed", () => {
  it("parses rates, flags and XP values", () => {
    expect(lots).toHaveLength(13);
    expect(new Set(lots.map((l) => l.id)).size).toBe(13);
    const vw = lots.find((l) => l.issuer === "Banco Volkswagen")!;
    expect(vw.pctOfCdi).toBeCloseTo(1.0025, 6);
    expect(vw.taxExempt).toBe(false);
    expect(lots.find((l) => l.status === "redeemed")!.lastValue).toBeUndefined();
  });

  it("totals XP's figures on 04/12/2026 (fixed income + cash)", () => {
    const v = valueFixedIncome(lots, "2026-12-04", []);
    expect(v.every((x) => x.basis === "xp")).toBe(true);
    const total = v.reduce((s, x) => s + x.value, 0);
    expect(total).toBeCloseTo(174_640.05 + 2_515.77, 2);
  });

  it("accrues after XP's date and stops at maturity", () => {
    const cdi = [
      { date: "2026-12-07", value: 0.05 },
      { date: "2026-12-15", value: 0.05 },
      { date: "2026-12-16", value: 0.05 },
    ];
    const v = valueFixedIncome(lots, "2026-12-16", cdi);
    const bndes = v.find((x) => x.lot.applicationDate === "2026-04-30")!;
    expect(bndes.basis).toBe("estimated");
    expect(bndes.value).toBeCloseTo(13_385.96 * (1 + 0.0005 * 0.815) ** 2, 6);
    const cash = v.find((x) => x.lot.product === "Saldo")!;
    expect(cash.value).toBe(2515.77);
  });
});

describe("day and last-month gains", () => {
  const lot = lots.find((l) => l.applicationDate === "2026-04-30")!; // 13.385,96 on 04/12 at 81,5%
  const cdi = [
    { date: "2026-10-30", value: 0.05 },
    { date: "2026-11-03", value: 0.05 },
    { date: "2026-11-30", value: 0.05 },
    { date: "2026-12-01", value: 0.05 },
    { date: "2026-12-02", value: 0.05 },
    { date: "2026-12-03", value: 0.05 },
    { date: "2026-12-04", value: 0.05 },
  ];
  const f = 1 + 0.0005 * 0.815;

  it("discounts XP's value back in time and grows it forward", async () => {
    const { lotValueAt } = await import("@/core/fixed-income");
    expect(lotValueAt(lot, "2026-12-03", cdi)).toBeCloseTo(13_385.96 / f, 6);
    expect(lotValueAt(lot, "2026-11-30", cdi)).toBeCloseTo(13_385.96 / f ** 4, 6);
    expect(lotValueAt(lot, "2026-04-29", cdi)).toBeNull();
  });

  it("day gain uses the latest published CDI day when today's is not out yet", () => {
    const v = valueFixedIncome([lot], "2026-12-07", cdi)[0]!;
    // 04/12 is the last CDI day: gain of 04/12 over 03/12.
    expect(v.dayGain).toBeCloseTo(13_385.96 - 13_385.96 / f, 6);
  });

  it("day gain = one day of CDI; last month = November's accrual", () => {
    const v = valueFixedIncome([lot], "2026-12-04", cdi)[0]!;
    expect(v.dayGain).toBeCloseTo(13_385.96 - 13_385.96 / f, 6);
    // Nov/2026 holds two CDI days in this fixture (03/11 and 30/11).
    const end = 13_385.96 / f ** 4;
    expect(v.lastMonthGain).toBeCloseTo(end - end / f ** 2, 6);
  });

  it("a lot applied during the month counts from its principal", () => {
    const fresh = { ...lot, applicationDate: "2026-11-03", principal: 13_000 };
    const v = valueFixedIncome([fresh], "2026-12-04", cdi)[0]!;
    expect(v.lastMonthGain).toBeCloseTo(13_385.96 / f ** 4 - 13_000, 6);
  });
});

describe("income tax at maturity", () => {
  it("uses the regressive table on the application→maturity period; LCA/LCI exempt", async () => {
    const { irRateAtMaturity } = await import("@/core/fixed-income");
    const byIssuer = (i: string) => lots.find((l) => l.issuer === i)!;
    expect(irRateAtMaturity(byIssuer("Banco XP"))).toBe(0.15); // 09/03/26 → 08/03/28, 730 days
    expect(irRateAtMaturity(byIssuer("Banco Volkswagen"))).toBe(0.175); // 365 days
    expect(irRateAtMaturity(byIssuer("Banco Inter"))).toBe(0); // LCI
    expect(
      irRateAtMaturity({ taxExempt: false, applicationDate: "2026-01-01", maturity: "2026-06-30" }),
    ).toBe(0.225);
    expect(
      irRateAtMaturity({ taxExempt: false, applicationDate: "2026-01-01", maturity: "2026-12-27" }),
    ).toBe(0.2);
  });
});

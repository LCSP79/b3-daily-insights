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

import { describe, expect, it } from "vitest";
import {
  audPerBrl,
  contributionFor,
  focusRatePath,
  OWNER_PLAN,
  project,
  reserveMonths,
} from "@/core/projection";

describe("contributions", () => {
  it("R$ 10k per month, R$ 60k in May from 2027 (replacing the 10k by default)", () => {
    expect(contributionFor(OWNER_PLAN, 2026, 5)).toBe(10_000);
    expect(contributionFor(OWNER_PLAN, 2027, 5)).toBe(60_000);
    expect(contributionFor(OWNER_PLAN, 2027, 6)).toBe(10_000);
    const add = { ...OWNER_PLAN, yearly: { ...OWNER_PLAN.yearly, mode: "add" as const } };
    expect(contributionFor(add, 2027, 5)).toBe(70_000);
  });
});

describe("project", () => {
  it("with zero rate the value equals what was put in", () => {
    const pts = project({
      startDate: "2026-12-04",
      startValue: 250_000,
      startContributed: 250_000,
      until: "2030-12",
      rateForYear: () => 0,
      plan: OWNER_PLAN,
    });
    expect(pts[0]!.month).toBe("2027-01");
    const end = pts.at(-1)!;
    expect(end.month).toBe("2030-12");
    // 48 months: 44 × 10k + 4 Mays × 60k
    expect(end.contributed).toBe(250_000 + 440_000 + 240_000);
    expect(end.value).toBeCloseTo(end.contributed, 6);
  });

  it("compounds monthly at the annual rate", () => {
    const pts = project({
      startDate: "2026-12-31",
      startValue: 100,
      startContributed: 100,
      until: "2027-12",
      rateForYear: () => 0.1,
      plan: { monthly: 0, yearly: { month: 5, amount: 0, fromYear: 2027, mode: "replace" } },
    });
    expect(pts.at(-1)!.value).toBeCloseTo(110, 6);
  });
});

describe("Focus rate path", () => {
  it("uses each year's median and holds the last one", () => {
    const r = focusRatePath({ "2026": 13.75, "2027": 13, "2029": 10.75 });
    expect(r(2027)).toBeCloseTo(0.129, 6);
    expect(r(2028)).toBeCloseTo(0.129, 6);
    expect(r(2035)).toBeCloseTo(0.1065, 6);
  });
});

describe("AUD reserve", () => {
  it("reproduces the workbook: R$ 256.851 → 12,26 months of A$ 6.000", () => {
    // workbook: 1/avg(buy, sell) = 0.28632374625989604
    expect(reserveMonths(256_851, 0.28632374625989604, 6000)).toBeCloseTo(12.257, 3);
    expect(audPerBrl(3.6949, 3.6964)).toBeCloseTo(0.2706, 4);
  });
});

describe("per-account summary", () => {
  it("adds variable income, fixed income, cash and flows per broker", async () => {
    const { summarizeAccounts } = await import("@/server/portfolio");
    const s = summarizeAccounts(
      [
        { account: "XP", marketValue: 100 },
        { account: "Binance", marketValue: 50 },
      ],
      [
        { lot: { account: "XP", product: "LCA" }, value: 300 },
        { lot: { account: "XP", product: "Saldo" }, value: 50 },
      ],
      [
        { account: "XP", amount: 400 },
        { account: "Binance", amount: 80 },
        { account: "Binance", amount: -10 },
      ],
    );
    expect(s.map((a) => a.account)).toEqual(["XP", "Binance"]);
    expect(s[0]).toMatchObject({
      value: 450,
      fixedIncome: 300,
      cash: 50,
      contributed: 400,
      gain: 50,
    });
    expect(s[1]).toMatchObject({ value: 50, contributed: 70, gain: -20 });
    expect(s[0]!.weight + s[1]!.weight).toBeCloseTo(1, 9);
  });
});

describe("per-account receivables", () => {
  it("keeps proventos receivable apart from cash", async () => {
    const { summarizeAccounts } = await import("@/server/portfolio");
    const s = summarizeAccounts([], [], [], [{ account: "XP", gross: 25 }]);
    expect(s[0]).toMatchObject({ account: "XP", receivable: 25, value: 25, cash: 0 });
  });
});

describe("manual receivables seed", () => {
  it("parses the XP entries for shares sold before the trade history", async () => {
    const { readFileSync } = await import("node:fs");
    const { parseReceivablesCsv } = await import("@/server/portfolio");
    const rows = parseReceivablesCsv(readFileSync("data/seed/receivables_seed.csv", "utf8"));
    expect(rows).toHaveLength(8);
    expect(new Set(rows.map((r) => r._id)).size).toBe(8); // two identical CMIG4 lines stay apart
    expect(rows.reduce((s, r) => s + r.gross, 0)).toBeCloseTo(198.05, 2);
  });
});

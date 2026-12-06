import { describe, expect, it } from "vitest";
import {
  evaluateDip,
  lastVsAverage,
  monthsWithCash,
  yearsWithCash,
  type DipMetrics,
} from "@/core/dip";

const base: DipMetrics = {
  ticker: "XXXX3",
  kind: "stock",
  close: 10,
  avgVolume20d: 50_000_000,
  listedSince: "2016-01-04",
  inRecovery: false,
  drawdown52w: -0.3,
  highDate: "2026-05-01",
  newLowLast5: false,
  benchmarkSinceHigh: -0.05,
  yearsWithProventos: 5,
  monthsPaid12: null,
  lastVsAverage: null,
  bazinCeiling: 15,
  fund: {
    dtRefer: "2026-09-30",
    financial: false,
    netIncomeTtm: 100,
    netDebt: 50,
    pl: 6,
    pvp: 1,
    evEbitda: 4,
    evEbit: 5,
    graham: 14,
    roe: 0.15,
    netDebtEbitda: 1,
    netMargin: 0.1,
    netMargin3y: 0.12,
    plAvg5: 8,
    profitableYears: 5,
  },
  dividendYield12m: 0.08,
  return3m: -0.2,
  return6m: -0.25,
  returnYtd: -0.28,
  return12m: -0.1,
};
const today = "2026-12-04";

describe("buy-the-dip rules", () => {
  it("passes a liquid, fallen, steady payer whose fall has paused", () => {
    const r = evaluateDip(base, today);
    expect(r.passes).toBe(true);
    expect(r.failed).toEqual([]);
    expect(r.specificFall).toBe(true); // -30% vs BOVA11 -5%
    expect(r.score).toBeCloseTo(0.3 + 0.5, 9); // fall + margin to the Bazin ceiling
  });

  it("explains every failure in plain words", () => {
    const r = evaluateDip(
      {
        ...base,
        avgVolume20d: 4_000_000,
        drawdown52w: -0.12,
        newLowLast5: true,
        yearsWithProventos: 2,
        dividendYield12m: 0.03,
        listedSince: "2025-02-01",
        inRecovery: true,
      },
      today,
    );
    expect(r.passes).toBe(false);
    expect(r.failed).toEqual([
      "volume R$ 4,0 mi/dia",
      "negociada há menos de 3 anos",
      "em recuperação judicial/extrajudicial",
      "queda de só 12,0% da máxima",
      "ainda fazendo nova mínima",
      "proventos em 2 de 5 anos",
      "DY 3,0%",
    ]);
  });

  it("requires the price below the Bazin ceiling for stocks", () => {
    const r = evaluateDip({ ...base, bazinCeiling: 8 }, today);
    expect(r.failed).toEqual(["preço 25,0% acima do teto de Bazin"]);
    expect(evaluateDip({ ...base, bazinCeiling: null }, today).missing).toHaveLength(1);
  });

  it("does not pass with missing data, and says which rule lacked it", () => {
    const r = evaluateDip({ ...base, yearsWithProventos: null }, today);
    expect(r.passes).toBe(false);
    expect(r.missing).toHaveLength(1);
  });

  it("FIIs use their own rules: R$ 2 mi, 10% fall, 12 months paid, no big cut", () => {
    const fii: DipMetrics = {
      ...base,
      kind: "fii",
      avgVolume20d: 3_000_000,
      drawdown52w: -0.11,
      newLowLast5: true, // the brake is a stock rule
      yearsWithProventos: null,
      dividendYield12m: 0.02, // DY rule is for stocks
      monthsPaid12: 12,
      lastVsAverage: 0.85,
    };
    expect(evaluateDip(fii, today).passes).toBe(true);
    expect(evaluateDip({ ...fii, monthsPaid12: 11 }, today).failed).toEqual([
      "rendimento em 11 de 12 meses",
    ]);
    expect(evaluateDip({ ...fii, lastVsAverage: 0.7 }, today).failed).toEqual([
      "rendimento 30,0% abaixo da média",
    ]);
  });
});

describe("metric helpers", () => {
  it("counts years with proventos among the last 5 closed years", () => {
    expect(
      yearsWithCash(["2021-05-01", "2022-05-01", "2022-11-01", "2024-03-01", "2026-01-01"], today),
    ).toBe(3);
  });

  it("counts months with an ex-date among the 12 closed months", () => {
    const monthly = Array.from({ length: 13 }, (_, k) => {
      const d = new Date(Date.UTC(2025, 10 + k, 5)); // Nov/25 … Nov/26
      return d.toISOString().slice(0, 10);
    });
    expect(monthsWithCash(monthly, today)).toBe(12); // Dec/25 … Nov/26
    expect(
      monthsWithCash(
        monthly.filter((d) => !d.startsWith("2026-07")),
        today,
      ),
    ).toBe(11);
  });

  it("compares the last rendimento with the 12-month average", () => {
    const ev = [
      { exDate: "2026-09-01", amount: 1 },
      { exDate: "2026-10-01", amount: 1 },
      { exDate: "2026-11-01", amount: 0.7 },
    ];
    expect(lastVsAverage(ev, today)).toBeCloseTo(0.7 / 0.9, 9);
  });
});

describe("dividend history in today's share basis", () => {
  it("halves amounts and prices from before a 2:1 split", async () => {
    const { historyYields } = await import("@/core/dip");
    const r = historyYields({
      cash: [
        { d: "2023-06-01", v: 2.0 }, // R$ 2 per old share = R$ 1 per current share
        { d: "2025-06-01", v: 1.0 },
      ],
      shareEvents: [{ exDate: "2024-04-16", ratio: 2 }],
      years: [2023, 2024, 2025, 2026],
      yearEnds: [
        { date: "2023-12-28", close: 40 }, // = R$ 20 in today's shares
        { date: "2024-12-30", close: 25 },
        { date: "2025-12-30", close: 20 },
        { date: "2026-12-04", close: 15 },
      ],
      close: 15,
      asOf: "2026-12-04",
    });
    expect(r.dyByYear).toEqual([0.05, 0, 0.05, 0]);
    expect(r.avgCash5).toBeCloseTo((1 + 1) / 5, 9);
  });

  it("averages the last 60 months, this year's payments included", async () => {
    const { historyYields } = await import("@/core/dip");
    const r = historyYields({
      cash: [
        { d: "2021-12-03", v: 9 }, // just over 60 months ago: left out
        { d: "2021-12-06", v: 1 },
        { d: "2026-11-18", v: 2 }, // this year counts
        { d: "2026-12-10", v: 5 }, // after today: left out
      ],
      shareEvents: [],
      years: [],
      yearEnds: [],
      close: 10,
      asOf: "2026-12-04",
    });
    expect(r.avgCash5).toBeCloseTo((1 + 2) / 5, 9);
  });

  it("returns null for a year without a closing price", async () => {
    const { historyYields } = await import("@/core/dip");
    const r = historyYields({
      cash: [{ d: "2025-06-01", v: 1 }],
      shareEvents: [],
      years: [2025],
      yearEnds: [null],
      close: 10,
      asOf: "2026-12-04",
    });
    expect(r.dyByYear).toEqual([null]);
  });
});

describe("health rules from the financial statements", () => {
  const f = base.fund!;
  const failed = (fund: Partial<typeof f>) =>
    evaluateDip({ ...base, fund: { ...f, ...fund } }, today).failed;
  it("passes a profitable, cheap, moderately indebted company", () => {
    expect(evaluateDip(base, today).passes).toBe(true);
  });
  it("explains each health failure", () => {
    expect(failed({ netIncomeTtm: -1 })).toEqual(["prejuízo nos últimos 12 meses"]);
    expect(failed({ profitableYears: 3 })).toEqual(["lucro em só 3 dos últimos 5 anos"]);
    expect(failed({ roe: 0.08 })).toEqual(["ROE 8,0%"]);
    expect(failed({ netDebtEbitda: 3.2 })).toEqual(["dívida líquida 3,2× o EBITDA"]);
    expect(failed({ netMargin: 0.07 })).toEqual(["margem 7,0% contra 12,0% de média"]);
    expect(failed({ pl: 9 })).toEqual(["P/L 9,0 acima da média de 8,0"]);
  });
  it("skips debt for banks and companies with net cash", () => {
    expect(failed({ financial: true, netDebtEbitda: null, netDebt: null })).toEqual([]);
    expect(failed({ netDebt: -10, netDebtEbitda: -0.5 })).toEqual([]);
  });
  it("treats missing statements as missing data, not a pass", () => {
    const r = evaluateDip({ ...base, fund: null }, today);
    expect(r.passes).toBe(false);
    expect(r.missingIds).toEqual([
      "health-profit",
      "health-roe",
      "health-debt",
      "health-margin",
      "health-pl",
    ]);
  });
});

describe("Greenblatt's magic formula", () => {
  it("adds the positions by EV/EBIT (lowest) and ROE (highest)", async () => {
    const { magicFormulaRanks } = await import("@/core/dip");
    const r = magicFormulaRanks([
      { ticker: "A", evEbit: 3, roe: 0.1 }, // ev 1st, roe 3rd → 0+2
      { ticker: "B", evEbit: 6, roe: 0.3 }, // ev 3rd, roe 1st → 2+0
      { ticker: "C", evEbit: 4, roe: 0.2 }, // ev 2nd, roe 2nd → 1+1 (tie: lower EV/EBIT first)
      { ticker: "BANK", evEbit: null, roe: 0.2 },
    ]);
    expect([...r.entries()]).toEqual([
      ["A", 1],
      ["C", 2],
      ["B", 3],
    ]);
    expect(r.has("BANK")).toBe(false);
  });
});

describe("benchmarks against sector and market", () => {
  it("takes medians per sector (with enough peers) and over everyone", async () => {
    const { benchmarks } = await import("@/core/dip");
    const c = (sector: string, pl: number | null, roe: number) => ({ sector, values: { pl, roe } });
    const b = benchmarks(
      [
        c("Bancos", 6, 0.18),
        c("Bancos", 8, 0.2),
        c("Bancos", 5, 0.15),
        c("Bancos", 7, 0.1),
        c("Varejo", 20, 0.1),
        c("Varejo", -3, 0.05),
      ],
      4,
    );
    expect(b.bySector.Bancos!.pl).toBe(6.5);
    expect(b.bySector.Varejo!.pl).toBeNull(); // 2 companies: too few
    expect(b.market.pl).toBe(7); // the negative P/L is left out
    expect(b.market.roe).toBeCloseTo(0.125, 9);
  });

  it("calls a figure good, middling or bad against the references", async () => {
    const { benchVerdict } = await import("@/core/dip");
    expect(benchVerdict("pl", 5, [6, 9])).toBe("good");
    expect(benchVerdict("pl", 7, [6, 9])).toBe("mid");
    expect(benchVerdict("pl", 12, [6, 9])).toBe("bad");
    expect(benchVerdict("pl", -2, [6, 9])).toBe("bad");
    expect(benchVerdict("roe", 0.2, [0.15, null])).toBe("good");
    expect(benchVerdict("roe", 0.2, [null, null])).toBeNull();
  });
});

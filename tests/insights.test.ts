import { describe, expect, it } from "vitest";
import { computePositions, type Transaction } from "@/core/positions";
import { buildDailyPosition, type Quote } from "@/core/report";
import { DEFAULT_INSIGHT_CONFIG, generateInsights } from "@/core/insights";

const tx = (ticker: string, assetClass: string, qty: number, price: number): Transaction => ({
  account: "XP",
  ticker,
  assetClass,
  tradeDate: "2026-11-10",
  type: "buy",
  quantity: qty,
  unitPrice: price,
  fees: 0,
});

const session = "2026-12-04";
const positions = computePositions([
  tx("BBAS3", "stock", 400, 15.85),
  tx("RENT3", "stock", 100, 27.98),
  tx("PLPL3", "stock", 100, 4.13),
  tx("TRXF11", "fii", 40, 56.65),
  tx("XPML11", "fii", 20, 89.425),
  tx("MXRF11", "fii", 40, 9.5),
]);

const quotes = new Map<string, Quote>([
  ["BBAS3", { date: session, close: 16.35, prevClose: 16.0 }], // +2.2% day, +3.2% vs PM
  ["RENT3", { date: session, close: 35.0, prevClose: 33.0 }], // +6.1% day, +25% vs PM
  ["PLPL3", { date: session, close: 3.5, prevClose: 3.7 }], // −5.4% day, −15% vs PM
  ["TRXF11", { date: session, close: 52.85, prevClose: 53.0 }],
  ["XPML11", { date: session, close: 85.4, prevClose: 85.0 }],
  ["MXRF11", { date: session, close: 9.3, prevClose: 9.31 }],
]);

const report = buildDailyPosition({ sessionDate: session, positions, quotes });

describe("generateInsights", () => {
  const insights = generateInsights(report, {
    range52w: new Map([
      ["PLPL3", { low: 3.4, high: 13, lowDate: "2026-11-21" }],
      ["BBAS3", { low: 14.9, high: 24, lowDate: "2026-11-14" }],
    ]),
    upcomingDistributions: [
      {
        ticker: "TRXF11",
        exDate: "2026-12-09",
        payDate: "2026-12-15",
        amountPerUnit: 0.93,
        kind: "rendimento",
      },
      { ticker: "VALE3", exDate: "2026-12-08", amountPerUnit: 2, kind: "dividendo" }, // not held
      { ticker: "XPML11", exDate: "2026-12-30", amountPerUnit: 0.8, kind: "rendimento" }, // too far
    ],
  });
  const byRule = (rule: string) => insights.filter((i) => i.rule === rule);

  it("mentions daily moves of 3% or more only", () => {
    expect(
      byRule("day-move")
        .map((i) => i.ticker)
        .sort(),
    ).toEqual(["PLPL3", "RENT3"]);
    const plpl = byRule("day-move").find((i) => i.ticker === "PLPL3")!;
    expect(plpl.text).toBe("PLPL3 caiu 5,4% no dia (-R$ 20,00 na sua posição).");
  });

  it("flags price vs average cost both ways", () => {
    const below = byRule("below-avg-cost");
    expect(below.map((i) => i.ticker)).toEqual(["PLPL3"]);
    expect(below[0]!.severity).toBe("attention");
    expect(below[0]!.text).toBe(
      "PLPL3 está 15,3% abaixo do seu preço médio (R$ 3,50 contra R$ 4,13).",
    );
    expect(byRule("above-avg-cost").map((i) => i.ticker)).toEqual(["RENT3"]);
  });

  it("flags concentration in the portfolio and within a class", () => {
    expect(byRule("concentration-portfolio").map((i) => i.ticker)).toEqual(["BBAS3"]);
    const cls = byRule("concentration-class")
      .map((i) => i.ticker)
      .sort();
    // BBAS3 dominates stocks; among FIIs TRXF11 (50.4%) and XPML11 (40.7%) are above 40%.
    expect(cls).toEqual(["BBAS3", "TRXF11", "XPML11"]);
    expect(byRule("concentration-class").find((i) => i.ticker === "TRXF11")!.text).toMatch(
      /^TRXF11 concentra \d+,\d% de FIIs \(3 ativos na classe\)\.$/,
    );
  });

  it("notes holdings near their 52-week low", () => {
    const near = byRule("near-52w-low");
    expect(near.map((i) => i.ticker)).toEqual(["PLPL3"]);
    expect(near[0]!.text).toBe(
      "PLPL3 está 2,9% acima da mínima de 52 semanas (R$ 3,40 em 21/11/2026).",
    );
  });

  it("announces ex-dates of held assets within the look-ahead window", () => {
    const ex = byRule("upcoming-ex-date");
    expect(ex.map((i) => i.ticker)).toEqual(["TRXF11"]);
    expect(ex[0]!.text).toBe(
      "Rendimento de TRXF11: R$ 0,93 por cota/ação, data-com 08/12/2026. Estimativa para sua posição: R$ 37,20, pagamento em 15/12/2026.",
    );
  });

  it("puts attention items first", () => {
    const firstInfo = insights.findIndex((i) => i.severity === "info");
    expect(insights.slice(firstInfo).every((i) => i.severity === "info")).toBe(true);
    expect(insights[0]!.severity).toBe("attention");
  });

  it("never tells the owner to buy or sell", () => {
    for (const i of insights) expect(i.text).not.toMatch(/\b(compre|venda|vender|comprar)\b/i);
  });

  it("reports missing prices as a data-health item", () => {
    const partial = buildDailyPosition({
      sessionDate: session,
      positions,
      quotes: new Map([...quotes].filter(([t]) => t !== "MXRF11")),
    });
    const items = generateInsights(partial).filter((i) => i.rule === "missing-prices");
    expect(items).toHaveLength(1);
    expect(items[0]!.text).toContain("MXRF11");
  });

  it("thresholds are configurable", () => {
    const quiet = generateInsights(report, {}, { ...DEFAULT_INSIGHT_CONFIG, dayMove: 0.1 });
    expect(quiet.filter((i) => i.rule === "day-move")).toHaveLength(0);
  });
});

describe("concentration against the whole portfolio", () => {
  it("uses fixed income and cash too when the total is given", () => {
    const flagged = (portfolioTotal?: number) =>
      generateInsights(report, { portfolioTotal }).filter(
        (i) => i.rule === "concentration-portfolio",
      );
    expect(flagged()).toHaveLength(1);
    expect(flagged()[0]!.text).toContain("da carteira de renda variável");
    // With a large fixed-income position, no single stock is above 25% of everything.
    expect(flagged(report.total.marketValue * 10)).toEqual([]);
    const big = flagged(report.total.marketValue * 1.2);
    expect(big[0]!.text).toContain("do patrimônio total");
  });
});

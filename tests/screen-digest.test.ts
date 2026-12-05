import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROVISIONAL_RULES, runScreen, type Candidate } from "@/core/screen";
import { parseCotahist } from "@/core/cotahist";
import { computePositions, openPositions } from "@/core/positions";
import { parseTransactionsCsv } from "@/core/seed";
import { buildDailyPosition, type Quote } from "@/core/report";
import { generateInsights } from "@/core/insights";
import { digestSubject, DISCLAIMER, renderDigestText } from "@/core/digest";
import {
  headerRecord,
  quoteRecord,
  SEED_PRICES_D1,
  SEED_PRICES_D2,
  trailerRecord,
} from "./fixtures/cotahist";

const candidates: Candidate[] = [
  {
    ticker: "CYRE3",
    kind: "stock",
    close: 17.09,
    return3m: -0.22,
    dividendYield12m: 0.09,
    avgVolume20d: 80e6,
  },
  {
    ticker: "HAPV3",
    kind: "stock",
    close: 2.1,
    return3m: -0.3,
    dividendYield12m: 0,
    avgVolume20d: 200e6,
  },
  {
    ticker: "TINY3",
    kind: "stock",
    close: 3,
    return3m: -0.4,
    dividendYield12m: 0.12,
    avgVolume20d: 1e6,
  },
  {
    ticker: "GGRC11",
    kind: "fii",
    close: 10,
    return3m: -0.16,
    dividendYield12m: 0.13,
    avgVolume20d: 6e6,
  },
  {
    ticker: "BBAS3",
    kind: "stock",
    close: 16.35,
    return3m: -0.2,
    dividendYield12m: 0.1,
    avgVolume20d: 600e6,
  },
  { ticker: "NODATA3", kind: "stock", close: 5 },
  { ticker: "BOVA11", kind: "etf", close: 120, return3m: -0.2, avgVolume20d: 1e9 },
];

describe("runScreen (regras provisórias)", () => {
  const result = runScreen(candidates, PROVISIONAL_RULES, { excludeTickers: new Set(["BBAS3"]) });

  it("is always labelled provisional", () => {
    expect(result.provisional).toBe(true);
    expect(result.ruleSetName).toBe("regras provisórias");
  });

  it("keeps only candidates passing every rule, ranked by score", () => {
    // score = 3-month drop + DY: CYRE3 0.22 + 0.09 = 0.31; GGRC11 0.16 + 0.13 = 0.29
    expect(result.hits.map((h) => h.ticker)).toEqual(["CYRE3", "GGRC11"]);
  });

  it("skips candidates with missing data and excludes what is already held", () => {
    expect(result.skipped).toBe(1);
    expect(result.excludedHeld).toBe(1);
  });

  it("ignores asset kinds outside the rule set (ETFs)", () => {
    expect(result.hits.some((h) => h.kind === "etf")).toBe(false);
  });
});

describe("end to end: COTAHIST → positions → digest", () => {
  // Two sessions of prices for the seed holdings.
  const day = (date: string, prices: Record<string, number>) =>
    Object.entries(prices).map(([ticker, close]) =>
      quoteRecord({
        date,
        bdi: ticker.endsWith("11") ? (ticker === "GOLD11" ? "14" : "12") : "02",
        ticker,
        spec: ticker.endsWith("11") ? "CI" : "ON      NM",
        open: close,
        high: close,
        low: close,
        avg: close,
        close,
        trades: 100,
        qty: 10_000,
        volume: close * 10_000,
      }),
    );
  const d1 = SEED_PRICES_D1;
  const d2 = SEED_PRICES_D2;
  const file = (date: string, prices: Record<string, number>) => {
    const rows = day(date, prices);
    return [
      headerRecord("COTAHIST.2026", date),
      ...rows,
      trailerRecord("COTAHIST.2026", date, rows.length),
    ].join("\n");
  };

  const prev = parseCotahist(file("20261203", d1));
  const curr = parseCotahist(file("20261204", d2));
  const prevClose = new Map(prev.quotes.map((q) => [q.ticker, q.close]));
  const quotes = new Map<string, Quote>(
    curr.quotes.map((q) => [
      q.ticker,
      { date: q.date, close: q.close, prevClose: prevClose.get(q.ticker) },
    ]),
  );
  // Crypto prices come from Binance, not from the B3 file.
  quotes.set("BTC", { date: "2026-12-04", close: 276679, prevClose: 280000 });
  quotes.set("ETH", { date: "2026-12-04", close: 8653.94, prevClose: 8700 });

  const seed = parseTransactionsCsv(
    readFileSync(join(process.cwd(), "data/seed/transactions_seed.csv"), "utf8"),
  );
  const positions = openPositions(computePositions(seed.transactions));
  const report = buildDailyPosition({ sessionDate: "2026-12-04", positions, quotes });
  const insights = generateInsights(report);
  const screen = runScreen(candidates, PROVISIONAL_RULES, {
    excludeTickers: new Set(positions.map((p) => p.ticker)),
  });
  const digest = { sessionDate: "2026-12-04", position: report, insights, screen };
  const text = renderDigestText(digest);

  it("prices every seed holding from the file", () => {
    expect(report.missingPrices).toEqual([]);
    expect(report.rows).toHaveLength(25);
  });

  it("renders all three sections in Portuguese with the provisional label", () => {
    expect(text).toContain("POSIÇÃO DO DIA — pregão de 04/12/2026");
    expect(text).toContain("INSIGHTS DA CARTEIRA");
    expect(text).toContain("BOAS OPORTUNIDADES DE COMPRA (regras provisórias)");
    expect(text).toContain("Critérios ainda em definição com você.");
    expect(text).toContain("RENT3 subiu 6,1% no dia");
    expect(text.trimEnd().endsWith(DISCLAIMER)).toBe(true);
  });

  it("shows each class with its holdings", () => {
    expect(text).toMatch(/^Ações — R\$ /m);
    expect(text).toMatch(/^FIIs — R\$ /m);
    expect(text).toMatch(/^ETFs — R\$ /m);
    expect(text).toMatch(/^Cripto — R\$ /m);
    expect(text).toMatch(/^ {2}BTC {5}0,04206429 × R\$ 276\.679,00/m);
    expect(text).toMatch(/^ {2}GOLD11 {2}1\.300 × R\$ 22,61 \(PM R\$ 22,95\)/m);
  });

  it("says the day change is unknown instead of showing 0%", () => {
    const noPrev = new Map<string, Quote>(
      [...quotes].map(([t, q]) => [t, { date: q.date, close: q.close }]),
    );
    const pos = buildDailyPosition({ sessionDate: "2026-12-04", positions, quotes: noPrev });
    const d = { ...digest, position: pos };
    expect(renderDigestText(d)).toContain("No dia: sem cotação do pregão anterior para comparar");
    expect(digestSubject(d)).not.toContain("no dia");
  });

  it("builds a subject line with total and day change", () => {
    expect(digestSubject(digest)).toMatch(
      /^Carteira em 04\/12\/2026: R\$ [\d.]+,\d{2} · [+−-]\d+,\d% no dia$/,
    );
  });
});

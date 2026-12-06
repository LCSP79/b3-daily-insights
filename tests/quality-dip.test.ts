import { describe, expect, it } from "vitest";
import { qualityDip, type OpportunityRow } from "@/app/oportunidades/columns";

const base = {
  ticker: "ABCD3",
  kind: "stock",
  marketCap: 40e9,
  avgVolume20d: 2e8,
  regularity: { count: 5, of: 5 },
  beta2y: 0.8,
  drawdown52w: -0.22,
  vsBenchmark: -0.03,
} as unknown as OpportunityRow;
const row = (over: Partial<OpportunityRow>) => ({ ...base, ...over }) as OpportunityRow;

describe("quality in the fall (backtest profile)", () => {
  it("flags a large dividend payer with low beta that fell with the market", () => {
    expect(qualityDip(base)).toEqual({ ok: true, met: 4, misses: [] });
  });

  it("names each missing criterion", () => {
    const q = qualityDip(
      row({ marketCap: 3e9, regularity: { count: 2, of: 5 }, beta2y: 1.4, vsBenchmark: -0.2 }),
    )!;
    expect(q.ok).toBe(false);
    expect(q.misses).toEqual([
      "valor de mercado R$ 3 bi",
      "proventos em 2 de 5 anos",
      "beta 1,40",
      "caiu 20 p.p. a mais que o Ibovespa",
    ]);
  });

  it("needs a real fall, and leaves FIIs out", () => {
    expect(qualityDip(row({ drawdown52w: -0.04 }))!.misses).toEqual(["caiu só 4,0% da máxima"]);
    expect(qualityDip(row({ kind: "fii" }))).toBeNull();
  });

  it("uses daily volume as the size proxy without a market value", () => {
    expect(qualityDip(row({ marketCap: null, avgVolume20d: 80e6 }))!.ok).toBe(true);
    expect(qualityDip(row({ marketCap: null, avgVolume20d: 20e6 }))!.misses).toEqual([
      "sem valor de mercado",
    ]);
  });
});

describe("red dots in the multiples", () => {
  it("counts multiples worse than both the sector and the market", async () => {
    const { redMultiples } = await import("@/app/oportunidades/columns");
    const bench = {
      minPeers: 4,
      market: {
        pl: 9,
        pvp: 1.2,
        evEbitda: 5,
        evEbit: 8,
        netDebtEbitda: 1.5,
        roe: 0.11,
        netMargin: 0.1,
      },
      bySector: {
        X: {
          pl: 10,
          pvp: 1.5,
          evEbitda: 6,
          evEbit: 9,
          netDebtEbitda: 2,
          roe: 0.12,
          netMargin: 0.1,
        },
      },
    };
    const r = {
      ...base,
      sector: "X",
      pl: 12,
      pvp: 1.3,
      evEbitda: 4,
      evEbit: -3,
    } as unknown as OpportunityRow;
    // P/L above both (red), P/VP between (amber), EV/EBITDA below both (green), EV/EBIT negative (red).
    expect(redMultiples(r, bench as never)).toBe(2);
    expect(redMultiples(r, undefined)).toBe(0);
  });
});

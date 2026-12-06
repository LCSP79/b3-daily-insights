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
    expect(qualityDip(base)).toEqual({ ok: true, met: 5, misses: [] });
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

import { describe, expect, it } from "vitest";
import { extractTargets } from "@/core/targets";

const doc = (text: string) => ({ text, url: "https://exemplo.com/a", date: "2026-11-30" });

describe("target prices in news", () => {
  it("takes the new target in 'de R$ A para R$ B' and the house", () => {
    const t = extractTargets(
      doc(
        "O Citi reduziu o preço-alvo das ações preferenciais da Petrobras (PETR4) de R$ 56 para R$ 48, mantendo recomendação neutra.",
      ),
      ["PETR4", "Petrobras"],
      41.78,
    );
    expect(t).toEqual([
      {
        house: "Citi",
        target: 48,
        recommendation: "neutra",
        date: "2026-11-30",
        url: "https://exemplo.com/a",
      },
    ]);
  });

  it("uses the sentence before for the company and drops implausible numbers", () => {
    const t = extractTargets(
      doc(
        "O BTG Pactual comentou os resultados do Banco do Brasil (BBAS3). A casa tem recomendação de compra e preço-alvo de R$ 22,40 para o papel. Num cenário otimista, vê preço-alvo de R$ 1.250,00.",
      ),
      ["BBAS3", "Banco do Brasil"],
      15.33,
    );
    // R$ 22,40 sits in a sentence whose previous one names the company (and
    // the house); R$ 1.250 is too far from today's price and the sentence
    // before it does not name the company.
    expect(t.map((q) => q.target)).toEqual([22.4]);
    expect(t[0]!.house).toBe("BTG Pactual");
  });

  it("ignores targets of other companies", () => {
    expect(
      extractTargets(
        doc("A XP elevou o preço-alvo da Vale para R$ 80."),
        ["PETR4", "Petrobras"],
        41.78,
      ),
    ).toEqual([]);
  });
});

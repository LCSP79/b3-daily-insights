import { describe, expect, it } from "vitest";
import { extractTargets, summarizeTargets } from "@/core/targets";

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

describe("target prices: what not to read", () => {
  it("skips an old value cut off by the snippet, undated pages and social media", () => {
    const text = "O Citi elevou o preço-alvo das ações da Localiza (RENT3) de R$ 45";
    expect(extractTargets(doc(text), ["RENT3", "Localiza"], 28.54)).toEqual([]);
    const ok =
      "O Citi elevou o preço-alvo da Localiza (RENT3) de R$ 45 para R$ 56 e manteve compra.";
    expect(extractTargets({ ...doc(ok), date: null }, ["RENT3"], 28.54)).toEqual([]);
    expect(
      extractTargets({ ...doc(ok), url: "https://www.instagram.com/p/x" }, ["RENT3"], 28.54),
    ).toEqual([]);
    expect(extractTargets(doc(ok), ["RENT3"], 28.54).map((q) => q.target)).toEqual([56]);
  });

  it("keeps one target per house per article (the first statement)", () => {
    const text =
      "A XP elevou o preço-alvo da Petrobras (PETR4) de R$ 47 para R$ 63 e manteve compra. No cenário otimista da XP para a Petrobras, o preço-alvo seria R$ 78.";
    expect(extractTargets(doc(text), ["PETR4", "Petrobras"], 41.78).map((q) => q.target)).toEqual([
      63,
    ]);
  });
});

describe("summary of the houses' targets", () => {
  const q = (house: string, target: number, date: string) => ({
    house,
    target,
    recommendation: null,
    date,
    url: "https://exemplo.com",
  });
  it("takes each house's latest target in the window, then median and range", () => {
    const s = summarizeTargets(
      [
        q("Citi", 56, "2026-10-01"),
        q("Citi", 48, "2026-11-17"),
        q("JPMorgan", 50, "2026-11-30"),
        q("Ativa", 44, "2026-11-24"),
        q("XP", 63, "2026-03-01"), // older than 6 months
      ],
      "2026-12-04",
    )!;
    expect(s.houses.map((h) => `${h.house} ${h.target}`)).toEqual([
      "JPMorgan 50",
      "Ativa 44",
      "Citi 48",
    ]);
    expect(s.median).toBe(48);
    expect([s.low, s.high]).toEqual([44, 50]);
  });
  it("is null with nothing recent", () => {
    expect(summarizeTargets([q("XP", 63, "2026-01-01")], "2026-12-04")).toBeNull();
  });
});

describe("target prices when the company is also a house", () => {
  it("does not take Bradesco as the author of a target on Bradesco", () => {
    const t = extractTargets(
      doc(
        "Segundo o BTG Pactual, o resultado veio acima do esperado. O Bradesco (BBDC4) teve o preço-alvo elevado para R$ 26,30, com recomendação de compra.",
      ),
      ["BBDC4", "BBDC3", "Bradesco"],
      14.34,
      ["Bradesco", "Bradesco BBI"],
    );
    expect(t.map((q) => `${q.house} ${q.target}`)).toEqual(["BTG Pactual 26.3"]);
  });

  it("drops it when no other house is named", () => {
    expect(
      extractTargets(
        doc("O Bradesco (BBDC4) tem preço-alvo de R$ 18 e recomendação neutra."),
        ["BBDC4", "Bradesco"],
        14.34,
        ["Bradesco", "Bradesco BBI"],
      ),
    ).toEqual([]);
  });

  it("keeps a house named Itaú BBA writing about Bradesco", () => {
    const t = extractTargets(
      doc(
        "O Itaú BBA manteve recomendação neutra para o Bradesco (BBDC4), com preço-alvo de R$ 20.",
      ),
      ["BBDC4", "Bradesco"],
      14.34,
      ["Bradesco", "Bradesco BBI"],
    );
    expect(t.map((q) => q.house)).toEqual(["Itaú BBA"]);
  });
});

describe("names and own houses for the search", () => {
  it("knows banks that are also houses", async () => {
    const { namesFor, ownHouses } = await import("@/server/targets");
    expect(ownHouses("BBDC4")).toEqual(["Bradesco", "Bradesco BBI"]);
    expect(ownHouses("PETR4")).toEqual([]);
    expect(namesFor("BBAS3", "BRASIL")).toContain("Banco do Brasil");
    expect(namesFor("BBAS3", "BRASIL")).not.toContain("BRASIL");
  });
});

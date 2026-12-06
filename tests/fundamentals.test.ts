import { describe, expect, it } from "vitest";
import {
  buildFiling,
  cnpjToCvm,
  sharesByCnpj,
  statementRows,
  summarize,
  valuation,
  type Filing,
} from "@/core/fundamentals";

const H =
  "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM;GRUPO_DFP;MOEDA;ESCALA_MOEDA;ORDEM_EXERC;DT_INI_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA;ST_CONTA_FIXA";
const HB =
  "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM;GRUPO_DFP;MOEDA;ESCALA_MOEDA;ORDEM_EXERC;DT_FIM_EXERC;CD_CONTA;DS_CONTA;VL_CONTA;ST_CONTA_FIXA";
const row = (
  v: string,
  order: string,
  ini: string,
  fim: string,
  code: string,
  name: string,
  val: number,
) => `X;2026-09-30;${v};CIA;009512;DRE;REAL;MIL;${order};${ini};${fim};${code};${name};${val};S`;
const brow = (order: string, fim: string, code: string, name: string, val: number) =>
  `X;2026-09-30;1;CIA;009512;BP;REAL;MIL;${order};${fim};${code};${name};${val};S`;

describe("CVM statements", () => {
  it("keeps the latest version and scales thousands", () => {
    const text = [
      H,
      row("1", "ÚLTIMO", "2026-01-01", "2026-09-30", "3.01", "Receita", 100),
      row("2", "ÚLTIMO", "2026-01-01", "2026-09-30", "3.01", "Receita", 110),
    ].join("\n");
    const rows = statementRows(text);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.value).toBe(110_000);
    expect(rows[0]!.cvm).toBe("9512");
  });

  it("builds an ITR filing: year to date, last year's same period and the balance sheet", () => {
    const dre = statementRows(
      [
        H,
        row("1", "ÚLTIMO", "2026-07-01", "2026-09-30", "3.01", "Receita", 40), // quarter only: ignored
        row("1", "ÚLTIMO", "2026-01-01", "2026-09-30", "3.01", "Receita de Venda", 120),
        row(
          "1",
          "ÚLTIMO",
          "2026-01-01",
          "2026-09-30",
          "3.05",
          "Resultado Antes do Resultado Financeiro e dos Tributos",
          30,
        ),
        row(
          "1",
          "ÚLTIMO",
          "2026-01-01",
          "2026-09-30",
          "3.11",
          "Lucro/Prejuízo Consolidado do Período",
          20,
        ),
        row(
          "1",
          "ÚLTIMO",
          "2026-01-01",
          "2026-09-30",
          "3.11.01",
          "Atribuído a Sócios da Empresa Controladora",
          18,
        ),
        row("1", "PENÚLTIMO", "2025-01-01", "2025-09-30", "3.01", "Receita de Venda", 100),
        row("1", "PENÚLTIMO", "2025-01-01", "2025-09-30", "3.05", "Resultado Antes", 25),
        row(
          "1",
          "PENÚLTIMO",
          "2025-01-01",
          "2025-09-30",
          "3.11.01",
          "Atribuído a Sócios da Empresa Controladora",
          15,
        ),
      ].join("\n"),
    );
    const dfc = statementRows(
      [
        H,
        row(
          "1",
          "ÚLTIMO",
          "2026-01-01",
          "2026-09-30",
          "6.01.01.02",
          "Depreciação e Amortização",
          9,
        ),
        row(
          "1",
          "ÚLTIMO",
          "2026-01-01",
          "2026-09-30",
          "6.01.01.03",
          "Juros e amortização de empréstimos",
          99,
        ),
        row(
          "1",
          "PENÚLTIMO",
          "2025-01-01",
          "2025-09-30",
          "6.01.01.02",
          "Depreciação, amortização e exaustão",
          8,
        ),
      ].join("\n"),
    );
    const bp = statementRows(
      [
        HB,
        brow("ÚLTIMO", "2026-09-30", "1.01.01", "Caixa e Equivalentes de Caixa", 10),
        brow("ÚLTIMO", "2026-09-30", "1.01.02", "Aplicações Financeiras", 5),
        brow("ÚLTIMO", "2026-09-30", "2.01.04", "Empréstimos e Financiamentos", 20),
        brow("ÚLTIMO", "2026-09-30", "2.02.01", "Empréstimos e Financiamentos", 40),
        brow("ÚLTIMO", "2026-09-30", "2.03", "Patrimônio Líquido Consolidado", 100),
        brow(
          "ÚLTIMO",
          "2026-09-30",
          "2.03.09",
          "Participação dos Acionistas Não Controladores",
          10,
        ),
        brow("PENÚLTIMO", "2025-12-31", "2.03", "Patrimônio Líquido Consolidado", 1),
      ].join("\n"),
    );
    const f = buildFiling("ITR", "9512", "2026-09-30", dre, dfc, bp, bp, 1000);
    expect(f).toMatchObject({
      revenue: 120_000,
      ebit: 30_000,
      netIncome: 18_000,
      da: 9_000,
      prevRevenue: 100_000,
      prevNetIncome: 15_000,
      prevDa: 8_000,
      cash: 15_000,
      debt: 60_000,
      equity: 90_000,
      financial: false,
    });
  });

  it("reads shares outstanding and the CNPJ → CVM map", () => {
    const shares = sharesByCnpj(
      "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;QT_ACAO_ORDIN_CAP_INTEGR;QT_ACAO_PREF_CAP_INTEGR;QT_ACAO_TOTAL_CAP_INTEGR;QT_ACAO_ORDIN_TESOURO;QT_ACAO_PREF_TESOURO;QT_ACAO_TOTAL_TESOURO\nX;2026-09-30;1;CIA;600;400;1000;0;50;50",
    );
    expect(shares.get("X")!.get("2026-09-30")).toBe(950);
    expect(
      cnpjToCvm("CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM\nX;2026-09-30;1;CIA;009512").get("X"),
    ).toBe("9512");
  });
});

describe("TTM and multiples", () => {
  const base: Omit<Filing, "dtRefer" | "kind"> = {
    cvm: "1",
    revenue: null,
    ebit: null,
    netIncome: null,
    da: null,
    prevRevenue: null,
    prevEbit: null,
    prevNetIncome: null,
    prevDa: null,
    cash: null,
    debt: null,
    equity: null,
    shares: 100,
    financial: false,
  };
  const dfp = (y: number, ni: number, rev = 1000): Filing => ({
    ...base,
    kind: "DFP",
    dtRefer: `${y}-12-31`,
    netIncome: ni,
    revenue: rev,
    ebit: 150,
    da: 50,
  });
  const itr: Filing = {
    ...base,
    kind: "ITR",
    dtRefer: "2026-09-30",
    revenue: 900,
    ebit: 120,
    da: 40,
    netIncome: 90,
    prevRevenue: 750,
    prevEbit: 110,
    prevDa: 38,
    prevNetIncome: 70,
    cash: 100,
    debt: 300,
    equity: 500,
    shares: 100,
  };

  it("adds this year to date to last year and removes last year's same period", () => {
    const f = summarize([
      dfp(2021, -5),
      dfp(2022, 40),
      dfp(2023, 50),
      dfp(2024, 60),
      dfp(2025, 100),
      itr,
    ])!;
    expect(f.netIncomeTtm).toBe(100 + 90 - 70);
    expect(f.revenueTtm).toBe(1000 + 900 - 750);
    expect(f.ebitdaTtm).toBe(150 + 120 - 110 + (50 + 40 - 38));
    expect(f.netDebt).toBe(200);
    expect(f.annual.map((a) => a.year)).toEqual([2021, 2022, 2023, 2024, 2025]);

    const v = valuation(f, 12, [5, 8, 10, 12, 15]);
    expect(v.pl).toBeCloseTo(12 / (120 / 100), 9); // 10
    expect(v.graham).toBeCloseTo(Math.sqrt(22.5 * 1.2 * 5), 9);
    expect(v.evEbit).toBeCloseTo((1200 + 200) / (150 + 120 - 110), 9);
    expect(v.pvp).toBeCloseTo(12 / 5, 9);
    expect(v.evEbitda).toBeCloseTo((1200 + 200) / 212, 9);
    expect(v.roe).toBeCloseTo(120 / 500, 9);
    expect(v.netDebtEbitda).toBeCloseTo(200 / 212, 9);
    expect(v.netMargin).toBeCloseTo(120 / 1150, 9);
    expect(v.profitableYears).toBe(4);
    // P/L per year: 2022 8/0.4=20, 2023 10/0.5=20, 2024 12/0.6=20, 2025 15/1=15 (2021 loss skipped)
    expect(v.plAvg5).toBeCloseTo((20 + 20 + 20 + 15) / 4, 9);
  });

  it("uses the DFP alone when it is the latest filing", () => {
    const f = summarize([dfp(2025, 100)])!;
    expect(f.netIncomeTtm).toBe(100);
    expect(f.annual.at(-1)!.year).toBe(2025);
  });
});

describe("CVM zip", () => {
  it("reads consolidated statements, falls back to individual ones and attaches share counts", async () => {
    const { zipSync } = await import("fflate");
    const { filingsFromZip } = await import("@/server/cvm");
    const latin1 = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0) & 0xff);
    const dre = (cvm: string, ni: number) =>
      [
        H,
        `A;2025-12-31;1;CIA;${cvm};DRE;REAL;MIL;ÚLTIMO;2025-01-01;2025-12-31;3.01;Receita de Venda;1000;S`,
        `A;2025-12-31;1;CIA;${cvm};DRE;REAL;MIL;ÚLTIMO;2025-01-01;2025-12-31;3.11;Lucro/Prejuízo do Período;${ni};S`,
        `A;2025-12-31;1;CIA;${cvm};DRE;REAL;MIL;ÚLTIMO;2025-01-01;2025-12-31;3.99;Ignorada;1;S`,
      ].join("\n");
    const zip = zipSync({
      "dfp_cia_aberta_2025.csv": latin1(
        "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;CD_CVM\nC1;2025-12-31;1;UM;000001\nC2;2025-12-31;1;DOIS;000002",
      ),
      "dfp_cia_aberta_composicao_capital_2025.csv": latin1(
        "CNPJ_CIA;DT_REFER;VERSAO;DENOM_CIA;QT_ACAO_ORDIN_CAP_INTEGR;QT_ACAO_PREF_CAP_INTEGR;QT_ACAO_TOTAL_CAP_INTEGR;QT_ACAO_ORDIN_TESOURO;QT_ACAO_PREF_TESOURO;QT_ACAO_TOTAL_TESOURO\nC1;2025-12-31;1;UM;100;0;100;0;0;0",
      ),
      "dfp_cia_aberta_DRE_con_2025.csv": latin1(dre("000001", 50)),
      "dfp_cia_aberta_DRE_ind_2025.csv": latin1(
        [dre("000001", 999), dre("000002", 7).split("\n").slice(1).join("\n")].join("\n"),
      ),
    });
    const filings = filingsFromZip("DFP", 2025, zip);
    const one = filings.find((f) => f.cvm === "1")!;
    const two = filings.find((f) => f.cvm === "2")!;
    expect(filings).toHaveLength(2);
    expect(one.netIncome).toBe(50_000); // consolidated wins
    expect(one.shares).toBe(100);
    expect(two.netIncome).toBe(7_000); // individual only
  });
});

describe("share counts filed in units or thousands", () => {
  it("picks the scale that makes the price-to-book plausible", async () => {
    const { shareScale } = await import("@/core/fundamentals");
    // Copasa: equity R$ 9,09 bi, 379.181 (thousands) shares, price R$ 30 → P/VP 1,25
    expect(shareScale(30, 9_092_225_000, 379_181)).toBe(1000);
    // Petrobras files units: 12,9 bi shares, equity R$ 505 bi, price R$ 41,78 → P/VP 1,07
    expect(shareScale(41.78, 504_698_000_000, 12_888_732_761)).toBe(1);
  });

  it("applies the scale to multiples and to each year's share count", () => {
    const f = {
      dtRefer: "2026-09-30",
      financial: false,
      netIncomeTtm: 1_267_950_000,
      revenueTtm: 8_971_840_000,
      ebitdaTtm: 3_042_118_000,
      ebitTtm: 2_254_939_000,
      equity: 9_092_225_000,
      netDebt: 8_089_264_000,
      shares: 379_181,
      annual: [{ year: 2025, netIncome: 1_415_744_000, revenue: 9e9, shares: 379_181 }],
    };
    const v = valuation(f, 30, [32]);
    expect(v.pl).toBeCloseTo(30 / (1_267_950_000 / 379_181_000), 6); // ≈ 8,97
    expect(v.pvp).toBeCloseTo(1.251, 3);
    expect(v.evEbitda).toBeCloseTo((30 * 379_181_000 + 8_089_264_000) / 3_042_118_000, 6);
    expect(v.plAvg5).toBeNull(); // fewer than 3 years
  });
});

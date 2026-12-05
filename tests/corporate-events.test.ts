import { describe, expect, it } from "vitest";
import {
  cashBetween,
  cashKindOf,
  issuerCode,
  parseBrDate,
  parseBrNumber,
  parseSupplement,
  unwrapJson,
} from "@/core/corporate-events";

// Shapes copied from real B3 responses (06/12/2026), trimmed.
const MGLU = JSON.stringify(
  JSON.stringify([
    {
      code: "MGLU",
      cashDividends: [
        {
          assetIssued: "BRMGLUACNOR2",
          paymentDate: "08/05/2026",
          rate: "0,08130019210",
          relatedTo: "Anual/2025",
          approvedOn: "23/04/2026",
          isinCode: "BRMGLUACNOR2",
          label: "DIVIDENDO",
          lastDatePrior: "24/04/2026",
          remarks: "",
        },
      ],
      stockDividends: [
        {
          assetIssued: "BRMGLUACNOR2",
          factor: "5,00000000000",
          approvedOn: "22/12/2025",
          isinCode: "BRMGLUACNOR2",
          label: "BONIFICACAO",
          lastDatePrior: "29/12/2025",
          remarks: "",
        },
        {
          assetIssued: "BRMGLUACNOR2",
          factor: "0,10000000000",
          approvedOn: "24/04/2024",
          isinCode: "BRMGLUACNOR2",
          label: "GRUPAMENTO",
          lastDatePrior: "24/05/2024",
          remarks: "",
        },
        {
          assetIssued: "BRMGLUACNOR2",
          factor: "300,00000000000",
          approvedOn: "07/10/2020",
          isinCode: "BRMGLUACNOR2",
          label: "DESDOBRAMENTO",
          lastDatePrior: "13/10/2020",
          remarks: "",
        },
      ],
      subscriptions: [],
    },
  ]),
);

const TRXF = JSON.stringify(
  JSON.stringify({
    code: "TRXF",
    cashDividends: [
      {
        assetIssued: "BRTRXFCTF003",
        paymentDate: "14/12/2026",
        rate: "0,93000000000",
        relatedTo: "Novembro/2026",
        approvedOn: "30/11/2026",
        isinCode: "BRTRXFCTF003",
        label: "RENDIMENTO",
        lastDatePrior: "30/11/2026",
        remarks: "",
      },
      {
        assetIssued: "BRTRXFCTF003",
        paymentDate: "16/11/2026",
        rate: "0,93000000000",
        relatedTo: "Outubro/2026",
        approvedOn: "30/10/2026",
        isinCode: "BRTRXFCTF003",
        label: "RENDIMENTO",
        lastDatePrior: "30/10/2026",
        remarks: "",
      },
    ],
    stockDividends: [],
  }),
);

describe("parsers", () => {
  it("reads Brazilian numbers and dates", () => {
    expect(parseBrNumber("4.900,00000000000")).toBe(4900);
    expect(parseBrNumber("0,01724982600")).toBeCloseTo(0.017249826, 12);
    expect(parseBrNumber("")).toBeNull();
    expect(parseBrDate("18/04/2022")).toBe("2022-04-18");
    expect(parseBrDate("2022-04-18")).toBeNull();
  });

  it("unwraps double-encoded JSON and tolerates empty bodies", () => {
    expect(unwrapJson(JSON.parse(TRXF))).toMatchObject({ code: "TRXF" });
    expect(unwrapJson("")).toBeNull();
    expect(unwrapJson("not json")).toBeNull();
  });

  it("classifies cash labels", () => {
    expect(cashKindOf("JRS CAP PROPRIO")).toBe("jcp");
    expect(cashKindOf("DIVIDENDO")).toBe("dividendo");
    expect(cashKindOf("RENDIMENTO")).toBe("rendimento");
    expect(cashKindOf("AMORTIZACAO")).toBe("outro");
  });

  it("uses the first four letters as issuer code", () => {
    expect(issuerCode("TAEE11")).toBe("TAEE");
    expect(issuerCode("bbas3")).toBe("BBAS");
  });
});

describe("parseSupplement", () => {
  it("turns stock events into ratios: split %, reverse-split multiplier, bonus %", () => {
    const { events, skipped } = parseSupplement(JSON.parse(MGLU));
    expect(skipped).toEqual([]);
    const byLabel = Object.fromEntries(
      events.filter((e) => e.kind !== "cash").map((e) => [e.label, e]),
    );
    expect(byLabel.DESDOBRAMENTO).toMatchObject({
      kind: "split",
      ratio: 4,
      dataCom: "2020-10-13",
      exDate: "2020-10-14",
    });
    expect(byLabel.GRUPAMENTO).toMatchObject({
      kind: "reverse_split",
      ratio: 0.1,
      dataCom: "2024-05-24",
      exDate: "2024-05-27",
    });
    expect(byLabel.BONIFICACAO).toMatchObject({ kind: "bonus", ratio: 1.05 });
  });

  it("reads cash events with data-com, ex-date and payment date", () => {
    const { events } = parseSupplement(JSON.parse(MGLU));
    expect(events.find((e) => e.kind === "cash")).toEqual({
      kind: "cash",
      isin: "BRMGLUACNOR2",
      cashKind: "dividendo",
      label: "DIVIDENDO",
      amount: 0.0813001921,
      dataCom: "2026-04-24",
      exDate: "2026-04-27",
      paymentDate: "2026-05-08",
      approvedOn: "2026-04-23",
      relatedTo: "Anual/2025",
    });
  });

  it("reads FII income (object root, not array)", () => {
    const { events } = parseSupplement(JSON.parse(TRXF));
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      cashKind: "rendimento",
      amount: 0.93,
      dataCom: "2026-11-30",
      exDate: "2026-12-01",
    });
  });

  it("skips entries it cannot interpret instead of guessing", () => {
    const body = JSON.stringify({
      cashDividends: [{ isinCode: "X", rate: "", label: "DIVIDENDO", lastDatePrior: "01/01/2026" }],
      stockDividends: [
        { isinCode: "X", factor: "1,0", label: "CISAO", lastDatePrior: "01/01/2026" },
      ],
    });
    const r = parseSupplement(body);
    expect(r.events).toEqual([]);
    expect(r.skipped.map((s) => s.label)).toEqual(["DIVIDENDO", "CISAO"]);
  });

  it("returns nothing for an empty response (unknown issuer)", () => {
    expect(parseSupplement('""').events).toEqual([]);
    expect(parseSupplement("").events).toEqual([]);
  });
});

describe("cashBetween", () => {
  it("sums cash with data-com in (from, to]", () => {
    const { events } = parseSupplement(JSON.parse(TRXF));
    expect(cashBetween(events, "2025-12-04", "2026-12-04")).toBeCloseTo(1.86, 10);
    expect(cashBetween(events, "2026-11-01", "2026-12-04")).toBeCloseTo(0.93, 10);
    expect(cashBetween(events, "2026-11-30", "2026-12-04")).toBe(0);
  });
});

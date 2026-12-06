import { describe, expect, it } from "vitest";
import { fetchCashYears, fetchTradingName, yearOf } from "@/server/b3-history";

const decode = (url: string) =>
  JSON.parse(Buffer.from(url.split("/").pop()!, "base64").toString()) as Record<string, unknown>;

describe("B3 long proventos history", () => {
  it("parses B3 dates and ignores the 31/12/9999 placeholder", () => {
    expect(yearOf("21/08/2026")).toBe(2026);
    expect(yearOf("31/12/9999")).toBeNull();
    expect(yearOf("")).toBeNull();
  });

  it("finds the trading name of an issuer code among search results", async () => {
    const fake: typeof fetch = async () =>
      Response.json({
        results: [
          { issuingCompany: "BBAS", tradingName: "BRASIL" },
          { issuingCompany: "BBSE", tradingName: "BBSEGURIDADE" },
        ],
      });
    expect(await fetchTradingName("BBAS", { fetchImpl: fake })).toBe("BRASIL");
    expect(await fetchTradingName("XXXX", { fetchImpl: fake })).toBeNull();
  });

  it("collects years with cash proventos from every page (classes come one after another)", async () => {
    const pages: Record<number, { lastDatePriorEx: string; valueCash: string }[]> = {
      1: [
        { lastDatePriorEx: "21/08/2026", valueCash: "0,67" },
        { lastDatePriorEx: "10/05/2024", valueCash: "1,10" },
        { lastDatePriorEx: "10/05/2023", valueCash: "0,00" }, // zero: not a payment
      ],
      2: [
        { lastDatePriorEx: "10/05/2022", valueCash: "0,30" },
        { lastDatePriorEx: "10/05/2019", valueCash: "0,30" }, // older than the window
      ],
      // B3 lists one class after another: a newer PN row after old ON ones.
      3: [{ lastDatePriorEx: "10/05/2025", valueCash: "0,30" }],
    };
    const asked: number[] = [];
    const fake: typeof fetch = async (input) => {
      const { pageNumber } = decode(String(input)) as { pageNumber: number };
      asked.push(pageNumber);
      return Response.json(JSON.stringify({ page: { totalPages: 3 }, results: pages[pageNumber] }));
    };
    expect(await fetchCashYears("PETROBRAS", 2020, { fetchImpl: fake })).toEqual([
      2022, 2024, 2025, 2026,
    ]);
    expect(asked).toEqual([1, 2, 3]);
  });
});

describe("cash history by share class", () => {
  it("sums cash per class and year", async () => {
    const { fetchCashHistory, shareClassOf } = await import("@/server/b3-history");
    const fake: typeof fetch = async () =>
      Response.json({
        page: { totalPages: 1 },
        results: [
          { lastDatePriorEx: "21/08/2026", valueCash: "0,50", typeStock: "PN" },
          { lastDatePriorEx: "21/03/2026", valueCash: "0,25", typeStock: "PN" },
          { lastDatePriorEx: "21/03/2026", valueCash: "0,20", typeStock: "ON" },
          { lastDatePriorEx: "21/03/2025", valueCash: "1.000,00", typeStock: "ON" },
        ],
      });
    const h = await fetchCashHistory("X", 2021, { fetchImpl: fake });
    expect(h.byType).toEqual({ PN: { "2026": 0.75 }, ON: { "2026": 0.2, "2025": 1000 } });
    expect(shareClassOf("PN  N1")).toBe("PN");
    expect(shareClassOf("UNT N2")).toBe("UNT");
  });
});

describe("own share class in the long cash list", () => {
  it("matches the class, a lone class, or the only PN-type class", async () => {
    const { ownClassCash } = await import("@/server/opportunities");
    const h = (types: string[]) => ({
      cashEvents: types.map((t, i) => ({ d: `2026-0${i + 1}-01`, t, v: 1 })),
    });
    expect(ownClassCash(h(["ON", "PN"]), "PN  N2")?.map((e) => e.t)).toEqual(["PN"]);
    expect(ownClassCash(h(["ON"]), "UNT N2")?.length).toBe(1); // single class
    expect(ownClassCash(h(["ON", "PNB"]), "PNB N1")?.map((e) => e.t)).toEqual(["PNB"]);
    expect(ownClassCash(h(["ON", "PN B"]), "PNB N1")?.map((e) => e.t)).toEqual(["PN B"]);
    expect(ownClassCash(h(["ON", "PNA"]), "PNB N1")?.map((e) => e.t)).toEqual(["PNA"]); // only PN-type
    expect(ownClassCash(h(["ON", "PNA", "PNB"]), "UNT N2")).toBeNull();
    expect(ownClassCash(undefined, "ON")).toBeNull();
  });
});

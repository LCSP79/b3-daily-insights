import { describe, expect, it } from "vitest";
import {
  classify,
  dailyFileName,
  isComplete,
  parseCotahist,
  yearlyFileName,
} from "@/core/cotahist";
import { headerRecord, quoteRecord, sampleDailyFile, trailerRecord } from "./fixtures/cotahist";

describe("fixture builder", () => {
  it("produces 245-character records", () => {
    for (const line of sampleDailyFile().replace(/\r\n$/, "").split("\r\n"))
      expect(line).toHaveLength(245);
  });
});

describe("parseCotahist", () => {
  const result = parseCotahist(sampleDailyFile());

  it("reads header and trailer and confirms the file is complete", () => {
    expect(result.header).toEqual({
      fileName: "COTAHIST.2026",
      origin: "BOVESPA",
      generatedOn: "2026-12-04",
    });
    // Real files: trailer counts quote records only (9), seen includes header and trailer (11).
    expect(result.declaredRecords).toBe(9);
    expect(result.seenRecords).toBe(11);
    expect(isComplete(result)).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it("keeps spot stocks, units, FIIs and ETFs; drops fractional, options and forwards", () => {
    expect(result.quotes.map((q) => q.ticker)).toEqual([
      "BBAS3",
      "BBDC4",
      "TAEE11",
      "XPML11",
      "GOLD11",
      "OLDQ3",
    ]);
  });

  it("parses every field of a quote at the right position", () => {
    const bbas3 = result.quotes[0]!;
    expect(bbas3).toMatchObject({
      date: "2026-12-04",
      bdi: "02",
      ticker: "BBAS3",
      marketType: "010",
      shortName: "BRASIL",
      specification: "ON      NM",
      currency: "R$",
      open: 16.1,
      high: 16.42,
      low: 15.98,
      average: 16.2,
      close: 16.35,
      trades: 41230,
      quantity: 38_500_100,
      volume: 623_701_620.5,
      quoteFactor: 1,
      isin: "BRBBASACNOR3",
      distribution: 100,
      kind: "stock",
    });
  });

  it("classifies units, FIIs and ETFs", () => {
    const kinds = Object.fromEntries(result.quotes.map((q) => [q.ticker, q.kind]));
    expect(kinds).toMatchObject({ TAEE11: "unit", XPML11: "fii", GOLD11: "etf" });
  });

  it("divides prices by the quote factor", () => {
    const old = result.quotes.find((q) => q.ticker === "OLDQ3")!;
    expect(old.quoteFactor).toBe(1000);
    expect(old.close).toBeCloseTo(1.23456, 6);
  });

  it("can include the fractional market when asked", () => {
    const withFrac = parseCotahist(sampleDailyFile(), {
      bdi: ["02", "96"],
      marketTypes: ["010", "020"],
    });
    expect(withFrac.quotes.map((q) => q.ticker)).toContain("BBAS3F");
  });

  it("reports an incomplete file when the trailer count is wrong", () => {
    const lines = sampleDailyFile().replace(/\r\n$/, "").split("\r\n");
    lines.splice(2, 1); // drop one quote, trailer still says 9
    const r = parseCotahist(lines.join("\n"));
    expect(r.seenRecords).toBe(10);
    expect(isComplete(r)).toBe(false);
  });

  it("accepts header and trailer with trailing blanks stripped", () => {
    const stripped = sampleDailyFile()
      .split("\r\n")
      .map((l) => l.trimEnd())
      .join("\n");
    const r = parseCotahist(stripped);
    expect(r.header?.generatedOn).toBe("2026-12-04");
    expect(isComplete(r)).toBe(true);
  });

  it("reports a missing trailer as incomplete", () => {
    const lines = sampleDailyFile().replace(/\r\n$/, "").split("\r\n");
    lines.pop();
    expect(isComplete(parseCotahist(lines.join("\n")))).toBe(false);
  });

  it("collects errors for short or malformed lines without stopping", () => {
    const good = quoteRecord({
      date: "20261204",
      bdi: "02",
      ticker: "VALE3",
      spec: "ON      NM",
      open: 60,
      high: 61,
      low: 59,
      avg: 60,
      close: 60.5,
      trades: 1,
      qty: 100,
      volume: 6050,
    });
    const badNumber = good.slice(0, 108) + "00000000ABC12" + good.slice(121);
    const text = [
      headerRecord("COTAHIST.2026", "20261204"),
      "01SHORT",
      badNumber,
      good,
      trailerRecord("COTAHIST.2026", "20261204", 3),
    ].join("\n");
    const r = parseCotahist(text);
    expect(r.quotes.map((q) => q.ticker)).toEqual(["VALE3"]);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3]);
  });
});

it("rejects a trailer that counts header and trailer (would hide two missing lines)", () => {
  const lines = sampleDailyFile().replace(/\r\n$/, "").split("\r\n");
  const trailer = lines.at(-1)!;
  lines[lines.length - 1] = trailer.slice(0, 31) + String(11).padStart(11, "0") + trailer.slice(42);
  expect(isComplete(parseCotahist(lines.join("\n")))).toBe(false);
});

describe("classify", () => {
  it.each([
    ["02", "PETR4", "PN      N2", "stock"],
    ["02", "SANB11", "UNT     N2", "unit"],
    ["12", "HGLG11", "CI", "fii"],
    ["14", "BOVA11", "CI", "etf"],
    ["02", "XXXX11", "CI      ER", "etf"],
    ["02", "ABCD3", "DIR", "other"],
    ["08", "OIBR3", "ON      NM", "stock"],
    ["14", "ABCD11", "FIDC", "other"],
  ])("%s %s %s → %s", (bdi, ticker, spec, kind) => {
    expect(classify(bdi, ticker, spec)).toBe(kind);
  });
});

describe("file names", () => {
  it("builds B3 daily and yearly file names", () => {
    expect(dailyFileName("2026-12-04")).toBe("COTAHIST_D04122026.ZIP");
    expect(yearlyFileName(2025)).toBe("COTAHIST_A2025.ZIP");
  });
});

import { describe, expect, it } from "vitest";
import {
  b3Holidays,
  easterSunday,
  isTradingDay,
  lastTradingDayOfMonth,
  nextTradingDay,
  previousTradingDay,
  sessionToReport,
  tradingDaysBetween,
  weekday,
} from "@/core/calendar";

function weekdayClosures(year: number): string[] {
  return b3Holidays(year)
    .map((h) => h.date)
    .filter((d) => weekday(d) !== 0 && weekday(d) !== 6);
}

describe("easterSunday", () => {
  it.each([
    [2016, "2016-03-27"],
    [2019, "2019-04-21"],
    [2024, "2024-03-31"],
    [2025, "2025-04-20"],
    [2026, "2026-04-05"],
    [2027, "2027-03-28"],
  ])("%i → %s", (year, date) => {
    expect(easterSunday(year)).toBe(date);
  });
});

describe("B3 holidays", () => {
  it("2026 has 14 weekday closures (B3 OC 054/2025)", () => {
    expect(weekdayClosures(2026)).toEqual([
      "2026-01-01",
      "2026-02-16",
      "2026-02-17",
      "2026-04-03",
      "2026-04-21",
      "2026-05-01",
      "2026-06-04",
      "2026-09-07",
      "2026-10-12",
      "2026-11-02",
      "2026-11-20",
      "2026-12-24",
      "2026-12-25",
      "2026-12-31",
    ]);
  });

  it("2027 has 12 weekday closures (B3 OC 057/2026)", () => {
    expect(weekdayClosures(2027)).toEqual([
      "2027-01-01",
      "2027-02-08",
      "2027-02-09",
      "2027-03-26",
      "2027-04-21",
      "2027-05-27",
      "2027-09-07",
      "2027-10-12",
      "2027-11-02",
      "2027-11-15",
      "2027-12-24",
      "2027-12-31",
    ]);
  });

  it("Ash Wednesday is a trading day", () => {
    expect(isTradingDay("2026-02-18")).toBe(true);
    expect(isTradingDay("2027-02-10")).toBe(true);
  });

  it("trades on São Paulo holidays since 2022, not before", () => {
    expect(isTradingDay("2026-01-26")).toBe(true); // Monday; 25 Jan was Sunday
    expect(isTradingDay("2023-01-25")).toBe(true);
    expect(isTradingDay("2025-07-09")).toBe(true);
    expect(isTradingDay("2021-01-25")).toBe(false);
    expect(isTradingDay("2019-07-09")).toBe(false);
  });

  it("20 Nov: closed before 2022 (city), open 2022–2023, closed from 2024 (national)", () => {
    expect(isTradingDay("2019-11-20")).toBe(false);
    expect(isTradingDay("2023-11-20")).toBe(true);
    expect(isTradingDay("2024-11-20")).toBe(false);
    expect(isTradingDay("2025-11-20")).toBe(false);
  });

  it("weekends are closed", () => {
    expect(isTradingDay("2026-12-05")).toBe(false);
    expect(isTradingDay("2026-12-06")).toBe(false);
  });
});

describe("navigation", () => {
  it("previous/next trading day skip weekends and holidays", () => {
    expect(previousTradingDay("2026-12-07")).toBe("2026-12-04"); // Mon → Fri
    expect(nextTradingDay("2026-12-23")).toBe("2026-12-28"); // skips 24, 25, weekend
    expect(nextTradingDay("2026-12-30")).toBe("2027-01-04"); // skips 31, 1, weekend
    expect(previousTradingDay("2026-02-18")).toBe("2026-02-13"); // skips Carnival
  });

  it("lists trading days in a range", () => {
    expect(tradingDaysBetween("2026-12-21", "2026-12-31")).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
    ]);
  });

  it("finds the last trading day of a month", () => {
    expect(lastTradingDayOfMonth(2026, 12)).toBe("2026-12-30");
    expect(lastTradingDayOfMonth(2026, 11)).toBe("2026-11-30");
    expect(lastTradingDayOfMonth(2026, 2)).toBe("2026-02-27");
  });
});

describe("sessionToReport", () => {
  it("Saturday 10:00 Sydney covers Friday's session", () => {
    // 2026-12-05 10:00 AEDT = 2026-12-04 20:00 São Paulo (Fri, after close)
    expect(sessionToReport(new Date("2026-12-04T23:00:00Z"))).toBe("2026-12-04");
  });

  it("Tuesday 10:00 Sydney covers Monday's session", () => {
    expect(sessionToReport(new Date("2026-12-07T23:00:00Z"))).toBe("2026-12-07");
  });

  it("during the São Paulo session, reports the previous day", () => {
    // 2026-12-07 14:00 São Paulo
    expect(sessionToReport(new Date("2026-12-07T17:00:00Z"))).toBe("2026-12-04");
  });

  it("after a holiday, reports the last session before it", () => {
    // 2026-12-25 20:00 São Paulo (Christmas, closed) → 23 Dec
    expect(sessionToReport(new Date("2026-12-25T23:00:00Z"))).toBe("2026-12-23");
  });
});

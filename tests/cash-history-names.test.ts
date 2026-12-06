import { describe, expect, it } from "vitest";
import { cashNameVariants, fetchCashHistory } from "@/server/b3-history";
import { yearsInWindow } from "@/server/opportunities";

describe("B3 cash list and trading names with a slash", () => {
  it("tries the name with a dot and without the slash", () => {
    expect(cashNameVariants("CURY S/A    ")).toEqual(["CURY S/A", "CURY S.A", "CURY SA"]);
    expect(cashNameVariants("DIRECIONAL")).toEqual(["DIRECIONAL"]);
  });

  it("falls back to the next spelling when B3 returns nothing", async () => {
    const seen: string[] = [];
    const fake: typeof fetch = async (input) => {
      const payload = JSON.parse(
        Buffer.from(String(input).split("/").pop()!, "base64").toString(),
      ) as { tradingName: string };
      seen.push(payload.tradingName);
      const results =
        payload.tradingName === "CURY S.A"
          ? [
              { typeStock: "ON", valueCash: "0,52", lastDatePriorEx: "15/05/2026" },
              { typeStock: "ON", valueCash: "0,86", lastDatePriorEx: "27/11/2025" },
            ]
          : [];
      return new Response(
        JSON.stringify({ page: { totalPages: results.length ? 1 : 0 }, results }),
        { status: 200 },
      );
    };
    const h = await fetchCashHistory("CURY S/A", 2020, { fetchImpl: fake });
    expect(seen).toEqual(["CURY S/A", "CURY S.A"]);
    expect(h.years).toEqual([2025, 2026]);
  });
});

describe("years with proventos", () => {
  it("joins the long history with the last 12 months", () => {
    expect(yearsInWindow([2021, 2022, 2023, 2024], [2025, 2026], 2026)).toBe(5);
  });
  it("says 'no data' (null) when the long history is empty but the company paid recently", () => {
    expect(yearsInWindow([], [2026], 2026)).toBeNull();
    expect(yearsInWindow(null, [2026], 2026)).toBeNull();
  });
  it("is 0 only when neither shows a payment", () => {
    expect(yearsInWindow([], [], 2026)).toBe(0);
  });
});

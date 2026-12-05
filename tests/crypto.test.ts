import { describe, expect, it } from "vitest";
import { closeCandleStart, cryptoSymbol, fetchCloseCandle } from "@/server/crypto";

// Real response shape from data-api.binance.vision (BTCBRL, 04/12/2026 20:00 UTC).
const candle = (start: number) => [
  start,
  "278334.00000000",
  "279909.00000000",
  "275000.00000000",
  "276679.00000000",
  "26.34296000",
  start + 3_599_999,
  "7300598.64996000",
  4210,
  "12.66350000",
  "3510075.19424000",
  "0",
];

const fakeFetch =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    new Response(JSON.stringify(body), { status });

describe("crypto prices", () => {
  it("maps tickers to BRL pairs", () => {
    expect(cryptoSymbol("btc")).toBe("BTCBRL");
  });

  it("uses the candle that closes at the B3 close (21:00 UTC)", () => {
    expect(new Date(closeCandleStart("2026-12-04")).toISOString()).toBe("2026-12-04T20:00:00.000Z");
  });

  it("reads the close of that candle", async () => {
    const start = closeCandleStart("2026-12-04");
    const r = await fetchCloseCandle("BTC", "2026-12-04", {
      fetchImpl: fakeFetch([candle(start)]),
    });
    expect(r).toMatchObject({
      status: "ok",
      candle: { close: 276679, quoteVolume: 7300598.64996, trades: 4210 },
    });
  });

  it("reports when the candle doesn't exist yet (or Binance returns a later one)", async () => {
    const start = closeCandleStart("2026-12-04");
    expect((await fetchCloseCandle("BTC", "2026-12-04", { fetchImpl: fakeFetch([]) })).status).toBe(
      "not_available",
    );
    expect(
      (
        await fetchCloseCandle("BTC", "2026-12-04", {
          fetchImpl: fakeFetch([candle(start + 3_600_000)]),
        })
      ).status,
    ).toBe("not_available");
  });

  it("reports HTTP errors such as a refused region", async () => {
    const r = await fetchCloseCandle("BTC", "2026-12-04", {
      fetchImpl: fakeFetch({ msg: "restricted" }, 451),
    });
    expect(r).toEqual({ status: "error", message: "HTTP 451" });
  });
});

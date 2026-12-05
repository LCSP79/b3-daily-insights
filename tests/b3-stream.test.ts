import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { CotahistParser, parseCotahist, isComplete } from "@/core/cotahist";
import { downloadAndParse } from "@/server/b3";
import { headerRecord, quoteRecord, sampleDailyFile, trailerRecord } from "./fixtures/cotahist";

const latin1 = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0) & 0xff);

/** A fetch whose body arrives in small pieces, like a real network stream. */
function chunkedFetch(bytes: Uint8Array, chunkSize: number, status = 200): typeof fetch {
  return async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < bytes.length; i += chunkSize)
            controller.enqueue(bytes.slice(i, i + chunkSize));
          controller.close();
        },
      }),
      { status },
    );
}

describe("CotahistParser (incremental)", () => {
  it("gives the same result whatever the chunk size, including splits mid-line and mid-CRLF", () => {
    const text = sampleDailyFile();
    const whole = parseCotahist(text);
    for (const size of [1, 7, 244, 245, 246, 1000]) {
      const p = new CotahistParser();
      for (let i = 0; i < text.length; i += size) p.push(text.slice(i, i + size));
      expect(p.end()).toEqual(whole);
    }
  });

  it("handles a last line without a newline", () => {
    const p = new CotahistParser();
    p.push(sampleDailyFile().replace(/\r\n$/, ""));
    expect(isComplete(p.end())).toBe(true);
  });
});

describe("downloadAndParse (streaming)", () => {
  it("unzips and parses a body that arrives in small chunks", async () => {
    const zip = zipSync({ "COTAHIST_D04122026.TXT": latin1(sampleDailyFile()) });
    const r = await downloadAndParse(
      "COTAHIST_D04122026.ZIP",
      {},
      { fetchImpl: chunkedFetch(zip, 333) },
    );
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.result.quotes.map((q) => q.ticker)).toEqual(
      parseCotahist(sampleDailyFile()).quotes.map((q) => q.ticker),
    );
    expect(isComplete(r.result)).toBe(true);
    expect(r.bytes).toBe(zip.length);
  });

  it("keeps only wanted rows from a large file (options are discarded early)", async () => {
    const date = "20260105";
    const option = quoteRecord({
      date,
      bdi: "78",
      ticker: "PETRA100",
      market: "070",
      spec: "PN",
      open: 1,
      high: 1,
      low: 1,
      avg: 1,
      close: 1,
      trades: 1,
      qty: 100,
      volume: 100,
    });
    const stock = quoteRecord({
      date,
      bdi: "02",
      ticker: "PETR4",
      spec: "PN      N2",
      open: 40,
      high: 41,
      low: 39,
      avg: 40,
      close: 40.5,
      trades: 1000,
      qty: 1e6,
      volume: 4e7,
    });
    const n = 60_000;
    const body = [
      headerRecord("COTAHIST.2026", date),
      ...Array<string>(n).fill(option),
      stock,
      trailerRecord("COTAHIST.2026", date, n + 1),
    ].join("\r\n");
    const zip = zipSync({ "COTAHIST_A2026.TXT": latin1(body) });
    const r = await downloadAndParse(
      "COTAHIST_A2026.ZIP",
      {},
      { fetchImpl: chunkedFetch(zip, 64 * 1024) },
    );
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.result.quotes.map((q) => q.ticker)).toEqual(["PETR4"]);
    expect(r.result.seenRecords).toBe(n + 3);
    expect(isComplete(r.result)).toBe(true);
  });

  it("treats an HTML page as not published, and 404 likewise", async () => {
    const html = latin1("<html>Arquivo indisponível</html>");
    expect(
      (await downloadAndParse("X.ZIP", {}, { fetchImpl: chunkedFetch(html, 10) })).status,
    ).toBe("not_found");
    expect(
      (await downloadAndParse("X.ZIP", {}, { fetchImpl: chunkedFetch(new Uint8Array(), 1, 404) }))
        .status,
    ).toBe("not_found");
  });

  it("reports a truncated zip as an error", async () => {
    const zip = zipSync({ "COTAHIST_D04122026.TXT": latin1(sampleDailyFile()) }, { level: 9 });
    const cut = zip.slice(0, Math.floor(zip.length / 2));
    const r = await downloadAndParse(
      "COTAHIST_D04122026.ZIP",
      {},
      { fetchImpl: chunkedFetch(cut, 100) },
    );
    expect(r.status).toBe("error");
  });

  it("reports a zip without a TXT file", async () => {
    const zip = zipSync({ "readme.md": latin1("hello") });
    const r = await downloadAndParse("X.ZIP", {}, { fetchImpl: chunkedFetch(zip, 50) });
    expect(r).toMatchObject({ status: "error", message: "zip has no .TXT file" });
  });
});

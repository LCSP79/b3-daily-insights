import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { dailyUrl, downloadDaily, unzipCotahist, yearlyUrl } from "@/server/b3";
import { parseCotahist } from "@/core/cotahist";
import { sampleDailyFile } from "./fixtures/cotahist";

function latin1Bytes(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
}

function zipOf(name: string, text: string): Uint8Array {
  return zipSync({ [name]: latin1Bytes(text) });
}

const fakeFetch =
  (status: number, body: Uint8Array | string): typeof fetch =>
  async () =>
    new Response(typeof body === "string" ? body : Buffer.from(body), { status });

describe("B3 URLs", () => {
  it("builds daily and yearly URLs", () => {
    expect(dailyUrl("2026-12-04")).toBe(
      "https://bvmf.bmfbovespa.com.br/InstDados/SerHist/COTAHIST_D04122026.ZIP",
    );
    expect(yearlyUrl(2016)).toBe(
      "https://bvmf.bmfbovespa.com.br/InstDados/SerHist/COTAHIST_A2016.ZIP",
    );
  });
});

describe("unzipCotahist", () => {
  it("extracts the TXT and decodes Latin-1 (accents survive)", () => {
    const text = "NOME: SÃO PAULO AÇÃO";
    expect(unzipCotahist(zipOf("COTAHIST_D04122026.TXT", text))).toBe(text);
  });

  it("fails clearly when there is no TXT inside", () => {
    expect(() => unzipCotahist(zipSync({ "readme.md": new Uint8Array([65]) }))).toThrow(/no \.TXT/);
  });
});

describe("downloadDaily", () => {
  it("returns parsed-ready text for a real-looking zip", async () => {
    const zip = zipOf("COTAHIST_D04122026.TXT", sampleDailyFile());
    const r = await downloadDaily("2026-12-04", { fetchImpl: fakeFetch(200, zip) });
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(parseCotahist(r.text).quotes.length).toBe(6);
  });

  it("treats 404 as not published yet", async () => {
    const r = await downloadDaily("2026-12-04", { fetchImpl: fakeFetch(404, "") });
    expect(r).toMatchObject({ status: "not_found", httpStatus: 404 });
  });

  it("treats an HTML page with status 200 as not published", async () => {
    const r = await downloadDaily("2026-12-04", { fetchImpl: fakeFetch(200, "<html>erro</html>") });
    expect(r.status).toBe("not_found");
  });

  it("reports server errors and network failures without throwing", async () => {
    expect((await downloadDaily("2026-12-04", { fetchImpl: fakeFetch(503, "") })).status).toBe(
      "error",
    );
    const failing: typeof fetch = async () => {
      throw new Error("ECONNRESET");
    };
    expect(await downloadDaily("2026-12-04", { fetchImpl: failing })).toMatchObject({
      status: "error",
      message: "ECONNRESET",
    });
  });
});

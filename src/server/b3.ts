import { unzipSync } from "fflate";
import { dailyFileName, yearlyFileName } from "@/core/cotahist";

/**
 * Downloads COTAHIST files from B3's public historical-series service and
 * returns the TXT content decoded as Latin-1.
 *
 * Throttle: callers fetch one file at a time; never parallelize downloads.
 */

export const B3_SERIES_BASE = "https://bvmf.bmfbovespa.com.br/InstDados/SerHist/";

export type DownloadResult =
  | { status: "ok"; fileName: string; text: string; bytes: number }
  | { status: "not_found"; fileName: string; httpStatus: number }
  | { status: "error"; fileName: string; message: string };

export interface DownloadOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  baseUrl?: string;
}

export function dailyUrl(date: string, base = B3_SERIES_BASE): string {
  return base + dailyFileName(date);
}

export function yearlyUrl(year: number, base = B3_SERIES_BASE): string {
  return base + yearlyFileName(year);
}

/** Extract the first .TXT entry of a COTAHIST zip and decode it as Latin-1. */
export function unzipCotahist(zip: Uint8Array): string {
  const files = unzipSync(zip, { filter: (f) => /\.txt$/i.test(f.name) });
  const name = Object.keys(files)[0];
  if (!name) throw new Error("zip has no .TXT file");
  return new TextDecoder("latin1").decode(files[name]);
}

function looksLikeZip(bytes: Uint8Array): boolean {
  // "PK\x03\x04"
  return (
    bytes.length > 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

export async function downloadCotahist(
  fileName: string,
  options: DownloadOptions = {},
): Promise<DownloadResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = (options.baseUrl ?? B3_SERIES_BASE) + fileName;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 120_000);

  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { "user-agent": "b3-daily-insights (private, one file per day)" },
    });
    if (res.status === 404) return { status: "not_found", fileName, httpStatus: 404 };
    if (!res.ok) return { status: "error", fileName, message: `HTTP ${res.status}` };

    const bytes = new Uint8Array(await res.arrayBuffer());
    // B3 answers some missing files with an HTML page and status 200.
    if (!looksLikeZip(bytes)) return { status: "not_found", fileName, httpStatus: res.status };

    return { status: "ok", fileName, text: unzipCotahist(bytes), bytes: bytes.length };
  } catch (err) {
    const message =
      err instanceof Error ? (err.name === "AbortError" ? "timeout" : err.message) : String(err);
    return { status: "error", fileName, message };
  } finally {
    clearTimeout(timer);
  }
}

export const downloadDaily = (date: string, o?: DownloadOptions) =>
  downloadCotahist(dailyFileName(date), o);

export const downloadYear = (year: number, o?: DownloadOptions) =>
  downloadCotahist(yearlyFileName(year), o);

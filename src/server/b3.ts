import { Unzip, UnzipInflate, unzipSync } from "fflate";
import {
  CotahistParser,
  dailyFileName,
  yearlyFileName,
  type ParseOptions,
  type ParseResult,
} from "@/core/cotahist";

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

export type ParsedDownload =
  | { status: "ok"; fileName: string; result: ParseResult; bytes: number }
  | { status: "not_found"; fileName: string; httpStatus: number }
  | { status: "error"; fileName: string; message: string };

/**
 * Streaming download + unzip + parse. Memory stays small even for yearly
 * files (~700 MB of text once unzipped): bytes are inflated and parsed as
 * they arrive, and only rows that pass the filters are kept.
 */
export async function downloadAndParse(
  fileName: string,
  parseOptions: ParseOptions = {},
  options: DownloadOptions = {},
): Promise<ParsedDownload> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = (options.baseUrl ?? B3_SERIES_BASE) + fileName;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 240_000);

  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { "user-agent": "b3-daily-insights (private, one file per day)" },
    });
    if (res.status === 404) return { status: "not_found", fileName, httpStatus: 404 };
    if (!res.ok || !res.body) return { status: "error", fileName, message: `HTTP ${res.status}` };

    const parser = new CotahistParser(parseOptions);
    const decoder = new TextDecoder("latin1");
    let foundTxt = false;
    let inflateError: Error | null = null;
    let txtDone = false;

    const unzip = new Unzip((file) => {
      if (foundTxt || !/\.txt$/i.test(file.name)) return;
      foundTxt = true;
      file.ondata = (err, data, final) => {
        if (err) {
          inflateError = err;
          return;
        }
        parser.push(decoder.decode(data, { stream: !final }));
        if (final) txtDone = true;
      };
      file.start();
    });
    unzip.register(UnzipInflate);

    const reader = res.body.getReader();
    let bytes = 0;
    let first = true;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        unzip.push(new Uint8Array(0), true);
        break;
      }
      if (first) {
        first = false;
        // B3 answers some missing files with an HTML page and status 200.
        if (!looksLikeZip(value)) {
          await reader.cancel();
          return { status: "not_found", fileName, httpStatus: res.status };
        }
      }
      bytes += value.length;
      unzip.push(value);
      if (inflateError) throw inflateError;
    }

    if (inflateError) throw inflateError;
    if (!foundTxt) return { status: "error", fileName, message: "zip has no .TXT file" };
    if (!txtDone)
      return { status: "error", fileName, message: "zip ended before the TXT was complete" };
    return { status: "ok", fileName, result: parser.end(), bytes };
  } catch (err) {
    const message =
      err instanceof Error ? (err.name === "AbortError" ? "timeout" : err.message) : String(err);
    return { status: "error", fileName, message };
  } finally {
    clearTimeout(timer);
  }
}

export const parseDaily = (date: string, o?: DownloadOptions) =>
  downloadAndParse(dailyFileName(date), {}, o);

export const parseYear = (year: number, o?: DownloadOptions) =>
  downloadAndParse(yearlyFileName(year), {}, o);

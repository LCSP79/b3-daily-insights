import { Inflate, unzipSync } from "fflate";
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
 * files (~780 MB of text once unzipped): bytes are inflated and parsed as
 * they arrive, and only rows that pass the filters are kept.
 *
 * B3 zips hold one file and use "data descriptors" (sizes come after the
 * data, flag 0x8). Generic streaming unzippers then have to search the
 * compressed bytes for the descriptor signature, which can occur by chance in
 * a large file and cut it short ("unexpected EOF" on COTAHIST_A2025.ZIP). So
 * we read the local header ourselves and hand the raw deflate stream to the
 * inflater, which knows where the data ends.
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
    let finished = false;
    const inflater = new Inflate((data, final) => {
      parser.push(decoder.decode(data, { stream: !final }));
      if (final) finished = true;
    });

    const reader = res.body.getReader();
    let bytes = 0;
    let head: Uint8Array = new Uint8Array(0); // bytes until the local header is complete
    let dataStarted = false;

    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        // Signal end of input; the inflater stops at the deflate stream's own
        // final block and ignores the descriptor and central directory after it.
        if (dataStarted && !finished) inflater.push(new Uint8Array(0), true);
        break;
      }
      bytes += value.length;
      let chunk: Uint8Array = value;

      if (!dataStarted) {
        head = concat(head, chunk);
        if (head.length >= 4 && !looksLikeZip(head)) {
          // B3 answers some missing files with an HTML page and status 200.
          await reader.cancel();
          return { status: "not_found", fileName, httpStatus: res.status };
        }
        if (head.length < 30) continue;
        const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
        const method = dv.getUint16(8, true);
        const nameLen = dv.getUint16(26, true);
        const extraLen = dv.getUint16(28, true);
        const start = 30 + nameLen + extraLen;
        if (head.length < start) continue;
        const name = new TextDecoder("latin1").decode(head.subarray(30, 30 + nameLen));
        if (!/\.txt$/i.test(name)) {
          await reader.cancel();
          return { status: "error", fileName, message: "zip has no .TXT file" };
        }
        if (method !== 8) {
          await reader.cancel();
          return { status: "error", fileName, message: `unsupported zip method ${method}` };
        }
        dataStarted = true;
        chunk = head.subarray(start);
        head = new Uint8Array(0);
      }

      if (chunk.length > 0) inflater.push(chunk);
    }

    if (!dataStarted) {
      return bytes === 0
        ? { status: "not_found", fileName, httpStatus: res.status }
        : { status: "error", fileName, message: "truncated zip header" };
    }
    if (!finished)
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

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export const parseDaily = (date: string, o?: DownloadOptions) =>
  downloadAndParse(dailyFileName(date), {}, o);

export const parseYear = (year: number, o?: DownloadOptions) =>
  downloadAndParse(yearlyFileName(year), {}, o);

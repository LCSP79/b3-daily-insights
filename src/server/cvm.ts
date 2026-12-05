import type { Db } from "mongodb";
import { unzipSync } from "fflate";
import {
  buildFiling,
  cnpjToCvm,
  sharesByCnpj,
  statementRows,
  type CvmRow,
  type Filing,
} from "@/core/fundamentals";
import { getSetting, saveFilings, setSetting } from "./store";

/**
 * CVM open data: yearly (DFP) and quarterly (ITR) financial statements of
 * listed companies. Reachable from Vercel and GitHub Actions (probed
 * 06/12/2026: ITR 2026 zip 30 MB, DFP 2025 zip 13 MB).
 */
export const CVM_BASE = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC";

export type FilingKind = "DFP" | "ITR";

export const cvmZipUrl = (kind: FilingKind, year: number) =>
  `${CVM_BASE}/${kind}/DADOS/${kind.toLowerCase()}_cia_aberta_${year}.zip`;

/** Only the accounts the metrics use; everything else is dropped while parsing. */
const KEEP = /^(3\.0[15]|3\.11(\.\d+)?|6\.01\.01\.\d+|1\.01\.\d+|2\.0[12]\.\d+|2\.0\d(\.\d+)?)$/;

function decode(bytes: Uint8Array) {
  return new TextDecoder("latin1").decode(bytes);
}

/** Inflate just one member of the zip (others are skipped), as latin1 text. */
function member(zip: Uint8Array, name: string): string | null {
  const files = unzipSync(zip, { filter: (f) => f.name === name });
  const data = files[name];
  return data ? decode(data) : null;
}

function rowsOf(zip: Uint8Array, name: string): CvmRow[] {
  const text = member(zip, name);
  if (!text) return [];
  // Drop unwanted accounts before building objects (the files run to 150 MB).
  const lines = text.split(/\r?\n/);
  const header = lines[0] ?? "";
  const codeAt = header.split(";").indexOf("CD_CONTA");
  const kept = [header];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line) continue;
    const code = line.split(";", codeAt + 1)[codeAt] ?? "";
    if (KEEP.test(code)) kept.push(line);
  }
  return statementRows(kept.join("\n"));
}

function byCompanyDate(rows: CvmRow[]) {
  const out = new Map<string, CvmRow[]>();
  for (const r of rows) {
    const k = `${r.cvm}|${r.dtRefer}`;
    let list = out.get(k);
    if (!list) out.set(k, (list = []));
    list.push(r);
  }
  return out;
}

/**
 * Parse one yearly file of a kind into filings, consolidated statements
 * first and individual statements for companies without them.
 */
export function filingsFromZip(kind: FilingKind, year: number, zip: Uint8Array): Filing[] {
  const prefix = `${kind.toLowerCase()}_cia_aberta`;
  const index = member(zip, `${prefix}_${year}.csv`);
  const capital = member(zip, `${prefix}_composicao_capital_${year}.csv`);
  const cvmByCnpj = index ? cnpjToCvm(index) : new Map<string, string>();
  const shares = new Map<string, number>(); // `${cvm}|${dtRefer}` → shares
  if (capital) {
    for (const [cnpj, byDate] of sharesByCnpj(capital)) {
      const cvm = cvmByCnpj.get(cnpj);
      if (!cvm) continue;
      for (const [date, n] of byDate) shares.set(`${cvm}|${date}`, n);
    }
  }

  const out: Filing[] = [];
  for (const scope of ["con", "ind"] as const) {
    const dre = byCompanyDate(rowsOf(zip, `${prefix}_DRE_${scope}_${year}.csv`));
    const dfc = byCompanyDate(rowsOf(zip, `${prefix}_DFC_MI_${scope}_${year}.csv`));
    const bpa = byCompanyDate(rowsOf(zip, `${prefix}_BPA_${scope}_${year}.csv`));
    const bpp = byCompanyDate(rowsOf(zip, `${prefix}_BPP_${scope}_${year}.csv`));
    for (const [key, rows] of dre) {
      const [cvm, dtRefer] = key.split("|") as [string, string];
      // Individual statements only for companies that file no consolidated ones.
      if (scope === "ind" && out.some((f) => f.cvm === cvm && f.dtRefer === dtRefer)) continue;
      out.push(
        buildFiling(
          kind,
          cvm,
          dtRefer,
          rows,
          dfc.get(key) ?? [],
          bpa.get(key) ?? [],
          bpp.get(key) ?? [],
          shares.get(key) ?? null,
        ),
      );
    }
  }
  return out;
}

export interface CvmLoad {
  kind: FilingKind;
  year: number;
  status: "ok" | "not_found" | "error";
  filings: number;
  message?: string;
}

export async function loadCvmYear(
  db: Db,
  kind: FilingKind,
  year: number,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<CvmLoad> {
  try {
    const res = await (opts.fetchImpl ?? fetch)(cvmZipUrl(kind, year), {
      signal: AbortSignal.timeout(120_000),
    });
    if (res.status === 404) return { kind, year, status: "not_found", filings: 0 };
    if (!res.ok) return { kind, year, status: "error", filings: 0, message: `HTTP ${res.status}` };
    const zip = new Uint8Array(await res.arrayBuffer());
    const filings = filingsFromZip(kind, year, zip);
    await saveFilings(db, filings);
    await setSetting(db, `cvm:${kind}:${year}`, {
      loadedAt: new Date().toISOString(),
      filings: filings.length,
    });
    return { kind, year, status: "ok", filings: filings.length };
  } catch (err) {
    return {
      kind,
      year,
      status: "error",
      filings: 0,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * What to (re)load: the last five yearly files (loaded once; the last one
 * monthly, as late filers arrive) and this year's quarterly file (weekly).
 */
export async function cvmPlan(
  db: Db,
  today: string,
): Promise<{ kind: FilingKind; year: number }[]> {
  const year = Number(today.slice(0, 4));
  const wanted: { kind: FilingKind; year: number; maxAgeDays: number }[] = [
    { kind: "ITR", year, maxAgeDays: 7 },
    { kind: "DFP", year: year - 1, maxAgeDays: 30 },
    ...[2, 3, 4, 5].map((k) => ({ kind: "DFP" as const, year: year - k, maxAgeDays: 365 })),
  ];
  const out: { kind: FilingKind; year: number }[] = [];
  for (const w of wanted) {
    const s = await getSetting<{ loadedAt: string }>(db, `cvm:${w.kind}:${w.year}`);
    const age = s ? (Date.parse(today) - Date.parse(s.loadedAt)) / 86_400_000 : Infinity;
    if (age > w.maxAgeDays) out.push({ kind: w.kind, year: w.year });
  }
  return out;
}

/** Load what the plan asks for, until the deadline. */
export async function refreshCvm(
  db: Db,
  today: string,
  opts: { deadline?: number; fetchImpl?: typeof fetch } = {},
) {
  const plan = await cvmPlan(db, today);
  const done: CvmLoad[] = [];
  for (const p of plan) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    done.push(await loadCvmYear(db, p.kind, p.year, opts));
  }
  return { done, remaining: plan.length - done.length };
}

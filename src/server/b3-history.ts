/**
 * Long proventos history from B3 (Phase 3).
 *
 * The "supplement" pages used for proventos keep only about 12 months of
 * cash distributions, too short for "paid in 4 of the last 5 years". B3's
 * cash-dividend list goes back decades but is keyed by the company's
 * trading name, so: issuer code → trading name → years with a cash event.
 * Probed from GitHub Actions on 06/12/2026 (PETROBRAS back to 2007).
 */

const BASE = "https://sistemaswebb3-listados.b3.com.br/listedCompaniesProxy/CompanyCall";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

export interface FetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

async function getJson(url: string, opts: FetchOptions): Promise<unknown> {
  const res = await (opts.fetchImpl ?? fetch)(url, {
    headers: { accept: "application/json", "user-agent": "b3-daily-insights (private)" },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
  });
  if (!res.ok) throw new Error(`B3 HTTP ${res.status}`);
  let body: unknown = JSON.parse(await res.text());
  // B3 sometimes double-encodes its JSON.
  if (typeof body === "string") body = JSON.parse(body);
  return body;
}

export const initialCompaniesUrl = (code: string) =>
  `${BASE}/GetInitialCompanies/${b64({ language: "pt-br", pageNumber: 1, pageSize: 20, company: code })}`;

export const cashDividendsUrl = (tradingName: string, pageNumber: number) =>
  `${BASE}/GetListedCashDividends/${b64({ language: "pt-br", pageNumber, pageSize: 120, tradingName })}`;

/** Trading name and CVM code of an issuer (e.g. "BBAS" → "BRASIL", 1023), or null if not listed. */
export async function fetchCompany(
  code: string,
  opts: FetchOptions = {},
): Promise<{ tradingName: string; codeCVM: string | null } | null> {
  const body = (await getJson(initialCompaniesUrl(code), opts)) as {
    results?: { issuingCompany?: string; tradingName?: string; codeCVM?: string }[];
  };
  const hit = (body.results ?? []).find((r) => r.issuingCompany?.trim() === code);
  const tradingName = hit?.tradingName?.trim();
  if (!tradingName) return null;
  const cvm = Number(hit?.codeCVM);
  return { tradingName, codeCVM: Number.isFinite(cvm) && cvm > 0 ? String(cvm) : null };
}

/** Trading name for an issuer code (e.g. "BBAS" → "BRASIL"), or null if not listed. */
export async function fetchTradingName(code: string, opts: FetchOptions = {}) {
  return (await fetchCompany(code, opts))?.tradingName ?? null;
}

/** dd/mm/yyyy → yyyy; null for B3's "no date" (31/12/9999) or malformed values. */
export function yearOf(brDate: string | undefined): number | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((brDate ?? "").trim());
  if (!m) return null;
  const y = Number(m[3]);
  return y >= 1990 && y < 9000 ? y : null;
}

export interface CashHistory {
  /** Years with at least one cash distribution (any share class). */
  years: number[];
  /** Sum of cash per share, by share class (ON, PN, PNA, UNT…) and year. */
  byType: Record<string, Record<string, number>>;
  /**
   * Each cash event: data-com (YYYY-MM-DD), share class and value per share
   * as declared (not adjusted for later splits).
   */
  events: { d: string; t: string; v: number }[];
}

/**
 * Cash distributions back to `sinceYear` (by the last day "com"). Rows come
 * newest first, so paging stops once older rows appear.
 */
/**
 * Spellings of a trading name to try on the cash-dividend list. B3 gives
 * "CURY S/A" as Cury's trading name but its list only answers to "CURY S.A."
 * (or "CURY SA"): a slash in the name returns nothing (probed 06/12/2026).
 */
export function cashNameVariants(tradingName: string): string[] {
  const name = tradingName.trim().replace(/\s+/g, " ");
  return [...new Set([name, name.replace(/\//g, "."), name.replace(/\//g, "")])];
}

export async function fetchCashHistory(
  tradingName: string,
  sinceYear: number,
  opts: FetchOptions = {},
): Promise<CashHistory> {
  let last: CashHistory = { years: [], byType: {}, events: [] };
  for (const name of cashNameVariants(tradingName)) {
    last = await fetchCashHistoryAs(name, sinceYear, opts);
    if (last.events.length > 0) return last;
  }
  return last;
}

async function fetchCashHistoryAs(
  tradingName: string,
  sinceYear: number,
  opts: FetchOptions,
): Promise<CashHistory> {
  const years = new Set<number>();
  const byType: Record<string, Record<string, number>> = {};
  const events: CashHistory["events"] = [];
  // B3 sorts the list by share class first (all ON, then PN...), so an old
  // date does not mean the end: read every page, or a second class is lost
  // (Bradesco's PN sat on page 4 of 8, after ON rows from 2002).
  for (let page = 1; page <= 20; page++) {
    const body = (await getJson(cashDividendsUrl(tradingName, page), opts)) as {
      page?: { totalPages?: number };
      results?: { lastDatePriorEx?: string; valueCash?: string; typeStock?: string }[];
    };
    const rows = body.results ?? [];
    for (const r of rows) {
      const y = yearOf(r.lastDatePriorEx);
      if (y === null) continue;
      const value = Number((r.valueCash ?? "0").replace(/\./g, "").replace(",", "."));
      if (y < sinceYear || !(value > 0)) continue;
      years.add(y);
      const type = (r.typeStock ?? "").trim().toUpperCase() || "?";
      const t = (byType[type] ??= {});
      t[y] = (t[y] ?? 0) + value;
      const d = r.lastDatePriorEx!.trim();
      events.push({ d: `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}`, t: type, v: value });
    }
    if (rows.length === 0 || page >= (body.page?.totalPages ?? 1)) break;
  }
  return { years: [...years].sort((a, b) => a - b), byType, events };
}

/** Years with at least one cash distribution, back to `sinceYear`. */
export async function fetchCashYears(
  tradingName: string,
  sinceYear: number,
  opts: FetchOptions = {},
) {
  return (await fetchCashHistory(tradingName, sinceYear, opts)).years;
}

/** Share class of a B3 specification ("PN  N1" → "PN", "UNT N2" → "UNT"). */
export function shareClassOf(spec: string | undefined): string | null {
  const t = (spec ?? "").trim().split(/\s+/)[0]?.toUpperCase();
  return t ? t : null;
}

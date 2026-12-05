import { parseSupplement, type SupplementParse } from "@/core/corporate-events";

/**
 * Client for B3's listed-company and listed-fund pages (the JSON endpoints
 * behind b3.com.br company pages). Public, no key. Be polite: callers make
 * one request at a time with a pause between them.
 */

const BASE = "https://sistemaswebb3-listados.b3.com.br";

export type IssuerKind = "company" | "fund";

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");

export function supplementUrl(code: string, kind: IssuerKind): string {
  return kind === "company"
    ? `${BASE}/listedCompaniesProxy/CompanyCall/GetListedSupplementCompany/${b64({ issuingCompany: code, language: "pt-br" })}`
    : `${BASE}/fundsProxy/fundsCall/GetListedSupplementFunds/${b64({ cnpj: "0", identifierFund: code, typeFund: 7 })}`;
}

export type SupplementResult =
  | ({ status: "ok"; code: string; kind: IssuerKind } & SupplementParse)
  | { status: "empty"; code: string; kind: IssuerKind }
  | { status: "error"; code: string; kind: IssuerKind; message: string };

export async function fetchSupplement(
  code: string,
  kind: IssuerKind,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<SupplementResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20_000);
  try {
    const res = await (opts.fetchImpl ?? fetch)(supplementUrl(code, kind), {
      signal: controller.signal,
      headers: { accept: "application/json", "user-agent": "b3-daily-insights (private)" },
    });
    if (!res.ok) return { status: "error", code, kind, message: `HTTP ${res.status}` };
    const text = await res.text();
    if (text.trim() === "" || text.trim() === '""') return { status: "empty", code, kind };
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { status: "error", code, kind, message: "response is not JSON" };
    }
    const parsed = parseSupplement(body);
    return { status: "ok", code, kind, ...parsed };
  } catch (err) {
    const message =
      err instanceof Error ? (err.name === "AbortError" ? "timeout" : err.message) : String(err);
    return { status: "error", code, kind, message };
  } finally {
    clearTimeout(timer);
  }
}

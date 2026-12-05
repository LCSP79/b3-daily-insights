/**
 * Corporate events (proventos and share changes) from B3's listed-company
 * pages, keyed by ISIN so they match COTAHIST tickers (units included).
 *
 * Source format (checked 06/12/2026 on BBDC, BBAS, MGLU, TAEE, PLPL, XPML,
 * TRXF, MXRF): a JSON string holding JSON, with
 * - cashDividends: { isinCode, rate "0,01724982600", label, lastDatePrior
 *   (data-com, dd/mm/yyyy), paymentDate, approvedOn, relatedTo }
 * - stockDividends: { isinCode, factor, label, lastDatePrior, approvedOn }
 *   - DESDOBRAMENTO: factor = % of new shares (300 → 1 becomes 4)
 *   - GRUPAMENTO: factor = multiplier (0,1 → 10 become 1)
 *   - BONIFICACAO: factor = % of new shares (5 → 5 per 100)
 */
import { nextTradingDay } from "./calendar";

export type CashKind = "dividendo" | "jcp" | "rendimento" | "outro";

export type CorporateEvent =
  | {
      kind: "cash";
      isin: string;
      cashKind: CashKind;
      label: string;
      /** Value per share/unit, BRL (gross: JCP pays 15% income tax at source). */
      amount: number;
      /** Last day to own the asset to receive it (data-com). */
      dataCom: string;
      /** First trading day without the right (ex-date). */
      exDate: string;
      paymentDate?: string;
      approvedOn?: string;
      relatedTo?: string;
    }
  | {
      kind: "split" | "reverse_split" | "bonus";
      isin: string;
      label: string;
      /** New units per old unit (2 = 1:2 split, 0.1 = 10:1 reverse split, 1.05 = 5% bonus). */
      ratio: number;
      dataCom: string;
      exDate: string;
      approvedOn?: string;
    };

/** "4.900,00000000000" → 4900 */
export function parseBrNumber(raw: string | undefined | null): number | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  if (s === "") return null;
  const n = Number(s.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** "18/04/2022" → "2022-04-18" */
export function parseBrDate(raw: string | undefined | null): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(raw ?? "").trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

export function cashKindOf(label: string): CashKind {
  const l = label.toUpperCase();
  if (l.includes("JRS") || l.includes("JUROS")) return "jcp";
  if (l.includes("RENDIMENTO")) return "rendimento";
  if (l.includes("DIVIDENDO")) return "dividendo";
  return "outro";
}

/** B3 sometimes double-encodes: the body is a JSON string holding JSON. */
export function unwrapJson(body: unknown): unknown {
  let v = body;
  for (let i = 0; i < 2 && typeof v === "string"; i++) {
    if (v.trim() === "") return null;
    try {
      v = JSON.parse(v);
    } catch {
      return null;
    }
  }
  return v;
}

interface RawCash {
  isinCode?: string;
  assetIssued?: string;
  rate?: string;
  label?: string;
  lastDatePrior?: string;
  paymentDate?: string;
  approvedOn?: string;
  relatedTo?: string;
}

interface RawStock {
  isinCode?: string;
  assetIssued?: string;
  factor?: string;
  label?: string;
  lastDatePrior?: string;
  approvedOn?: string;
}

export interface SupplementParse {
  events: CorporateEvent[];
  /** Entries we could not interpret, for the admin page. */
  skipped: { label: string; reason: string }[];
}

/** Parse a GetListedSupplementCompany / GetListedSupplementFunds response body. */
export function parseSupplement(body: unknown): SupplementParse {
  const out: SupplementParse = { events: [], skipped: [] };
  const data = unwrapJson(body);
  const root = (Array.isArray(data) ? data[0] : data) as
    { cashDividends?: RawCash[]; stockDividends?: RawStock[] } | null | undefined;
  if (!root || typeof root !== "object") return out;

  for (const c of root.cashDividends ?? []) {
    const isin = (c.isinCode || c.assetIssued || "").trim();
    const amount = parseBrNumber(c.rate);
    const dataCom = parseBrDate(c.lastDatePrior);
    const label = (c.label ?? "").trim();
    if (!isin || amount === null || amount <= 0 || !dataCom) {
      out.skipped.push({ label, reason: "missing isin, value or data-com" });
      continue;
    }
    out.events.push({
      kind: "cash",
      isin,
      cashKind: cashKindOf(label),
      label,
      amount,
      dataCom,
      exDate: nextTradingDay(dataCom),
      paymentDate: parseBrDate(c.paymentDate) ?? undefined,
      approvedOn: parseBrDate(c.approvedOn) ?? undefined,
      relatedTo: c.relatedTo?.trim() || undefined,
    });
  }

  for (const s of root.stockDividends ?? []) {
    const isin = (s.isinCode || s.assetIssued || "").trim();
    const factor = parseBrNumber(s.factor);
    const dataCom = parseBrDate(s.lastDatePrior);
    const label = (s.label ?? "").trim().toUpperCase();
    if (!isin || factor === null || factor <= 0 || !dataCom) {
      out.skipped.push({ label, reason: "missing isin, factor or data-com" });
      continue;
    }
    const base = {
      isin,
      label,
      dataCom,
      exDate: nextTradingDay(dataCom),
      approvedOn: parseBrDate(s.approvedOn) ?? undefined,
    };
    if (label.startsWith("DESDOBRAMENTO")) {
      out.events.push({ ...base, kind: "split", ratio: 1 + factor / 100 });
    } else if (label.startsWith("GRUPAMENTO")) {
      out.events.push({ ...base, kind: "reverse_split", ratio: factor });
    } else if (label.startsWith("BONIFICA")) {
      out.events.push({ ...base, kind: "bonus", ratio: 1 + factor / 100 });
    } else {
      out.skipped.push({ label, reason: "unknown stock event" });
    }
  }

  return out;
}

/** Issuer code used by B3's company and fund pages: first 4 letters of the ticker. */
export function issuerCode(ticker: string): string {
  return ticker.slice(0, 4).toUpperCase();
}

/** Sum of cash per unit with data-com in (from, to]. */
export function cashBetween(events: readonly CorporateEvent[], from: string, to: string): number {
  return events
    .filter((e) => e.kind === "cash" && e.dataCom > from && e.dataCom <= to)
    .reduce((s, e) => s + (e.kind === "cash" ? e.amount : 0), 0);
}

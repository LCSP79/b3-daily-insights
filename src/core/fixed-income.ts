import { parseCsv } from "./csv";
import { accrueByCdi, type DailyRate } from "./finance";

/**
 * XP fixed income (CDB/LCA/LCI) and account cash.
 *
 * Valuation rule for now (PLAN §4.10, docs/decisions.md): start from the last
 * value shown by XP and accrue it by the contracted % of CDI after that date.
 * Accruing from the principal since the application date came out about
 * 0.6% above XP for every lot, so it is not used until that is explained.
 */

export interface FixedIncomeLot {
  id: string;
  account: string;
  /** CDB | LCA | LCI | Saldo (account cash) */
  product: string;
  issuer: string;
  applicationDate?: string;
  maturity?: string;
  /** Fraction of CDI, e.g. 0.815. 0 for account cash. */
  pctOfCdi: number;
  taxExempt: boolean;
  principal?: number;
  status: "active" | "redeemed";
  note?: string;
  lastValue?: number;
  lastValueDate?: string;
}

export function parseFixedIncomeCsv(text: string): FixedIncomeLot[] {
  return parseCsv(text).map((r, i) => {
    const rate = (r.rate ?? "").trim();
    const m = /^([\d.,]+)%\s*CDI$/i.exec(rate);
    const num = (s?: string) => (s && s.trim() ? Number(s.replace(",", ".")) : undefined);
    return {
      id: `${r.account}|${r.product}|${r.issuer}|${r.application_date || "-"}|${r.principal || i}`,
      account: r.account!,
      product: r.product!,
      issuer: r.issuer!,
      applicationDate: r.application_date || undefined,
      maturity: r.maturity || undefined,
      pctOfCdi: m ? Number(m[1]!.replace(",", ".")) / 100 : 0,
      taxExempt: r.tax_exempt === "yes",
      principal: num(r.principal),
      status: r.status === "redeemed" ? "redeemed" : "active",
      note: r.note || undefined,
      lastValue: num(r.xp_value),
      lastValueDate: r.xp_value_date || undefined,
    };
  });
}

export interface LotValue {
  lot: FixedIncomeLot;
  value: number;
  /** "xp" when the value is XP's own figure, "estimated" when accrued after it. */
  basis: "xp" | "estimated";
}

/** Value of each active lot at the end of `date`. */
export function valueFixedIncome(
  lots: readonly FixedIncomeLot[],
  date: string,
  cdi: readonly DailyRate[],
): LotValue[] {
  const out: LotValue[] = [];
  for (const lot of lots) {
    if (lot.status !== "active" || lot.lastValue === undefined || !lot.lastValueDate) continue;
    if (lot.applicationDate && lot.applicationDate > date) continue;
    if (date <= lot.lastValueDate || lot.pctOfCdi === 0) {
      out.push({
        lot,
        value: lot.lastValue,
        basis: date === lot.lastValueDate ? "xp" : "estimated",
      });
      continue;
    }
    const until = lot.maturity && lot.maturity < date ? lot.maturity : date;
    out.push({
      lot,
      value: accrueByCdi(lot.lastValue, lot.lastValueDate, until, lot.pctOfCdi, cdi),
      basis: "estimated",
    });
  }
  return out;
}

export const lotLabel = (lot: FixedIncomeLot) =>
  lot.product === "Saldo" ? "Saldo em conta" : `${lot.product} ${lot.issuer}`;

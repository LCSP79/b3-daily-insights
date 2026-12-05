import { z } from "zod";
import { parseCsv } from "./csv";
import type { Transaction } from "./positions";

/**
 * Reads data/seed/transactions_seed.csv. Rows with status "confirmed" become
 * transactions; anything else (e.g. "missing_qty_price") is returned as
 * pending so the importer can show what still needs the owner's data.
 */

const rowSchema = z.object({
  account: z.string().min(1),
  ticker: z
    .string()
    .min(2) // crypto tickers such as BTC are short
    .transform((s) => s.toUpperCase()),
  asset_class: z.string().min(1),
  trade_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  type: z.enum(["buy", "sell", "opening_balance", "split", "reverse_split", "bonus"]),
  quantity: z.string(),
  unit_price: z.string(),
  fees: z.string().default("0"),
  ratio: z.string().optional(),
  source: z.string().optional(),
  status: z.string().default("confirmed"),
  note: z.string().optional(),
});

export interface PendingRow {
  line: number;
  ticker: string;
  tradeDate: string;
  status: string;
  note?: string;
}

export interface SeedResult {
  transactions: Transaction[];
  pending: PendingRow[];
  errors: { line: number; message: string }[];
}

function num(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === "") return undefined;
  const n = Number(raw.replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

export function parseTransactionsCsv(text: string): SeedResult {
  const result: SeedResult = { transactions: [], pending: [], errors: [] };

  parseCsv(text).forEach((raw, i) => {
    const line = i + 2; // header is line 1
    const parsed = rowSchema.safeParse(raw);
    if (!parsed.success) {
      result.errors.push({
        line,
        message: parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; "),
      });
      return;
    }
    const r = parsed.data;

    if (r.status !== "confirmed") {
      result.pending.push({
        line,
        ticker: r.ticker,
        tradeDate: r.trade_date,
        status: r.status,
        note: r.note || undefined,
      });
      return;
    }

    const quantity = num(r.quantity) ?? 0;
    const unitPrice = num(r.unit_price) ?? 0;
    const fees = num(r.fees) ?? 0;
    const ratio = num(r.ratio);
    if ([quantity, unitPrice, fees].some(Number.isNaN) || Number.isNaN(ratio)) {
      result.errors.push({ line, message: "invalid number" });
      return;
    }

    result.transactions.push({
      account: r.account,
      ticker: r.ticker,
      assetClass: r.asset_class,
      tradeDate: r.trade_date,
      type: r.type,
      quantity,
      unitPrice,
      fees,
      ...(ratio !== undefined ? { ratio } : {}),
      ...(r.note ? { note: r.note } : {}),
    });
  });

  return result;
}

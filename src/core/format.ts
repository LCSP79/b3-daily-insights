/** Brazilian Portuguese number formatting for customer-facing text. */

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const pct = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const signedPct = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
// Up to 8 decimals so crypto quantities (0,04206429 BTC) show in full.
const qty = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 8 });

/** Intl uses a non-breaking space after "R$"; plain spaces are friendlier in email. */
const nbsp = / | /g;

export const formatBRL = (v: number) => brl.format(v).replace(nbsp, " ");
export const formatSignedBRL = (v: number) => (v > 0 ? "+" : "") + formatBRL(v);
export const formatPct = (fraction: number) => pct.format(fraction).replace(nbsp, " ");
export const formatSignedPct = (fraction: number) => signedPct.format(fraction).replace(nbsp, " ");
export const formatQty = (v: number) => qty.format(v);

/** YYYY-MM-DD → DD/MM/YYYY */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

export const CLASS_LABELS: Record<string, string> = {
  stock: "Ações",
  unit: "Units",
  fii: "FIIs",
  etf: "ETFs",
  fixed_income: "Renda fixa",
  tesouro: "Tesouro Direto",
  cash: "Caixa",
  crypto: "Cripto",
};

export const classLabel = (c: string) => CLASS_LABELS[c] ?? c;

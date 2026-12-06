/** Shared helpers for the hand-built SVG charts (no chart library). */

/** Clean tick values covering [min, max]. */
export function niceTicks(min: number, max: number, count = 5): number[] {
  if (!(max > min)) {
    const v = max || 1;
    return [0, v];
  }
  const raw = (max - min) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Number(v.toFixed(10)));
  return out;
}

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const full = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

/** Axis label for BRL: "R$ 250 mil", "R$ 1,2 mi"; full below 10.000. */
export function axisBRL(v: number): string {
  if (Math.abs(v) < 10_000) return `R$ ${full.format(v)}`;
  return `R$ ${compact.format(v)}`.replace(/ /g, " ");
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2026-06" or "2026-06-30" → "jun/26" */
export function monthLabel(isoMonth: string): string {
  return `${MONTHS[Number(isoMonth.slice(5, 7)) - 1]}/${isoMonth.slice(2, 4)}`;
}

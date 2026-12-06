import type { PeriodResult } from "@/core/period-returns";
import type { PeriodTable, Period } from "@/server/class-returns";

const brl0 = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  maximumFractionDigits: 0,
});
const brl2 = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const pct = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const clean = (s: string) => s.replace(/ /g, " ");

/** Short money for a phone cell: cents only below R$ 100. */
export function moneyShort(v: number) {
  const abs = Math.abs(v);
  const body = clean((abs < 100 ? brl2 : brl0).format(abs));
  if (abs < 0.005) return body;
  return `${v > 0 ? "+" : "−"}${body}`;
}

/** Difference in percentage points, e.g. "−2,89 p.p.". */
export function ppShort(v: number | null) {
  if (v === null) return "—";
  const body = clean(pp2.format(Math.abs(v) * 100));
  if (Math.abs(v) < 0.00005) return "0,00 p.p.";
  return `${v > 0 ? "+" : "−"}${body} p.p.`;
}
const pp2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function pctShort(v: number | null) {
  if (v === null) return "—";
  if (Math.abs(v) < 0.00005) return clean(pct.format(0));
  return `${v > 0 ? "+" : "−"}${clean(pct.format(Math.abs(v)))}`;
}

const tone = (v: number) => (Math.abs(v) < 0.005 ? "" : v > 0 ? "up" : "down");

function Cell({ r }: { r: PeriodResult }) {
  return (
    <td className={`n ${tone(r.gain)}`}>
      <span className="pr-money">{moneyShort(r.gain)}</span>
      <span className="pr-pct">{pctShort(r.pct)}</span>
    </td>
  );
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/**
 * Result of each asset class today, in the month, against the average cost,
 * in the year and in the last 12 months, in R$ and %. On a phone the first
 * three fill the screen and the rest are a sideways swipe away, with the class
 * column kept in place.
 */
export function PeriodReturns({ table, session }: { table: PeriodTable; session: string }) {
  const month = MONTHS[Number(session.slice(5, 7)) - 1];
  const heads: [Period | "vsCost", string, string][] = [
    ["day", "Hoje", `desde o fechamento de ${br(table.from.day)}`],
    ["month", "No mês", `${month} até hoje, desde o fechamento de ${br(table.from.month)}`],
    [
      "vsCost",
      "Vs. preço médio",
      "Valor de hoje mais os proventos desde a compra, contra o custo da posição (preço médio × quantidade; valor aplicado na renda fixa)",
    ],
    ["year", "No ano", `desde o fechamento de ${br(table.from.year)}`],
    ["l12m", "12 meses", `desde ${br(table.from.l12m)}`],
  ];
  const rows = [
    { key: "total", label: "Total", ...table.total },
    ...table.classes.map((c) => ({ ...c, key: c.key as string })),
  ];
  return (
    <div
      className="pr-scroll"
      tabIndex={0}
      aria-label="Tabela por classe; deslize para o lado para ver mais"
    >
      <table className="period-returns">
        <caption className="sr-only">
          Resultado por classe de ativo: hoje, no mês, contra o preço médio, no ano e em 12 meses
        </caption>
        <thead>
          <tr>
            <th scope="col">Classe</th>
            {heads.map(([k, label, title]) => (
              <th key={k} scope="col" className="n" title={title}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={r.key === "total" ? "total" : undefined}>
              <th scope="row">
                {r.label}
                <span className="pr-value">{clean(brl0.format(r.value))}</span>
              </th>
              {heads.map(([k]) => (
                <Cell key={k} r={r[k]} />
              ))}
            </tr>
          ))}
          {table.extras.map((x) => (
            <tr key={x.key} className="extra">
              <th scope="row">
                {x.label}
                <span className="pr-value">{clean(brl0.format(x.value))}</span>
              </th>
              {heads.map(([k]) => (
                <td key={k} className="n muted">
                  —
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const br = (d: string) => d.split("-").reverse().join("/");

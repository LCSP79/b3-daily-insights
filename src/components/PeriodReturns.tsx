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
 * Result of each asset class today, in the month and in the year, in R$ and
 * %. Laid out as a small four-column table that fits a phone screen.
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
  ];
  return (
    <table className="period-returns">
      <caption className="sr-only">
        Resultado por classe de ativo: hoje, no mês e contra o preço médio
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
        <tr className="total">
          <th scope="row">
            Total
            <span className="pr-value">{clean(brl0.format(table.total.value))}</span>
          </th>
          <Cell r={table.total.day} />
          <Cell r={table.total.month} />
          <Cell r={table.total.vsCost} />
        </tr>
        {table.classes.map((c) => (
          <tr key={c.key}>
            <th scope="row">
              {c.label}
              <span className="pr-value">{clean(brl0.format(c.value))}</span>
            </th>
            <Cell r={c.day} />
            <Cell r={c.month} />
            <Cell r={c.vsCost} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const br = (d: string) => d.split("-").reverse().join("/");

"use client";

import { useState } from "react";
import { formatBRL } from "@/core/format";
import type { MonthPoint } from "@/server/portfolio";
import { LineChart } from "./LineChart";
import { SortableTable } from "./SortableTable";
import { monthLabel } from "./chart-utils";

const RANGES = [
  { key: "max", label: "Máx", months: null },
  { key: "12", label: "12 meses", months: 12 },
  { key: "6", label: "6 meses", months: 6 },
  { key: "3", label: "3 meses", months: 3 },
] as const;

/**
 * Patrimônio, the CDI-only portfolio and net contributions, month end by
 * month end, over a chosen range. "N meses" shows N months of change: the
 * last N month ends plus the one before them as the starting point.
 */
export function MonthlyEvolution({ months: all }: { months: MonthPoint[] }) {
  const [range, setRange] = useState<(typeof RANGES)[number]["key"]>("max");
  const n = RANGES.find((r) => r.key === range)!.months;
  const months = n === null ? all : all.slice(-(n + 1));

  return (
    <>
      <h2>
        Evolução mês a mês<small>fim de cada mês</small>
      </h2>
      {all.length > 1 ? (
        <>
          <div className="filters">
            <div className="toggle" role="group" aria-label="Período">
              {RANGES.map((r) => (
                <button
                  key={r.key}
                  type="button"
                  aria-pressed={range === r.key}
                  onClick={() => setRange(r.key)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>
          <LineChart
            title="Patrimônio, carteira só CDI e aportes, mês a mês"
            legend
            x={months.map((m) => m.month)}
            series={[
              {
                id: "real",
                label: "Patrimônio real",
                color: "var(--s1)",
                values: months.map((m) => m.real),
              },
              {
                id: "cdi",
                label: "Se rendesse 100% do CDI",
                color: "var(--s2)",
                values: months.map((m) => m.shadow),
              },
              {
                id: "aportes",
                label: "Aportes líquidos",
                color: "var(--s3)",
                values: months.map((m) => m.contributed),
              },
            ]}
          />
          <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.5rem 0 0" }}>
            O patrimônio real aparece a partir de quando há registro (planilha desde jun/26; o app
            passa a gravar todo dia).
          </p>
          <details className="table-view">
            <summary>Ver tabela</summary>
            <SortableTable
              columns={[
                { label: "Mês" },
                { label: "Aportes líquidos", numeric: true, desc: true },
                { label: "Só CDI", numeric: true, desc: true },
                { label: "Patrimônio real", numeric: true, desc: true },
              ]}
              rows={months.map((m) => ({
                key: m.month,
                sort: [m.month, m.contributed, m.shadow, m.real],
                cells: [
                  monthLabel(m.month),
                  formatBRL(m.contributed),
                  formatBRL(m.shadow),
                  m.real !== null ? formatBRL(m.real) : "—",
                ],
              }))}
            />
          </details>
        </>
      ) : (
        <p className="muted">
          Importe os aportes e carregue o CDI na Administração para ver a evolução.
        </p>
      )}
    </>
  );
}

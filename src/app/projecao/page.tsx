import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import { formatBRL, formatDate, formatPct } from "@/core/format";
import { DISCLAIMER } from "@/core/digest";
import type { ProjectionPoint } from "@/core/projection";
import {
  buildDashboard,
  buildProjection,
  FIXED_SCENARIO_RATE,
  PROJECTION_CHART_LABELS,
  PROJECTION_YEARS,
} from "@/server/portfolio";
import { Nav } from "@/components/Nav";
import { SortableTable } from "@/components/SortableTable";
import { ProjectionChart, type YearPoint } from "./ProjectionChart";

export default function ProjecaoPage() {
  return (
    <main className="dash">
      <Nav current="/projecao" />
      <Suspense fallback={<p className="muted">Calculando a projeção…</p>}>
        <Projecao />
      </Suspense>
    </main>
  );
}

const yearEnds = (pts: ProjectionPoint[]): YearPoint[] =>
  pts
    .filter((p) => p.month.endsWith("-12"))
    .map((p) => ({ year: p.month.slice(0, 4), contributed: p.contributed, value: p.value }));

const num = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

async function Projecao() {
  const session = await getSession();
  if (!session?.user) redirect("/entrar");
  const db = await getDb();
  const d = await buildDashboard(db);
  if (!d) return <p className="muted">Ainda não há dados.</p>;

  const p = await buildProjection(db, d);
  const fixedLabel = `CDI fixo em ${formatPct(FIXED_SCENARIO_RATE).replace(",0", "")}`;
  const scenarios = [
    ...(p.focusPts ? [{ id: "focus", label: "Focus (base)", points: yearEnds(p.focusPts) }] : []),
    { id: "fixo", label: fixedLabel, points: yearEnds(p.fixed) },
  ];
  // The current month is not projected: its year end is today's value.
  const today = { contributed: d.contributed, value: d.total };
  const at = (pts: ProjectionPoint[] | null, y: number) =>
    pts
      ? (pts.find((x) => x.month === `${y}-12`) ??
        (`${y}-12` === d.sessionDate.slice(0, 7) ? { month: `${y}-12`, ...today } : null))
      : null;
  const yearLabel = (y: number) =>
    `dez/${String(y).slice(2)}${`${y}-12` === d.sessionDate.slice(0, 7) ? " (hoje)" : ""}`;
  const y = p.plan.yearly;

  return (
    <>
      <section className="card">
        <h2>
          Projeção até 2040
          <small>
            a partir de {formatBRL(d.total)} em {formatDate(d.sessionDate)}
          </small>
        </h2>
        <ProjectionChart scenarios={scenarios} labelled={PROJECTION_CHART_LABELS.map(String)} />
        <div style={{ marginTop: "1rem" }}>
          <SortableTable
            columns={[
              { label: "Fim de" },
              { label: "Aportado até lá", numeric: true, desc: true },
              ...(p.focusPts ? [{ label: "Focus (base)", numeric: true, desc: true }] : []),
              { label: fixedLabel, numeric: true, desc: true },
            ]}
            className="stack"
            rows={PROJECTION_YEARS.filter((year) => at(p.fixed, year)).map((year) => {
              const f = at(p.fixed, year)!;
              const fo = at(p.focusPts, year);
              return {
                key: String(year),
                sort: [year, f.contributed, ...(fo ? [fo.value] : []), f.value],
                cells: [
                  yearLabel(year),
                  formatBRL(f.contributed),
                  ...(fo ? [formatBRL(fo.value)] : []),
                  formatBRL(f.value),
                ],
              };
            })}
          />
        </div>
      </section>

      <section className="card">
        <h2>Premissas</h2>
        <ul className="plain">
          <li>
            Aportes de {formatBRL(p.plan.monthly)} por mês e {formatBRL(y.amount)} todo mês de maio
            a partir de {y.fromYear}
            {y.mode === "replace"
              ? " (em maio entra só o aporte anual, no lugar do mensal — confirmar)"
              : " (somado ao aporte do mês)"}
            .
          </li>
          <li>
            A carteira inteira rende 100% do CDI, bruto (sem imposto de renda e sem inflação).
            Valores em reais de cada ano, não corrigidos pela inflação.
          </li>
          <li>
            {p.focus ? (
              <>
                Focus (base): mediana da Selic esperada no boletim Focus de{" "}
                {formatDate(p.focus.asOf)}
                {" — "}
                {Object.entries(p.focus.byYear)
                  .map(([yr, v]) => `${yr}: ${num.format(v)}%`)
                  .join(", ")}
                ; depois do último ano, mantém o último valor. CDI = Selic − 0,10 ponto.
              </>
            ) : (
              "Focus ainda não carregado (Administração → Banco Central)."
            )}
          </li>
          <li>{fixedLabel} ao ano em todo o período, como na planilha.</li>
        </ul>
      </section>

      <div className="notes">
        <p>{DISCLAIMER}</p>
      </div>
    </>
  );
}

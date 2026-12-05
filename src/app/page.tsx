import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import {
  classLabel,
  formatBRL,
  formatDate,
  formatPct,
  formatQty,
  formatSignedBRL,
  formatSignedPct,
} from "@/core/format";
import { DISCLAIMER } from "@/core/digest";
import { buildDashboard, MONTHLY_COST_AUD, RESERVE_ALERT_MONTHS } from "@/server/portfolio";
import { Nav } from "@/components/Nav";
import { LineChart } from "@/components/LineChart";
import { Allocation } from "@/components/Allocation";
import { monthLabel } from "@/components/chart-utils";
import { lastClosedMonthLabel } from "@/core/fixed-income";

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="dash">
      <Nav current="/" />
      <Suspense fallback={<p className="muted">Carregando o painel…</p>}>
        <Painel searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const sign = (v: number | null | undefined) => (v == null || v === 0 ? "" : v > 0 ? "up" : "down");
const num = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 });

async function Painel({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  const session = await getSession();
  if (!session?.user) redirect("/entrar");

  const conta = (await searchParams).conta;
  const account = typeof conta === "string" && conta ? conta : undefined;
  const d = await buildDashboard(await getDb(), undefined, { account });
  if (!d) {
    return (
      <div className="card">
        <p>Ainda não há cotações carregadas.</p>
        <Link href="/admin">Ir para a Administração →</Link>
      </div>
    );
  }

  const h = d.holdings;
  const reserveLow = d.reserve && d.reserve.months < RESERVE_ALERT_MONTHS;
  const months = d.monthly;

  return (
    <>
      <div className="filters">
        <div className="toggle" role="group" aria-label="Corretora">
          {[null, ...d.accounts].map((a) => (
            <Link
              key={a ?? "todas"}
              href={a ? `/?conta=${encodeURIComponent(a)}` : "/"}
              aria-current={d.account === a ? "true" : undefined}
              className="toggle-link"
            >
              {a ?? "Todas"}
            </Link>
          ))}
        </div>
        {d.account ? (
          <span className="muted" style={{ fontSize: "0.8125rem" }}>
            Mostrando só {d.account}: posições, aportes, CDI, retorno e gráficos.
          </span>
        ) : null}
      </div>
      <div className="grid kpis">
        <div className="tile hero">
          <p className="label">Patrimônio total em {formatDate(d.sessionDate)}</p>
          <p className="value">{formatBRL(d.total)}</p>
          <p className="sub">
            {h.total.dayChangeValue === null ? (
              "Sem cotação do pregão anterior para comparar"
            ) : (
              <>
                No dia (ações, FIIs, ETFs e cripto):{" "}
                <span className={sign(h.total.dayChangeValue)}>
                  {formatSignedBRL(h.total.dayChangeValue)}
                  {h.total.dayChangePct !== null
                    ? ` (${formatSignedPct(h.total.dayChangePct)})`
                    : ""}
                </span>
              </>
            )}
          </p>
        </div>
        <div className="tile">
          <p className="label">Resultado sobre o que você aportou</p>
          <p className={`value ${sign(d.gain)}`}>{formatSignedBRL(d.gain)}</p>
          <p className="sub">
            {d.contributed > 0 ? `${formatSignedPct(d.gain / d.contributed)} sobre ` : ""}
            {formatBRL(d.contributed)} aportados
          </p>
        </div>
        <div className="tile">
          <p className="label">Se tudo rendesse 100% do CDI</p>
          <p className="value">{d.shadow ? formatBRL(d.shadow.value) : "—"}</p>
          <p className="sub">
            {d.pctOfCdi !== null
              ? `Seu ganho é ${formatPct(d.pctOfCdi)} do ganho do CDI (bruto, sem IR)`
              : "CDI ainda não carregado"}
          </p>
        </div>
        <div className="tile">
          <p className="label">Retorno ao ano (TIR)</p>
          <p className="value">{d.xirr.portfolio !== null ? formatPct(d.xirr.portfolio) : "—"}</p>
          <p className="sub">
            CDI no mesmo período: {d.xirr.cdi !== null ? formatPct(d.xirr.cdi) : "—"}
          </p>
        </div>
        <div className="tile">
          <p className="label">Reserva em dólar australiano</p>
          <p className="value">{d.reserve ? `${num.format(d.reserve.months)} meses` : "—"}</p>
          <p className="sub">
            {d.reserve ? (
              <>
                <span className={`status ${reserveLow ? "warn" : "ok"}`}>
                  {reserveLow ? "Abaixo de 6 meses" : "Acima de 6 meses"}
                </span>
                <br />
                A$ {Math.round(d.reserve.totalAud).toLocaleString("pt-BR")} ÷ A${" "}
                {MONTHLY_COST_AUD.toLocaleString("pt-BR")} por mês (PTAX{" "}
                {formatDate(d.reserve.date)})
              </>
            ) : (
              "Câmbio ainda não carregado"
            )}
          </p>
        </div>
      </div>

      <div className="grid two">
        <section className="card" style={{ gridColumn: "1 / -1" }}>
          <h2>
            Evolução mês a mês<small>fim de cada mês</small>
          </h2>
          {months.length > 1 ? (
            <>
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
                O patrimônio real aparece a partir de quando há registro (planilha desde jun/26; o
                app passa a gravar todo dia).
              </p>
              <details className="table-view">
                <summary>Ver tabela</summary>
                <div className="scroll-x">
                  <table className="num">
                    <thead>
                      <tr>
                        <th>Mês</th>
                        <th className="n">Aportes líquidos</th>
                        <th className="n">Só CDI</th>
                        <th className="n">Patrimônio real</th>
                      </tr>
                    </thead>
                    <tbody>
                      {months.map((m) => (
                        <tr key={m.month}>
                          <td>{monthLabel(m.month)}</td>
                          <td className="n">{formatBRL(m.contributed)}</td>
                          <td className="n">{formatBRL(m.shadow)}</td>
                          <td className="n">{m.real !== null ? formatBRL(m.real) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          ) : (
            <p className="muted">
              Importe os aportes e carregue o CDI na Administração para ver a evolução.
            </p>
          )}
        </section>

        <section className="card">
          <h2>Alocação</h2>
          <Allocation parts={d.allocation} />
        </section>

        <section className="card">
          <h2>Por corretora</h2>
          <div className="scroll-x">
            <table className="num">
              <thead>
                <tr>
                  <th>Corretora</th>
                  <th className="n">Valor</th>
                  <th className="n">Aportado</th>
                  <th className="n">Resultado</th>
                  <th className="n">Peso</th>
                </tr>
              </thead>
              <tbody>
                {d.byAccount.map((a) => (
                  <tr key={a.account}>
                    <td>
                      {a.account}
                      <div className="muted" style={{ fontSize: "0.75rem" }}>
                        {[
                          a.marketValue ? `renda variável ${formatBRL(a.marketValue)}` : null,
                          a.fixedIncome ? `renda fixa ${formatBRL(a.fixedIncome)}` : null,
                          a.cash ? `saldo ${formatBRL(a.cash)}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </td>
                    <td className="n">{formatBRL(a.value)}</td>
                    <td className="n">{formatBRL(a.contributed)}</td>
                    <td className={`n ${sign(a.gain)}`}>
                      {formatSignedBRL(a.gain)}
                      {a.contributed > 0 ? (
                        <div style={{ fontSize: "0.75rem" }}>
                          {formatSignedPct(a.gain / a.contributed)}
                        </div>
                      ) : null}
                    </td>
                    <td className="n">{formatPct(a.weight)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.5rem 0 0" }}>
            Aportado = aportes menos retiradas de cada conta.
          </p>
        </section>

        <section className="card">
          <h2>Insights do dia</h2>
          {d.insights.length ? (
            <ul className="insights">
              {d.insights.slice(0, 8).map((i) => (
                <li key={i.id}>
                  {i.severity === "attention" ? <span className="status warn">Atenção</span> : null}{" "}
                  {i.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nada fora do normal hoje.</p>
          )}
          <h2 style={{ marginTop: "1.25rem" }}>Próximas data-com</h2>
          {d.upcoming.length ? (
            <table className="num">
              <thead>
                <tr>
                  <th>Ativo</th>
                  <th>Data-ex</th>
                  <th className="n">Por cota</th>
                </tr>
              </thead>
              <tbody>
                {d.upcoming.slice(0, 8).map((u) => (
                  <tr key={`${u.ticker}-${u.exDate}-${u.amountPerUnit}`}>
                    <td>
                      {u.ticker} <span className="muted">{u.kind}</span>
                    </td>
                    <td>{formatDate(u.exDate)}</td>
                    <td className="n">{formatBRL(u.amountPerUnit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">Nenhuma anunciada para os próximos 45 dias.</p>
          )}
        </section>

        <section className="card" style={{ gridColumn: "1 / -1" }}>
          <h2>
            Ações, FIIs, ETFs e cripto<small>fechamento de {formatDate(h.sessionDate)}</small>
          </h2>
          <div className="scroll-x">
            <table className="num">
              <thead>
                <tr>
                  <th>Ativo</th>
                  <th className="n">Quantidade</th>
                  <th className="n">Preço médio</th>
                  <th className="n">Preço</th>
                  <th className="n">No dia</th>
                  <th className="n">Valor</th>
                  <th className="n">Resultado</th>
                  <th className="n">Proventos</th>
                  <th className="n">Peso</th>
                </tr>
              </thead>
              <tbody>
                {h.byClass.map((c) => (
                  <ClassRows key={c.assetClass} cls={c.assetClass} rows={h.rows} sub={c} />
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {d.fixedIncome.length || d.cash ? (
          <section className="card" style={{ gridColumn: "1 / -1" }}>
            <h2>
              Renda fixa e saldo<small>{formatBRL(d.fixedIncomeTotal + d.cash)}</small>
            </h2>
            <div className="scroll-x">
              <table className="num">
                <thead>
                  <tr>
                    <th>Título</th>
                    <th>Taxa</th>
                    <th>Aplicação</th>
                    <th>Vencimento</th>
                    <th className="n">Aplicado</th>
                    <th className="n">Valor</th>
                    <th className="n">No dia</th>
                    <th className="n">{monthLabel(lastClosedMonthLabel(d.sessionDate))}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.fixedIncome.map((f) => (
                    <tr key={f.lot.id}>
                      <td>
                        {f.label}
                        {f.lot.taxExempt ? <span className="muted"> · isento</span> : null}
                      </td>
                      <td>{`${num.format(f.lot.pctOfCdi * 100)}% CDI`}</td>
                      <td>{f.lot.applicationDate ? formatDate(f.lot.applicationDate) : "—"}</td>
                      <td>{f.lot.maturity ? formatDate(f.lot.maturity) : "—"}</td>
                      <td className="n">{f.lot.principal ? formatBRL(f.lot.principal) : "—"}</td>
                      <td className="n">{formatBRL(f.value)}</td>
                      <td className="n">{f.dayGain ? formatSignedBRL(f.dayGain) : "—"}</td>
                      <td className="n">
                        {f.lastMonthGain !== null ? formatSignedBRL(f.lastMonthGain) : "—"}
                      </td>
                    </tr>
                  ))}
                  {d.cash > 0 ? (
                    <tr>
                      <td>Saldo em conta</td>
                      <td colSpan={4} />
                      <td className="n">{formatBRL(d.cash)}</td>
                      <td colSpan={2} />
                    </tr>
                  ) : null}
                  {d.fixedIncome.length ? (
                    <tr className="sub">
                      <td colSpan={5}>Total da renda fixa</td>
                      <td className="n">{formatBRL(d.fixedIncomeTotal)}</td>
                      <td className="n">
                        {formatSignedBRL(d.fixedIncome.reduce((s, f) => s + f.dayGain, 0))}
                      </td>
                      <td className="n">
                        {formatSignedBRL(
                          d.fixedIncome.reduce((s, f) => s + (f.lastMonthGain ?? 0), 0),
                        )}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.5rem 0 0" }}>
              Ganhos brutos (antes do IR nos CDBs). &quot;No dia&quot; usa o CDI do último dia
              publicado pelo Banco Central; o mês fechado vai do último dia do mês anterior ao
              último dia do mês. Valores pelo último valor mostrado pela XP
              {d.fixedIncome[0]?.lot.lastValueDate
                ? ` (${formatDate(d.fixedIncome[0].lot.lastValueDate)})`
                : ""}
              , corrigidos pelo CDI depois dessa data.
            </p>
          </section>
        ) : null}
      </div>

      <div className="notes">
        {d.notes.map((n) => (
          <p key={n}>{n}</p>
        ))}
        <p>{DISCLAIMER}</p>
      </div>
    </>
  );
}

type Rows = Awaited<ReturnType<typeof buildDashboard>>;
type Holdings = NonNullable<Rows>["holdings"];

function ClassRows({
  cls,
  rows,
  sub,
}: {
  cls: string;
  rows: Holdings["rows"];
  sub: Holdings["byClass"][number];
}) {
  const mine = rows.filter((r) => r.assetClass === cls);
  return (
    <>
      <tr className="sub">
        <td colSpan={5}>{classLabel(cls)}</td>
        <td className="n">{formatBRL(sub.marketValue)}</td>
        <td className={`n ${sign(sub.pnl)}`}>
          {formatSignedBRL(sub.pnl)}
          {sub.pnlPct !== null ? ` (${formatSignedPct(sub.pnlPct)})` : ""}
        </td>
        <td />
        <td className="n">{formatPct(sub.weight)}</td>
      </tr>
      {mine.map((r) => (
        <tr key={r.ticker}>
          <td>
            <Link href={`/ativo/${r.ticker}`}>{r.ticker}</Link>
          </td>
          <td className="n">{formatQty(r.quantity)}</td>
          <td className="n">{formatBRL(r.avgCost)}</td>
          <td className="n">
            {r.close !== null ? formatBRL(r.close) : "—"}
            {r.stalePrice && r.priceDate ? (
              <span className="muted"> ({formatDate(r.priceDate)})</span>
            ) : null}
          </td>
          <td className={`n ${sign(r.dayChangePct)}`}>
            {r.dayChangePct !== null ? formatSignedPct(r.dayChangePct) : "—"}
          </td>
          <td className="n">{formatBRL(r.marketValue)}</td>
          <td className={`n ${sign(r.pnl)}`}>
            {r.pnl !== null ? formatSignedBRL(r.pnl) : "—"}
            {r.pnlPct !== null ? ` (${formatSignedPct(r.pnlPct)})` : ""}
          </td>
          <td className="n">{r.incomeReceived > 0 ? formatBRL(r.incomeReceived) : "—"}</td>
          <td className="n">{formatPct(r.weight)}</td>
        </tr>
      ))}
    </>
  );
}

import { Fragment, Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import { formatBRL, formatDate, formatPct, formatSignedBRL, formatSignedPct } from "@/core/format";
import { DISCLAIMER } from "@/core/digest";
import { buildDashboard, MONTHLY_COST_AUD, RESERVE_ALERT_MONTHS } from "@/server/portfolio";
import { Nav } from "@/components/Nav";
import { LineChart } from "@/components/LineChart";
import { Allocation } from "@/components/Allocation";
import { HoldingsTable } from "@/components/HoldingsTable";
import { SortableTable } from "@/components/SortableTable";
import { monthLabel } from "@/components/chart-utils";
import { lastClosedMonthLabel } from "@/core/fixed-income";
import { PeriodReturns, moneyShort, pctShort } from "@/components/PeriodReturns";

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
const pct2 = new Intl.NumberFormat("pt-BR", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const formatPct2 = (v: number) => pct2.format(v).replace(/\u00a0/g, " ");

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
  const lastMonth = monthLabel(lastClosedMonthLabel(d.sessionDate));
  const inMonth = d.fixedIncome.filter((f) => f.lastMonthGain !== null && f.lastMonthBase);
  const monthGain = inMonth.reduce((s, f) => s + f.lastMonthGain!, 0);
  const monthNet = inMonth.reduce((s, f) => s + f.lastMonthGain! * (1 - f.irRate), 0);
  const monthBase = inMonth.reduce((s, f) => s + f.lastMonthBase!, 0);
  const reserveLow = d.reserve && d.reserve.months < RESERVE_ALERT_MONTHS;
  const months = d.monthly;
  const p = d.periods;
  const moved = h.rows.filter((r) => r.dayChangePct !== null && !r.stalePrice);
  const movers = {
    up: moved
      .filter((r) => r.dayChangePct! > 0)
      .sort((a, b) => b.dayChangePct! - a.dayChangePct!)
      .slice(0, 5),
    down: moved
      .filter((r) => r.dayChangePct! < 0)
      .sort((a, b) => a.dayChangePct! - b.dayChangePct!)
      .slice(0, 5),
  };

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
      <div className="grid top">
        <div className="tile hero">
          <p className="label">Patrimônio total em {formatDate(d.sessionDate)}</p>
          <p className="value">{formatBRL(d.total)}</p>
          <table className="hero-periods">
            <caption className="sr-only">
              Resultado da carteira por período, comparado com o CDI
            </caption>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Período</span>
                </th>
                <th scope="col">Carteira</th>
                <th scope="col" title="CDI acumulado no mesmo período, bruto">
                  CDI
                </th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ["Hoje", p.total.day, p.cdi.day],
                  ["No mês", p.total.month, p.cdi.month],
                  ["No ano", p.total.year, p.cdi.year],
                  ["12 meses", p.total.l12m, p.cdi.l12m],
                ] as const
              ).map(([label, r, cdi]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td className={sign(r.gain)}>
                    {moneyShort(r.gain)} ({pctShort(r.pct)})
                  </td>
                  <td>{cdi === null ? "—" : pctShort(cdi)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row">Vs. preço médio</th>
                <td className={sign(p.total.vsCost.gain)}>
                  {moneyShort(p.total.vsCost.gain)} ({pctShort(p.total.vsCost.pct)})
                </td>
                <td />
              </tr>
            </tbody>
          </table>
        </div>

        <section className="card">
          <h2>
            Por classe<small>sem contar aportes e vendas</small>
          </h2>
          <PeriodReturns table={p} session={d.sessionDate} />
          <p className="muted fine">
            Deslize a tabela para o lado para ver no ano e em 12 meses. Hoje, no mês, no ano e 12
            meses: sem contar aportes e vendas; ações, FIIs, ETFs e cripto pelo fechamento, somando
            os proventos com data-ex no período; renda fixa pelo valor da XP corrigido pelo CDI. Vs.
            preço médio: valor de hoje mais os proventos desde a compra (pagos ou a receber,
            brutos), contra o custo da posição; na renda fixa, contra o valor aplicado. O saldo em
            conta fica fora.
          </p>
        </section>

        <section className="card">
          <h2>Insights do dia</h2>
          {movers.up.length || movers.down.length ? (
            <div className="movers">
              {[movers.up, movers.down].map((list, i) =>
                list.length ? (
                  <div key={i}>
                    <p className="movers-title">{i === 0 ? "Maiores altas" : "Maiores quedas"}</p>
                    <ul>
                      {list.map((r) => (
                        <li key={`${r.account}-${r.ticker}`}>
                          <Link href={`/ativo/${r.ticker}`}>{r.ticker}</Link>
                          <span className={sign(r.dayChangePct)}>
                            {pctShort(r.dayChangePct)}
                            <small> {moneyShort(r.dayChangeValue ?? 0)}</small>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null,
              )}
            </div>
          ) : null}
          {d.insights.length ? (
            <ul className="insights">
              {d.insights.slice(0, 6).map((i) => (
                <li key={i.id}>
                  {i.severity === "attention" ? <span className="status warn">Atenção</span> : null}{" "}
                  {i.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">Nada fora do normal hoje.</p>
          )}
        </section>
      </div>

      <div className="grid kpis">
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
        </section>

        <section className="card">
          <h2>Alocação</h2>
          <Allocation parts={d.allocation} />
        </section>

        <section className="card">
          <h2>Por corretora</h2>
          <SortableTable
            columns={[
              { label: "Corretora" },
              { label: "Valor", numeric: true, desc: true },
              { label: "Aportado", numeric: true, desc: true },
              { label: "Resultado", numeric: true, desc: true },
              { label: "Peso", numeric: true, desc: true },
            ]}
            rows={d.byAccount.map((a) => ({
              key: a.account,
              sort: [a.account, a.value, a.contributed, a.gain, a.weight],
              cells: [
                <Fragment key="c0">
                  {a.account}
                  <div className="muted" style={{ fontSize: "0.75rem" }}>
                    {[
                      a.marketValue ? `renda variável ${formatBRL(a.marketValue)}` : null,
                      a.fixedIncome ? `renda fixa ${formatBRL(a.fixedIncome)}` : null,
                      a.cash ? `saldo ${formatBRL(a.cash)}` : null,
                      a.receivable ? `proventos a receber ${formatBRL(a.receivable)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </Fragment>,
                formatBRL(a.value),
                formatBRL(a.contributed),
                <span key="g" className={sign(a.gain)}>
                  {formatSignedBRL(a.gain)}
                  {a.contributed > 0 ? (
                    <div style={{ fontSize: "0.75rem" }}>
                      {formatSignedPct(a.gain / a.contributed)}
                    </div>
                  ) : null}
                </span>,
                formatPct(a.weight),
              ],
            }))}
          />
          <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.5rem 0 0" }}>
            Aportado = aportes menos retiradas de cada conta.
          </p>
        </section>

        <section className="card">
          <h2>Próximas data-com</h2>
          {d.upcoming.length ? (
            <SortableTable
              columns={[
                { label: "Ativo" },
                { label: "Data-ex" },
                { label: "Por cota", numeric: true, desc: true },
              ]}
              rows={d.upcoming.slice(0, 8).map((u) => ({
                key: `${u.ticker}-${u.exDate}-${u.amountPerUnit}`,
                sort: [u.ticker, u.exDate, u.amountPerUnit],
                cells: [
                  <Fragment key="c1">
                    {u.ticker} <span className="muted">{u.kind}</span>
                  </Fragment>,
                  formatDate(u.exDate),
                  formatBRL(u.amountPerUnit),
                ],
              }))}
            />
          ) : (
            <p className="muted">Nenhuma anunciada para os próximos 45 dias.</p>
          )}
        </section>

        <section className="card" style={{ gridColumn: "1 / -1" }}>
          <h2>
            Ações, FIIs, ETFs e cripto<small>fechamento de {formatDate(h.sessionDate)}</small>
          </h2>
          <HoldingsTable rows={h.rows} classes={h.byClass.map((c) => c.assetClass)} />
        </section>

        {d.fixedIncome.length || d.cash || d.receivables.length ? (
          <section className="card" style={{ gridColumn: "1 / -1" }}>
            <h2>
              Renda fixa, saldo e proventos a receber
              <small>{formatBRL(d.fixedIncomeTotal + d.cash + d.receivablesTotal)}</small>
            </h2>
            <SortableTable
              columns={[
                { label: "Título" },
                { label: "Taxa", numeric: true, desc: true },
                { label: "Aplicação" },
                { label: "Vencimento" },
                { label: "Aplicado", numeric: true, desc: true },
                { label: "Valor", numeric: true, desc: true },
                { label: "No dia", numeric: true, desc: true },
                { label: lastMonth, numeric: true, desc: true },
                { label: `${lastMonth} bruto`, numeric: true, desc: true },
                { label: `${lastMonth} líquido`, numeric: true, desc: true },
              ]}
              rows={d.fixedIncome.map((f) => {
                const gross =
                  f.lastMonthGain !== null && f.lastMonthBase
                    ? f.lastMonthGain / f.lastMonthBase
                    : null;
                const net = gross === null ? null : gross * (1 - f.irRate);
                return {
                  key: f.lot.id,
                  sort: [
                    f.label,
                    f.lot.pctOfCdi,
                    f.lot.applicationDate ?? null,
                    f.lot.maturity ?? null,
                    f.lot.principal ?? null,
                    f.value,
                    f.dayGain,
                    f.lastMonthGain,
                    gross,
                    net,
                  ],
                  cells: [
                    <Fragment key="c2">
                      {f.label}
                      {f.lot.taxExempt ? <span className="muted"> · isento</span> : null}
                    </Fragment>,
                    `${num.format(f.lot.pctOfCdi * 100)}% CDI`,
                    f.lot.applicationDate ? formatDate(f.lot.applicationDate) : "—",
                    f.lot.maturity ? formatDate(f.lot.maturity) : "—",
                    f.lot.principal ? formatBRL(f.lot.principal) : "—",
                    formatBRL(f.value),
                    f.dayGain ? formatSignedBRL(f.dayGain) : "—",
                    f.lastMonthGain !== null ? formatSignedBRL(f.lastMonthGain) : "—",
                    gross !== null ? formatPct2(gross) : "—",
                    <span
                      key="net"
                      title={
                        f.irRate ? `IR de ${formatPct(f.irRate)} no vencimento` : "Isento de IR"
                      }
                    >
                      {net !== null ? formatPct2(net) : "—"}
                      <div className="muted" style={{ fontSize: "0.75rem" }}>
                        {f.irRate ? `IR ${formatPct(f.irRate)}` : "isento"}
                      </div>
                    </span>,
                  ],
                };
              })}
              // Total first, as in the positions table; cash and proventos below.
              pinnedTop={
                d.fixedIncome.length
                  ? [
                      {
                        key: "total",
                        className: "sub total",
                        sort: [],
                        cells: [
                          "Total da renda fixa",
                          "",
                          "",
                          "",
                          "",
                          formatBRL(d.fixedIncomeTotal),
                          formatSignedBRL(d.fixedIncome.reduce((s, f) => s + f.dayGain, 0)),
                          formatSignedBRL(monthGain),
                          monthBase ? formatPct2(monthGain / monthBase) : "—",
                          monthBase ? formatPct2(monthNet / monthBase) : "—",
                        ],
                      },
                    ]
                  : []
              }
              pinnedBottom={[
                ...(d.cash > 0
                  ? [
                      {
                        key: "cash",
                        sort: [],
                        cells: [
                          "Saldo em conta",
                          "",
                          "",
                          "",
                          "",
                          formatBRL(d.cash),
                          "",
                          "",
                          "",
                          "",
                        ],
                      },
                    ]
                  : []),
                ...(d.receivables.length
                  ? [
                      {
                        key: "receivables",
                        sort: [],
                        cells: [
                          <Fragment key="c3">
                            Proventos a receber
                            <details className="table-view" style={{ marginTop: "0.25rem" }}>
                              <summary>{d.receivables.length} lançamentos</summary>
                              <ul className="plain">
                                {d.receivables.map((r) => (
                                  <li
                                    key={`${r.ticker}-${r.dataCom}-${r.paymentDate}-${r.cashKind}-${r.gross}`}
                                  >
                                    {r.ticker} · {r.cashKind}
                                    {r.paymentDate
                                      ? ` · paga ${formatDate(r.paymentDate)}`
                                      : ""} · {formatBRL(r.gross)}
                                    {r.cashKind === "jcp" ? ` (líquido ≈ ${formatBRL(r.net)})` : ""}
                                    {r.source === "manual"
                                      ? " · ação já vendida (informado pela XP)"
                                      : ""}
                                  </li>
                                ))}
                              </ul>
                            </details>
                          </Fragment>,
                          "",
                          "",
                          "",
                          "",
                          formatBRL(d.receivablesTotal),
                          "",
                          "",
                          "",
                          "",
                        ],
                      },
                    ]
                  : []),
              ]}
            />
            <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.5rem 0 0" }}>
              Ganhos em reais brutos. A variação líquida desconta dos CDBs o IR da faixa do
              vencimento (22,5% até 180 dias, 20% até 360, 17,5% até 720, 15% acima); LCA e LCI são
              isentas. Proventos a receber: data-com passada e pagamento depois do saldo informado
              pela XP, em valor bruto, como a XP soma no patrimônio (o JCP tem 15% a 17,5% de IR na
              fonte). &quot;No dia&quot; usa o CDI do último dia publicado pelo Banco Central; o mês
              fechado vai do último dia do mês anterior ao último dia do mês. Valores pelo último
              valor mostrado pela XP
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

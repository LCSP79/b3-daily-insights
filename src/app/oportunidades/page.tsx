import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import { formatDate } from "@/core/format";
import { DISCLAIMER } from "@/core/digest";
import { DIP_RULES, PENDING_RULES } from "@/core/dip";
import { latestQuoteDate } from "@/server/store";
import { loadAnalysis } from "@/server/opportunity-rows";
import { buildDashboard, holdingViews } from "@/server/portfolio";
import type { OpportunityRow } from "./columns";
import { Nav } from "@/components/Nav";
import { OpportunitiesTable } from "./OpportunitiesTable";
import { fiiHidden, QUALITY_RULES } from "./columns";
import { WhyNot } from "./WhyNot";

export const maxDuration = 60;

export default function OportunidadesPage() {
  return (
    <main className="dash">
      <Nav current="/oportunidades" />
      <Suspense fallback={<p className="muted">Procurando oportunidades…</p>}>
        <Oportunidades />
      </Suspense>
    </main>
  );
}

async function Oportunidades() {
  const session = await getSession();
  if (!session?.user) redirect("/entrar");
  const db = await getDb();
  const last = await latestQuoteDate(db);
  if (!last) return <p className="muted">Ainda não há cotações.</p>;

  const [analysis, dashboard] = await Promise.all([
    loadAnalysis(db, last),
    // The owner's positions, as on the Painel, for the columns at the end.
    buildDashboard(db, last).catch(() => null),
  ]);
  const { screen: s } = analysis;
  const views = dashboard
    ? new Map([...holdingViews(dashboard, ["stock", "unit"]), ...holdingViews(dashboard, ["fii"])])
    : new Map();
  const withHolding = (rows: OpportunityRow[]) =>
    rows.map((r) => {
      const v = views.get(r.ticker);
      return v ? { ...r, holding: v.view } : r;
    });
  const stocks = {
    ...analysis.stocks,
    hits: withHolding(analysis.stocks.hits),
    held: withHolding(analysis.stocks.held),
  };
  const fiis = {
    ...analysis.fiis,
    hits: withHolding(analysis.fiis.hits),
    held: withHolding(analysis.fiis.held),
  };
  const others = withHolding(analysis.others);
  const stockRules = DIP_RULES.filter((r) => r.kinds.includes("stock"));
  const fiiRules = DIP_RULES.filter((r) => r.kinds.includes("fii"));

  return (
    <>
      <section className="card">
        <h2>
          Por que não está na lista?<small>qualquer ação ou FII analisado hoje</small>
        </h2>
        <WhyNot
          rows={[...stocks.hits, ...stocks.held, ...fiis.hits, ...fiis.held, ...others]}
          dyYears={s.dyYears}
          benchmarks={s.benchmarks}
        />
      </section>

      <section className="card">
        <h2>
          Oportunidades — ações<small>todas as ações analisadas, com filtros</small>
        </h2>
        <p className="muted">
          Fechamento de {formatDate(last)}. {stocks.hits.length} ações e units passam nas regras de
          &quot;Comprar na queda&quot; (o padrão), de {stocks.examined} com liquidez suficiente.
          Troque as regras no Filtro de oportunidades (há atalhos para &quot;Qualidade na
          queda&quot; e &quot;Sem regras&quot;, que mostra todas) e filtre por Na carteira ou Fora
          da carteira. Clique no título de uma coluna para ordenar. DY por ano: proventos com
          data-com no ano ÷ fechamento do fim do ano, pelo histórico da B3 (carregue em
          Administração → Histórico de proventos).
        </p>
        <OpportunitiesTable
          hits={stocks.hits}
          held={stocks.held}
          others={others.filter((r) => r.kind !== "fii")}
          rules={[
            ...QUALITY_RULES,
            ...stockRules
              .filter((r) => !QUALITY_RULES.some((q) => q.id === r.id))
              .map((r) => ({ id: r.id, label: r.label })),
          ]}
          dyYears={s.dyYears}
          benchmarks={s.benchmarks}
          storageKey="oportunidades:acoes:colunas-ocultas"
          withPositions
        />
      </section>

      <section className="card">
        <h2>
          Oportunidades — FIIs<small>todos os FIIs analisados, com filtros</small>
        </h2>
        <p className="muted">
          {fiis.hits.length} FIIs passaram em todas as regras, de {fiis.examined} com liquidez
          suficiente. O DY dos anos anteriores ainda não está disponível para FIIs (a B3 só informa
          os últimos 12 meses).
        </p>
        <OpportunitiesTable
          hits={fiis.hits}
          held={fiis.held}
          others={others.filter((r) => r.kind === "fii")}
          rules={fiiRules.map((r) => ({ id: r.id, label: r.label }))}
          dyYears={s.dyYears}
          storageKey="oportunidades:fiis:colunas-ocultas"
          withPositions
          defaultHidden={fiiHidden(s.dyYears)}
        />
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Regras — ações e units</h2>
          <ul className="plain">
            {stockRules.map((r) => (
              <li key={r.id}>{r.label}</li>
            ))}
          </ul>
          <h2 style={{ marginTop: "1rem" }}>Regras — FIIs</h2>
          <ul className="plain">
            {fiiRules.map((r) => (
              <li key={r.id}>{r.label.replace(/^FIIs: /, "")}</li>
            ))}
          </ul>
          <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.75rem 0 0" }}>
            Ordem — ações: margem até o preço teto de Bazin + queda da máxima; FIIs: queda + DY 12m.
            Exemplo: queda de 30% e preço 20% abaixo do teto = nota 0,50. &quot;vs BOVA11&quot;
            marca quando a queda foi bem pior que a do mercado — não exclui, mas pede mais cuidado.
          </p>
        </section>
        <section className="card" style={{ gridColumn: "1 / -1" }}>
          <h2>Por que ficaram de fora</h2>
          <div className="grid two">
            {s.funnel.map((f) => (
              <div key={f.kind}>
                <p style={{ fontWeight: 600, margin: "0 0 0.25rem" }}>
                  {f.kind === "fii" ? "FIIs" : "Ações e units"}: {f.examined} com liquidez
                  examinados,{" "}
                  {s.hits.filter((h) => (f.kind === "fii") === (h.metrics.kind === "fii")).length}{" "}
                  passaram
                </p>
                <ul className="plain">
                  {f.byRule.map((r) => (
                    <li key={r.id}>
                      {DIP_RULES.find((x) => x.id === r.id)?.label.replace(/^FIIs: /, "") ?? r.id}:{" "}
                      {r.failed} não passaram
                      {r.missing ? `, ${r.missing} sem dados` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.75rem 0 0" }}>
            Um ativo pode falhar em mais de uma regra, então as contagens se sobrepõem.
          </p>
        </section>

        <section className="card">
          <h2>Ainda não aplicada</h2>
          <ul className="plain">
            {PENDING_RULES.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.75rem 0 0" }}>
            Os números de saúde, P/L, P/VP e EV/EBITDA vêm dos balanços entregues à CVM (DFP anual e
            ITR trimestral), com o preço da ação aplicado a todas as ações da empresa, como fazem
            Status Invest e Investidor10. Ações sem balanço carregado ficam de fora com &quot;sem
            dados&quot; (Administração → Balanços da CVM).
          </p>
        </section>
      </div>

      <div className="notes">
        <p>{DISCLAIMER}</p>
      </div>
    </>
  );
}

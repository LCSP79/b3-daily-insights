import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import { formatDate } from "@/core/format";
import { DISCLAIMER } from "@/core/digest";
import { PROVISIONAL_RULES, runScreen } from "@/core/screen";
import { performanceFor, screenCandidates } from "@/server/jobs";
import { getAssetNames, latestQuoteDate, loadTransactions } from "@/server/store";
import { computePositions, openPositions } from "@/core/positions";
import { OpportunitiesTable, type OpportunityRow } from "./OpportunitiesTable";
import { Nav } from "@/components/Nav";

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

  // Holdings are kept in the list here (marked), unlike the email.
  const rules = { ...PROVISIONAL_RULES, maxResults: 20 };
  const candidates = await screenCandidates(db, last);
  const result = runScreen(candidates, rules);
  const byTicker = new Map(candidates.map((c) => [c.ticker, c]));
  const held = new Set(
    openPositions(computePositions(await loadTransactions(db), { asOf: last })).map(
      (p) => p.ticker,
    ),
  );
  const perf = await performanceFor(
    db,
    result.hits.map((h) => h.ticker),
    last,
  );
  const names = await getAssetNames(
    db,
    result.hits.map((h) => h.ticker),
  );
  const rows: OpportunityRow[] = result.hits.map((h, i) => {
    const c = byTicker.get(h.ticker);
    const p = perf.get(h.ticker);
    return {
      ticker: h.ticker,
      name: names.get(h.ticker) ?? "",
      kind: h.kind,
      close: h.close,
      rank: i + 1,
      held: held.has(h.ticker),
      return3m: p?.return3m ?? null,
      return6m: p?.return6m ?? null,
      returnYtd: p?.returnYtd ?? null,
      return12m: p?.return12m ?? null,
      dividendYield12m: c?.dividendYield12m ?? null,
      avgVolume20d: c?.avgVolume20d ?? null,
    };
  });

  return (
    <>
      <section className="card">
        <h2>
          Boas oportunidades de compra<small>{rules.name}</small>
        </h2>
        <p className="muted">
          Fechamento de {formatDate(last)}. Estas ainda são <strong>regras provisórias</strong>; as
          regras de &quot;comprar na queda empresas saudáveis&quot; entram depois da sua aprovação.
        </p>
        <ul className="plain" style={{ marginBottom: "1rem" }}>
          {result.ruleLabels.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        {rows.length ? (
          <OpportunitiesTable rows={rows} />
        ) : (
          <p className="muted">Nenhum ativo passou em todas as regras hoje.</p>
        )}
        <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.75rem 0 0" }}>
          Variações com proventos reinvestidos e ajustadas por desdobramentos. &quot;No ano&quot;
          conta desde o último pregão de {Number(last.slice(0, 4)) - 1}. Clique no título de uma
          coluna para ordenar.
        </p>
        <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.25rem 0 0" }}>
          {result.skipped} ativos ficaram de fora por falta de dados (proventos ainda não carregados
          ou pouco histórico).
        </p>
      </section>
      <div className="notes">
        <p>{DISCLAIMER}</p>
      </div>
    </>
  );
}

import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import { formatDate } from "@/core/format";
import { DISCLAIMER } from "@/core/digest";
import { DIP_RULES, HEALTH_RULES, PENDING_RULES } from "@/core/dip";
import { latestQuoteDate } from "@/server/store";
import { runDipScreen, type DipRow } from "@/server/opportunities";
import { targetsFor } from "@/server/targets";
import type { TargetSummary } from "@/core/targets";
import { Nav } from "@/components/Nav";
import { OpportunitiesTable, type OpportunityRow } from "./OpportunitiesTable";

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

function toRow(
  x: DipRow,
  rank: number | null,
  targets?: Map<string, TargetSummary>,
): OpportunityRow {
  const m = x.metrics;
  return {
    ticker: m.ticker,
    name: x.name,
    kind: m.kind,
    close: m.close,
    rank,
    held: x.held,
    drawdown52w: m.drawdown52w,
    vsBenchmark:
      m.drawdown52w !== null && m.benchmarkSinceHigh !== null
        ? m.drawdown52w - m.benchmarkSinceHigh
        : null,
    specificFall: x.specificFall,
    newLowLast5: m.newLowLast5,
    dividendYield12m: m.dividendYield12m,
    regularity:
      m.kind === "fii"
        ? m.monthsPaid12 === null
          ? null
          : { count: m.monthsPaid12, of: 12 }
        : m.yearsWithProventos === null
          ? null
          : { count: m.yearsWithProventos, of: 5 },
    avgVolume20d: m.avgVolume20d,
    return1d: m.return1d ?? null,
    return1w: m.return1w ?? null,
    return1m: m.return1m ?? null,
    return3m: m.return3m,
    return6m: m.return6m,
    returnYtd: m.returnYtd,
    return12m: m.return12m,
    return24m: m.return24m ?? null,
    dyByYear: x.dyByYear,
    avgCash5: x.avgCash5,
    bazinCeiling: x.bazinCeiling,
    pl: m.fund?.pl ?? null,
    pvp: m.fund?.pvp ?? null,
    evEbitda: m.fund?.evEbitda ?? null,
    roe: m.fund?.roe ?? null,
    netDebtEbitda: m.fund?.netDebtEbitda ?? null,
    netMargin: m.fund?.netMargin ?? null,
    plAvg5: m.fund?.plAvg5 ?? null,
    graham: m.fund?.graham ?? null,
    evEbit: m.fund?.evEbit ?? null,
    magic: x.magicRank ? { rank: x.magicRank, of: x.magicOf ?? 0 } : null,
    health: m.fund
      ? {
          passed: HEALTH_RULES.filter(
            (id) => !x.failedIds.includes(id) && !x.missingIds.includes(id),
          ).length,
          total: HEALTH_RULES.filter((id) => !x.missingIds.includes(id)).length,
          dtRefer: m.fund.dtRefer,
        }
      : null,
    why: [...x.failed, ...(x.missing.length ? ["sem dados para: " + x.missing.join("; ")] : [])],
    sector: x.sector ?? null,
    targets: targets?.get(x.metrics.ticker) ?? null,
    healthRules: m.fund
      ? DIP_RULES.filter((r) => HEALTH_RULES.includes(r.id)).map((r) => ({
          label: r.label,
          ok: x.missingIds.includes(r.id) ? null : !x.failedIds.includes(r.id),
        }))
      : [],
  };
}

async function Oportunidades() {
  const session = await getSession();
  if (!session?.user) redirect("/entrar");
  const db = await getDb();
  const last = await latestQuoteDate(db);
  if (!last) return <p className="muted">Ainda não há cotações.</p>;

  const s = await runDipScreen(db, last);
  const targets = await targetsFor(
    db,
    last,
    [...s.hits, ...s.heldOthers]
      .filter((x) => x.metrics.kind !== "fii")
      .map((x) => x.metrics.ticker),
  );
  const isFii = (x: DipRow) => x.metrics.kind === "fii";
  const group = (fii: boolean) => ({
    hits: s.hits.filter((x) => isFii(x) === fii),
    held: s.heldOthers.filter((x) => isFii(x) === fii),
    examined: s.funnel.find((f) => f.kind === (fii ? "fii" : "stock"))?.examined ?? 0,
  });
  const stocks = group(false);
  const fiis = group(true);
  const stockRules = DIP_RULES.filter((r) => r.kinds.includes("stock"));
  const fiiRules = DIP_RULES.filter((r) => r.kinds.includes("fii"));

  return (
    <>
      <section className="card">
        <h2>
          Boas oportunidades de compra — ações<small>comprar na queda, empresas saudáveis</small>
        </h2>
        <p className="muted">
          Fechamento de {formatDate(last)}. {stocks.hits.length} ações e units passaram em todas as
          regras, de {stocks.examined} com liquidez suficiente. Clique no título de uma coluna para
          ordenar. DY por ano: proventos com data-com no ano ÷ fechamento do fim do ano, pelo
          histórico da B3 (carregue em Administração → Histórico de proventos).
        </p>
        <OpportunitiesTable
          hits={stocks.hits.map((x, i) => toRow(x, i + 1, targets))}
          held={stocks.held.map((x) => toRow(x, null, targets))}
          dyYears={s.dyYears}
          benchmarks={s.benchmarks}
          storageKey="oportunidades:acoes:colunas-ocultas"
        />
      </section>

      <section className="card">
        <h2>
          Boas oportunidades de compra — FIIs<small>comprar na queda, rendimento regular</small>
        </h2>
        <p className="muted">
          {fiis.hits.length} FIIs passaram em todas as regras, de {fiis.examined} com liquidez
          suficiente. O DY dos anos anteriores ainda não está disponível para FIIs (a B3 só informa
          os últimos 12 meses).
        </p>
        <OpportunitiesTable
          hits={fiis.hits.map((x, i) => toRow(x, i + 1))}
          held={fiis.held.map((x) => toRow(x, null))}
          dyYears={s.dyYears}
          storageKey="oportunidades:fiis:colunas-ocultas"
          defaultHidden={[
            "newLowLast5",
            "dyAvg5",
            "bazin",
            "bazinMargin",
            "graham",
            "grahamUpside",
            "targetMedian",
            "evEbit",
            "magic",
            "pl",
            "plAvg5",
            "evEbitda",
            "roe",
            "netDebtEbitda",
            "netMargin",
            "pvp",
            "health",
            ...s.dyYears.slice(0, -1).map((y) => `dy-${y}`),
            "health",
          ]}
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

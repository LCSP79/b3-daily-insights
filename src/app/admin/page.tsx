import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import { sessionToReport } from "@/core/calendar";
import { formatDate } from "@/core/format";
import {
  displayStatus,
  issuerCoverage,
  recentRuns,
  storageStats,
  type RunStatus,
} from "@/server/store";
import { addDays } from "@/core/calendar";
import {
  DigestForms,
  ImportSeedForm,
  RefreshBcbForm,
  RefreshCashHistoryForm,
  RefreshCvmForm,
  RefreshTargetsForm,
  IngestDayForm,
  IngestYearForm,
  RefreshEventsForm,
} from "./forms";

/** Server actions on this page download B3 files and can take a while. */
export const maxDuration = 300;

const FREE_TIER_MB = 512;

const STATUS_LABELS: Record<RunStatus | "interrupted", string> = {
  ok: "concluído",
  running: "em andamento",
  interrupted: "interrompido",
  not_published: "aguardando a B3",
  not_trading_day: "sem pregão",
  error: "erro",
};

export default function AdminPage() {
  return (
    <main className="wide">
      <p>
        <Link href="/">← Início</Link>
      </p>
      <h1>Administração</h1>
      <p className="muted">Rodar as etapas manualmente e acompanhar o banco de dados.</p>
      <Suspense fallback={<p className="muted">Carregando…</p>}>
        <AdminContent />
      </Suspense>
    </main>
  );
}

async function AdminContent() {
  const session = await getSession();
  if (!session?.user) redirect("/entrar");

  const db = await getDb();
  const session0 = sessionToReport(new Date());
  const [stats, runs, coverage] = await Promise.all([
    storageStats(db),
    recentRuns(db, 8),
    issuerCoverage(db, addDays(session0, -30)),
  ]);
  const usedPct = Math.round((stats.totalMB / FREE_TIER_MB) * 100);

  return (
    <>
      <section className="card">
        <h2>Banco de dados</h2>
        <ul className="plain">
          <li>
            Espaço usado: <strong>{stats.totalMB} MB</strong> de {FREE_TIER_MB} MB ({usedPct}%) —
            dados {stats.storageSizeMB} MB, índices {stats.indexSizeMB} MB
          </li>
          <li>
            Cotações:{" "}
            {stats.firstQuoteDate
              ? `de ${formatDate(stats.firstQuoteDate)} a ${formatDate(stats.lastQuoteDate!)}, ${stats.quoteDays} pregões`
              : "nenhuma ainda"}
          </li>
          <li>Ativos conhecidos: {stats.assets}</li>
          <li>Operações da carteira: {stats.transactions}</li>
        </ul>
      </section>

      <section className="card">
        <h2>1. Carteira</h2>
        <p className="muted">
          Importa as operações da XP e da Binance, os aportes e retiradas, a renda fixa e as
          posições anotadas na planilha. Pode repetir: nada é duplicado.
        </p>
        <ImportSeedForm />
      </section>

      <section className="card">
        <h2>Banco Central</h2>
        <p className="muted">
          CDI diário, dólar australiano (PTAX) e a expectativa da Selic no Focus. O job diário já
          atualiza sozinho; use o botão para carregar a primeira vez.
        </p>
        <RefreshBcbForm />
      </section>

      <section className="card">
        <h2>Histórico de proventos</h2>
        <p className="muted">
          Para a regra &quot;pagou proventos em 4 dos últimos 5 anos&quot;. Carrega as empresas com
          liquidez e as da carteira; cada clique processa por até 4 minutos. O job diário completa o
          resto sozinho.
        </p>
        <RefreshCashHistoryForm />
      </section>

      <section className="card">
        <h2>Balanços da CVM</h2>
        <p className="muted">
          Para P/L, P/VP, EV/EBITDA e as regras de saúde: os balanços anuais (DFP) dos últimos 5
          anos e os trimestrais (ITR) deste ano. Cada clique processa até uns 3 minutos; clique de
          novo se faltar algum arquivo. O job diário atualiza os trimestrais toda semana.
        </p>
        <RefreshCvmForm />
      </section>

      <section className="card">
        <h2>Preços-alvo das casas</h2>
        <p className="muted">
          Busca notícias (Tavily) com o preço-alvo das suas ações a cada 3 dias e das ações de
          Oportunidades uma vez por semana, até 15 buscas por clique (o plano grátis tem 1.000 por
          mês). Guarda só a casa, o preço-alvo, a recomendação, a data e o link. O job diário faz o
          mesmo sozinho.
        </p>
        <RefreshTargetsForm />
      </section>

      <section className="card">
        <h2>2. Cotações da B3</h2>
        <IngestDayForm defaultDate={session0} />
        <hr />
        <p className="muted">
          Carga histórica: um ano por vez. Comece por um ano para medir o espaço usado antes de
          carregar os outros.
        </p>
        <IngestYearForm defaultYear={new Date().getUTCFullYear() - 1} />
      </section>

      <section className="card">
        <h2>3. Proventos e desdobramentos</h2>
        <p className="muted">
          Dados da própria B3 (dividendos, JCP, rendimentos de FIIs, desdobramentos, grupamentos e
          bonificações). Carregados: <strong>{coverage.fetched}</strong> de {coverage.total}{" "}
          emissores ativos. Cada clique atualiza a sua carteira e mais um lote de até 150 emissores
          (cerca de 1 a 2 minutos). O envio diário também carrega um lote.
        </p>
        <RefreshEventsForm />
      </section>

      <section className="card">
        <h2>4. E-mail diário</h2>
        <DigestForms defaultDate={session0} />
      </section>

      <section className="card">
        <h2>Últimas execuções</h2>
        {runs.length === 0 ? (
          <p className="muted">Nenhuma ainda.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Etapa</th>
                <th>Situação</th>
                <th>Linhas</th>
                <th>Quando (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r._id}>
                  <td>{r.scope === "day" ? `Pregão ${formatDate(r.key)}` : `Ano ${r.key}`}</td>
                  <td>
                    {STATUS_LABELS[displayStatus(r)]}
                    {r.message ? ` — ${r.message}` : ""}
                  </td>
                  <td>{r.rows ?? "—"}</td>
                  <td>{r.startedAt.toISOString().slice(0, 16).replace("T", " ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

import { Fragment, Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { getDb } from "@/lib/db";
import { addDays } from "@/core/calendar";
import type { CorporateEvent } from "@/core/corporate-events";
import { computePositions } from "@/core/positions";
import {
  classLabel,
  formatBRL,
  formatDate,
  formatQty,
  formatSignedBRL,
  formatSignedPct,
} from "@/core/format";
import { DISCLAIMER } from "@/core/digest";
import { getBars, latestQuoteDate, loadTransactions } from "@/server/store";
import { eventsForTickers } from "@/server/jobs";
import { Nav } from "@/components/Nav";
import { SortableTable } from "@/components/SortableTable";
import { LineChart, type Marker } from "@/components/LineChart";

const RANGES = [
  { id: "6m", label: "6 meses", days: 183 },
  { id: "1a", label: "1 ano", days: 365 },
  { id: "3a", label: "3 anos", days: 3 * 365 },
  { id: "5a", label: "5 anos", days: 5 * 365 },
  { id: "10a", label: "10 anos", days: 3653 },
] as const;

const KIND_LABEL: Record<string, string> = {
  dividendo: "Dividendo",
  jcp: "JCP",
  rendimento: "Rendimento",
};

export default function AtivoPage(props: PageProps<"/ativo/[ticker]">) {
  return (
    <main className="dash">
      <Nav current="" />
      <Suspense fallback={<p className="muted">Carregando…</p>}>
        <Ativo {...props} />
      </Suspense>
    </main>
  );
}

async function Ativo({ params, searchParams }: PageProps<"/ativo/[ticker]">) {
  const session = await getSession();
  if (!session?.user) redirect("/entrar");
  const ticker = decodeURIComponent((await params).ticker).toUpperCase();
  const sp = await searchParams;
  const range = RANGES.find((r) => r.id === sp.periodo) ?? RANGES[1];

  const db = await getDb();
  const last = await latestQuoteDate(db);
  if (!last) return <p className="muted">Ainda não há cotações.</p>;

  const [bars, txs, events] = await Promise.all([
    getBars(db, addDays(last, -range.days), last, [ticker]),
    loadTransactions(db),
    eventsForTickers(db, [ticker]),
  ]);
  const mine = txs.filter((t) => t.ticker === ticker);
  const pos = mine.length
    ? computePositions(mine, { asOf: last }).find((p) => p.ticker === ticker)
    : undefined;
  const cash = ((events.get(ticker) ?? []) as CorporateEvent[])
    .filter((e): e is Extract<CorporateEvent, { kind: "cash" }> => e.kind === "cash")
    .sort((a, b) => b.exDate.localeCompare(a.exDate));

  if (bars.length === 0) {
    return (
      <div className="card">
        <h2>{ticker}</h2>
        <p className="muted">Sem cotações para este código no período.</p>
        <Link href="/">← Painel</Link>
      </div>
    );
  }

  const x = bars.map((b) => b.date);
  const idx = new Map(x.map((d, i) => [d, i]));
  const markers: Marker[] = mine
    .filter((t) => t.type === "buy" && idx.has(t.tradeDate))
    .map((t) => ({
      index: idx.get(t.tradeDate)!,
      seriesId: "close",
      label: `Compra: ${formatQty(t.quantity)} a ${formatBRL(t.unitPrice)}`,
    }));
  const close = bars.at(-1)!.close;
  const first = bars[0]!.close;
  const held = pos && pos.quantity > 0;
  const pnl = held ? (close - pos.avgCost) * pos.quantity : null;

  // Income per unit over the last 12 months, and what this holding received.
  const yearAgo = addDays(last, -365);
  const last12 = cash.filter((e) => e.exDate > yearAgo && e.exDate <= last);
  const perUnit12m = last12.reduce((s, e) => s + e.amount, 0);

  return (
    <>
      <p style={{ margin: "0 0 0.5rem" }}>
        <Link href="/">← Painel</Link>
      </p>
      <div className="grid kpis">
        <div className="tile">
          <p className="label">
            {ticker} · {held ? classLabel(mine[0]!.assetClass) : "fechamento"}
          </p>
          <p className="value">{formatBRL(close)}</p>
          <p className="sub">
            em {formatDate(bars.at(-1)!.date)} ·{" "}
            <span className={close >= first ? "up" : "down"}>
              {formatSignedPct(close / first - 1)}
            </span>{" "}
            em {range.label}
          </p>
        </div>
        {held ? (
          <>
            <div className="tile">
              <p className="label">Sua posição</p>
              <p className="value">{formatBRL(close * pos.quantity)}</p>
              <p className="sub">
                {formatQty(pos.quantity)} a preço médio {formatBRL(pos.avgCost)}
              </p>
            </div>
            <div className="tile">
              <p className="label">Resultado</p>
              <p className={`value ${pnl! >= 0 ? "up" : "down"}`}>{formatSignedBRL(pnl!)}</p>
              <p className="sub">{formatSignedPct(close / pos.avgCost - 1)} sobre o preço médio</p>
            </div>
          </>
        ) : null}
        <div className="tile">
          <p className="label">Proventos em 12 meses (por cota)</p>
          <p className="value">{perUnit12m > 0 ? formatBRL(perUnit12m) : "—"}</p>
          <p className="sub">
            {perUnit12m > 0
              ? `${formatSignedPct(perUnit12m / close).replace("+", "")} do preço atual`
              : "Nenhum no período"}
          </p>
        </div>
      </div>

      <section className="card" style={{ marginTop: "1rem" }}>
        <h2>
          Preço de fechamento<small>sem ajuste por proventos</small>
        </h2>
        <div className="toggle" role="group" aria-label="Período">
          {RANGES.map((r) => (
            <Link
              key={r.id}
              href={`/ativo/${ticker}?periodo=${r.id}`}
              aria-current={r.id === range.id ? "true" : undefined}
              className="toggle-link"
            >
              {r.label}
            </Link>
          ))}
        </div>
        <LineChart
          title={`Preço de fechamento de ${ticker}, ${range.label}`}
          legend={markers.length > 0 || Boolean(held)}
          x={x}
          series={[
            {
              id: "close",
              label: "Fechamento",
              color: "var(--s1)",
              values: bars.map((b) => b.close),
              area: true,
            },
          ]}
          markers={markers}
          refLines={
            held ? [{ value: pos.avgCost, label: `Seu preço médio ${formatBRL(pos.avgCost)}` }] : []
          }
        />
      </section>

      {cash.length ? (
        <section className="card">
          <h2>Proventos</h2>
          <SortableTable
            columns={[
              { label: "Tipo" },
              { label: "Data-com" },
              { label: "Pagamento" },
              { label: "Por cota", numeric: true, desc: true },
              ...(held ? [{ label: "Você recebe", numeric: true, desc: true }] : []),
            ]}
            rows={cash.slice(0, 24).map((e) => {
              const atCom = mine.length
                ? computePositions(mine, { asOf: e.dataCom }).find((p) => p.ticker === ticker)
                : undefined;
              const units = atCom?.quantity ?? 0;
              const receive = units > 0 ? units * e.amount : null;
              return {
                key: `${e.exDate}-${e.amount}-${e.cashKind}`,
                sort: [
                  KIND_LABEL[e.cashKind] ?? e.cashKind,
                  e.dataCom,
                  e.paymentDate ?? null,
                  e.amount,
                  ...(held ? [receive] : []),
                ],
                cells: [
                  <Fragment key="c0">
                    {KIND_LABEL[e.cashKind] ?? e.cashKind}
                    {e.exDate > last ? <span className="muted"> · futuro</span> : null}
                  </Fragment>,
                  formatDate(e.dataCom),
                  e.paymentDate ? formatDate(e.paymentDate) : "—",
                  formatBRL(e.amount),
                  ...(held ? [receive !== null ? formatBRL(receive) : "—"] : []),
                ],
              };
            })}
          />
          <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.5rem 0 0" }}>
            Valores brutos por cota, informados pela B3. JCP tem 15% a 17,5% de IR retido na fonte.
          </p>
        </section>
      ) : null}

      <div className="notes">
        <p>{DISCLAIMER}</p>
      </div>
    </>
  );
}

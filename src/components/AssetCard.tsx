"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { BENCH_METRICS } from "@/core/dip";
import { classLabel, formatBRL, formatPct, formatSignedPct } from "@/core/format";
import type { TargetSummary } from "@/core/targets";
import {
  mi,
  qualityDip,
  signed,
  type Column,
  type OpportunityRow,
} from "@/app/oportunidades/columns";
import { moneyShort } from "./PeriodReturns";
import { ResearchLinks, TargetsBlock } from "./Targets";

/** The owner's position, for the Painel's cards. */
export interface PositionView {
  quantity: number;
  avgCost: number;
  close: number | null;
  marketValue: number;
  costBasis: number;
  weight: number;
  pnl: number | null;
  pnlPct: number | null;
  income: number;
  /** Proventos of the last 12 months ÷ cost. */
  yieldOnCost: number | null;
  dayChangeValue: number | null;
  dayChangePct: number | null;
}

/** Returns shown as boxes, the same six on both pages. */
export interface ReturnsView {
  d1: number | null;
  w1: number | null;
  m1: number | null;
  m3: number | null;
  ytd: number | null;
  m12: number | null;
}

const STRIP: [keyof ReturnsView, string][] = [
  ["d1", "1 dia"],
  ["w1", "1 semana"],
  ["m1", "1 mês"],
  ["m3", "3 meses"],
  ["ytd", "No ano"],
  ["m12", "12 meses"],
];

/** Shown in the card itself, so "Ver análise completa" skips them. */
const IN_CARD = new Set([
  "ticker",
  "rank",
  "name",
  "kind",
  "close",
  "why",
  "health",
  "targetMedian",
  "bazin",
  "bazinMargin",
  "graham",
  "grahamUpside",
  "return1d",
  "return1w",
  "return1m",
  "return3m",
  "returnYtd",
  "return12m",
]);

const tone = (v: number | null) => (v === null || Math.abs(v) < 1e-9 ? "" : v > 0 ? "up" : "down");
const pct = (v: number | null) => (v === null ? "—" : formatSignedPct(v));

export function returnsOf(r: OpportunityRow): ReturnsView {
  return {
    d1: r.return1d,
    w1: r.return1w,
    m1: r.return1m,
    m3: r.return3m,
    ytd: r.returnYtd,
    m12: r.return12m,
  };
}

/**
 * One card for a stock or FII, the same on the Painel and on Oportunidades:
 * who it is; on the Painel, the owner's position; the three numbers the buy
 * rules turn on; price against Bazin, Graham and the houses' targets; flags
 * (including whether it is on the buy list, and why not); six returns; the
 * houses' targets one by one; and the full analysis behind one tap. On the
 * Painel the analysis may be missing (ETFs, crypto): the card then shows
 * what it has.
 */
export function AssetCard(props: {
  r: OpportunityRow | null;
  columns: Column[];
  /** Painel: the position. */
  position?: PositionView;
  /** Painel, when the analysis is missing or as a fallback. */
  ticker?: string;
  kind?: string;
  returns?: ReturnsView | null;
  fallback?: { bazin: number | null; graham: number | null; targets: TargetSummary | null };
  /** What the position's weight is a share of (e.g. "das ações"). */
  weightLabel?: string;
}) {
  const { r, position: p } = props;
  const ticker = r?.ticker ?? props.ticker!;
  const kind = r?.kind ?? props.kind ?? "stock";
  const stock = kind === "stock" || kind === "unit";
  const fii = kind === "fii";
  const close = r?.close ?? p?.close ?? null;
  const bazin = r?.bazinCeiling ?? props.fallback?.bazin ?? null;
  const graham = r?.graham ?? props.fallback?.graham ?? null;
  const targets = r?.targets ?? props.fallback?.targets ?? null;
  const returns = r ? returnsOf(r) : (props.returns ?? null);
  const gap = (v: number | null) => (v !== null && close && close > 0 ? v / close - 1 : null);

  // The three numbers the buy rules turn on.
  const avgYield = r && r.avgCash5 !== null && r.close > 0 ? r.avgCash5 / r.close : null;
  const signal: { label: string; value: ReactNode; hint: ReactNode }[] = r
    ? [
        {
          label: "Caiu",
          value: r.drawdown52w === null ? "—" : signed(r.drawdown52w),
          hint: "da máxima de 52 semanas",
        },
        stock
          ? {
              label: "Até o teto",
              value: signed(gap(bazin)),
              hint: bazin !== null ? `teto Bazin ${formatBRL(bazin)}` : "sem teto Bazin",
            }
          : {
              label: "Pagou em",
              value: r.regularity ? `${r.regularity.count}/${r.regularity.of}` : "—",
              hint: "meses dos últimos 12",
            },
        {
          label: "DY 12m",
          value: r.dividendYield12m === null ? "—" : formatPct(r.dividendYield12m),
          hint:
            stock && avgYield !== null
              ? `média 60 meses ${formatPct(avgYield)}`
              : "do preço de hoje",
        },
      ]
    : [];

  const flags: { text: string; tone: "ok" | "warn" | "" }[] = [];
  if (r && p && r.rank !== null)
    flags.push({ text: `Na lista de compra (${r.rank}º)`, tone: "ok" });
  if (r?.health)
    flags.push({
      text: `Saúde ${r.health.passed}/${r.health.total}`,
      tone: r.health.passed === r.health.total ? "ok" : "warn",
    });
  else if (r && stock) flags.push({ text: "Sem balanço", tone: "warn" });
  if (r?.specificFall)
    flags.push({
      text:
        r.vsBenchmark !== null
          ? `Caiu ${mi.format(Math.abs(r.vsBenchmark) * 100)} p.p. a mais que o Ibovespa: veja o motivo`
          : "Caiu bem mais que o Ibovespa: veja o motivo",
      tone: "warn",
    });
  if (r?.newLowLast5) flags.push({ text: "Nova mínima esta semana", tone: "warn" });
  if (r && qualityDip(r)?.ok)
    flags.push({
      text: "Qualidade na queda: grande, paga dividendos, caiu com o mercado",
      tone: "ok",
    });

  // The rest of the analysis, by subject, in the table's column order.
  const groups: { group: string; cols: Column[] }[] = [];
  if (r)
    for (const c of props.columns) {
      // The position columns (Painel) are already the card's position KPIs.
      if (IN_CARD.has(c.key) || c.key.startsWith("pos_")) continue;
      const g = c.group ?? "Outros";
      const last = groups.at(-1);
      if (last && last.group === g) last.cols.push(c);
      else groups.push({ group: g, cols: [c] });
    }

  const total = p && p.pnl !== null ? p.pnl + p.income : null;
  const heldGap = r?.position && r.position.avgCost > 0 ? r.close / r.position.avgCost - 1 : null;
  const withIncome = stock || fii || (p?.income ?? 0) > 0;

  return (
    <article className="opp-card">
      <header className="opp-head">
        <div className="opp-id">
          {!p && r?.rank != null ? <span className="opp-rank">{r.rank}º</span> : null}
          <div>
            <Link href={`/ativo/${ticker}`} className="opp-ticker">
              {ticker}
            </Link>
            <span className="opp-name">
              {[r?.name, classLabel(kind), r?.sector].filter(Boolean).join(" · ")}
            </span>
          </div>
        </div>
        {p ? (
          <span className="pos-value">
            {formatBRL(p.marketValue)}
            <small>
              {formatPct(p.weight)} {props.weightLabel ?? "da carteira"}
            </small>
          </span>
        ) : (
          <span className="opp-price">{close !== null ? formatBRL(close) : "—"}</span>
        )}
      </header>

      {p ? (
        <>
          <p className="pos-line">
            {p.quantity.toLocaleString("pt-BR", { maximumFractionDigits: 8 })} ×{" "}
            {close !== null ? formatBRL(close) : "—"} · preço médio {formatBRL(p.avgCost)}
          </p>
          <dl className="opp-kpis pos-kpis">
            <Kpi label="Vs. médio" money={p.pnl} pct={p.pnlPct} />
            {withIncome ? (
              <>
                <Kpi
                  label="C/ proventos"
                  money={total}
                  pct={total !== null && p.costBasis > 0 ? total / p.costBasis : null}
                />
                <div>
                  <dt>Proventos</dt>
                  <dd>{p.income > 0 ? moneyShort(p.income).replace("+", "") : "—"}</dd>
                  <dd className="opp-hint">
                    {p.yieldOnCost != null
                      ? `${formatPct(p.yieldOnCost)} do custo em 12m`
                      : "desde a compra"}
                  </dd>
                </div>
              </>
            ) : (
              <>
                <Kpi label="Hoje" money={p.dayChangeValue} pct={p.dayChangePct} />
                <div>
                  <dt>Custo</dt>
                  <dd>{moneyShort(p.costBasis).replace("+", "")}</dd>
                  <dd className="opp-hint">o que você pagou</dd>
                </div>
              </>
            )}
          </dl>
        </>
      ) : r?.position ? (
        <p className="pos-line">
          Na carteira: {r.position.quantity.toLocaleString("pt-BR")} × preço médio{" "}
          {formatBRL(r.position.avgCost)} ·{" "}
          <span className={tone(heldGap)}>{pct(heldGap)} vs. médio</span>
        </p>
      ) : null}

      {signal.length ? (
        <dl className={`opp-kpis${p ? " signal-compact" : ""}`}>
          {signal.map((k) => (
            <div key={k.label}>
              <dt>{k.label}</dt>
              <dd>{k.value}</dd>
              <dd className="opp-hint">{k.hint}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {stock && (bazin !== null || graham !== null || targets) ? (
        <dl className="pos-anchors anchors-3">
          {(
            [
              ["Teto Bazin", bazin],
              ["Graham", graham],
              ["Alvo das casas", targets?.median ?? null],
            ] as const
          ).map(([label, v]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {v === null ? (
                  "—"
                ) : (
                  <>
                    {formatBRL(v)}
                    <span className={`anchor-gap ${tone(gap(v))}`}>{pct(gap(v))}</span>
                  </>
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      {flags.length ? (
        <ul className="opp-flags">
          {flags.map((f) => (
            <li key={f.text}>
              <span className={`status ${f.tone}`}>{f.text}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {r?.why.length ? (
        <p className="opp-why">
          <strong>{p ? "Fora da lista de compra:" : "Por que não está na lista:"}</strong>{" "}
          {r.why.join(" · ")}
        </p>
      ) : null}

      {returns ? (
        <div className="opp-years opp-returns" aria-label="Variação do preço (com proventos)">
          {STRIP.map(([k, label]) => (
            <div key={k}>
              <span>{label}</span>
              <strong className={tone(returns[k])}>{pct(returns[k])}</strong>
            </div>
          ))}
        </div>
      ) : null}

      {stock ? (
        <TargetsBlock ticker={ticker} targets={targets} close={close} compact />
      ) : (
        <p className="targets-links">
          <ResearchLinks ticker={ticker} stock={false} />
        </p>
      )}

      {r && groups.length ? (
        <details className="opp-more">
          <summary>Ver análise completa</summary>
          {groups.map((g) => (
            <section key={g.group}>
              <h4>{g.group}</h4>
              {g.group === "Múltiplos" && g.cols.some((c) => c.key in BENCH_METRICS) ? (
                <p className="bench-legend">
                  <span className="bench-value good">
                    <span className="bench-dot" />
                    melhor
                  </span>{" "}
                  <span className="bench-value mid">
                    <span className="bench-dot" />
                    entre
                  </span>{" "}
                  <span className="bench-value bad">
                    <span className="bench-dot" />
                    pior
                  </span>{" "}
                  que a mediana do setor e do mercado
                  {r.sector ? ` (setor: ${r.sector})` : ""}
                </p>
              ) : null}
              <dl className="opp-grid">
                {g.cols
                  .filter((c) => !c.key.startsWith("dy-"))
                  .map((c) => (
                    <div key={c.key} title={c.title}>
                      <dt>{c.label}</dt>
                      <dd>{c.render(r)}</dd>
                    </div>
                  ))}
              </dl>
              {g.group === "Saúde" && r.healthRules.length ? (
                <ul className="health-rules">
                  {r.healthRules.map((h) => (
                    <li key={h.label} className={h.ok === null ? "" : h.ok ? "rule-ok" : "rule-no"}>
                      <span aria-hidden="true">{h.ok === null ? "–" : h.ok ? "✓" : "✗"}</span>
                      <span className="sr-only">
                        {h.ok === null ? "sem dados" : h.ok ? "cumpre" : "não cumpre"}:
                      </span>{" "}
                      {h.label}
                    </li>
                  ))}
                </ul>
              ) : null}
              {g.cols.some((c) => c.key.startsWith("dy-")) ? (
                <div className="opp-years" aria-label="Dividend yield por ano">
                  {g.cols
                    .filter((c) => c.key.startsWith("dy-"))
                    .map((c) => (
                      <div key={c.key} title={c.title}>
                        <span>{c.key.slice(3)}</span>
                        <strong>{c.render(r)}</strong>
                      </div>
                    ))}
                </div>
              ) : null}
            </section>
          ))}
        </details>
      ) : null}
    </article>
  );
}

/** A headline number: R$ on top, % below. */
function Kpi({
  label,
  money,
  pct: p,
}: {
  label: string;
  money: number | null;
  pct?: number | null;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={tone(money)}>{money === null ? "—" : moneyShort(money)}</dd>
      {p !== undefined ? <dd className={`opp-hint ${tone(p)}`}>{pct(p)}</dd> : null}
    </div>
  );
}

import Link from "next/link";
import type { ReactNode } from "react";
import {
  classLabel,
  formatBRL,
  formatPct,
  formatQty,
  formatSignedBRL,
  formatSignedPct,
} from "@/core/format";
import { benchVerdict, BENCH_METRICS, type BenchKey, type Benchmarks } from "@/core/dip";
import type { TargetSummary } from "@/core/targets";
import type { PositionView } from "@/components/AssetCard";

/*
 * The Oportunidades analysis of one asset (OpportunityRow) and the columns
 * that show it: shared by the Oportunidades table, its cards and the Painel's
 * position cards.
 */

export interface OpportunityRow {
  ticker: string;
  name: string;
  kind: string;
  close: number;
  /** Position in the screen's ranking (1 = best); null for holdings outside the list. */
  rank: number | null;
  held: boolean;
  drawdown52w: number | null;
  /** Fall minus BOVA11's over the same window (fraction, negative = worse). */
  vsBenchmark: number | null;
  specificFall: boolean;
  newLowLast5: boolean | null;
  dividendYield12m: number | null;
  /** Stocks: years of 5; FIIs: months of 12. */
  regularity: { count: number; of: number } | null;
  avgVolume20d: number | null;
  return1d: number | null;
  return1w: number | null;
  return1m: number | null;
  return3m: number | null;
  return6m: number | null;
  returnYtd: number | null;
  return12m: number | null;
  return24m: number | null;
  /** Why it is not on the list (holdings only). */
  why: string[];
  /** DY per year, aligned with the table's dyYears. */
  dyByYear: (number | null)[];
  /** Average yearly cash per share over the last 60 months (stocks). */
  avgCash5: number | null;
  /** Bazin ceiling price (average ÷ 6%). */
  bazinCeiling: number | null;
  /** Multiples and health from CVM filings (stocks). */
  pl: number | null;
  pvp: number | null;
  evEbitda: number | null;
  roe: number | null;
  netDebtEbitda: number | null;
  netMargin: number | null;
  plAvg5: number | null;
  /** Graham fair price and EV/EBIT (stocks, CVM statements). */
  graham: number | null;
  evEbit: number | null;
  /** Position in Greenblatt's magic formula among the examined stocks. */
  magic: { rank: number; of: number } | null;
  /** The owner's position, when held (units, average price). */
  position?: { quantity: number; avgCost: number } | null;
  /** Analysts' target prices found in the news (stocks). */
  targets: TargetSummary | null;
  /** Sector of activity (CVM register), for the peer comparison. */
  sector: string | null;
  /** Every buy rule for its type: passed, failed (with the number) or without data. */
  rules?: { id?: string; label: string; ok: boolean | null; why?: string }[];
  /** Ranking score (higher first): the order of the buy list. */
  score?: number;
  /** Painel: the owner's position in it (all accounts together). */
  holding?: PositionView;
  /** Price × every share of the company (stocks, CVM share count). */
  marketCap?: number | null;
  /** Beta against BOVA11, daily returns of the last two years. */
  beta2y?: number | null;
  /** Wilder's RSI, 14 sessions. */
  rsi14?: number | null;
  /** Each health rule: passed, failed or without data. */
  healthRules: { label: string; ok: boolean | null }[];
  /** Health rules passed of those with data; null without statements. */
  health: { passed: number; total: number; dtRefer: string } | null;
}

export interface Column {
  key: string;
  label: string;
  title?: string;
  numeric: boolean;
  /** Value used to sort; null always goes last. */
  value: (r: OpportunityRow) => number | string | null;
  render: (r: OpportunityRow) => ReactNode;
  /** First click sorts descending. */
  desc?: boolean;
  /** Section of the analysis the column belongs to. */
  group?: ColumnGroup;
}

export const mi = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const volume = (v: number) =>
  v >= 1e9 ? `R$ ${mi.format(v / 1e9)} bi` : `R$ ${mi.format(v / 1e6)} mi`;
export const sign = (v: number | null) => (v === null || v === 0 ? "" : v > 0 ? "up" : "down");
export const signed = (v: number | null) =>
  v === null ? "—" : <span className={sign(v)}>{formatSignedPct(v)}</span>;
const one = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const x1 = (v: number) => one.format(v);
const x2 = (v: number) => two.format(v);
const pp = (v: number) => `${v > 0 ? "+" : ""}${mi.format(v * 100)} p.p.`;

/**
 * "Qualidade na queda": the profile that did best after Ibovespa panics in
 * the 2010–2026 backtest (owner's request, 06/12/2026) — a large company
 * that pays dividends, with a low beta, that fell together with the market
 * rather than for reasons of its own. Stocks only; null for FIIs.
 */
export const QUALITY_DIP = {
  minMarketCap: 10e9,
  /** Without a market value (no CVM share count): daily volume as the size proxy. */
  minVolumeNoCap: 50e6,
  minPaidYears: 4,
  maxBeta: 1,
  /** At least this fall from the 52-week high… */
  minFall: -0.1,
  /** …and at most this much worse than BOVA11 over the same window. */
  maxWorseThanIndex: -0.1,
} as const;

/** Each "Qualidade na queda" criterion: null when it passes, else why not. */
const QUALITY_CHECKS: Record<string, (r: OpportunityRow) => string | null> = {
  "q-big": (r) => {
    const q = QUALITY_DIP;
    if (r.marketCap !== null && r.marketCap !== undefined)
      return r.marketCap < q.minMarketCap ? `valor de mercado ${volume(r.marketCap)}` : null;
    return r.avgVolume20d === null || r.avgVolume20d < q.minVolumeNoCap
      ? "sem valor de mercado"
      : null;
  },
  "proventos-4of5": (r) => {
    const paid = r.regularity && r.regularity.of === 5 ? r.regularity.count : null;
    if (paid === null) return "sem histórico de proventos";
    return paid < QUALITY_DIP.minPaidYears ? `proventos em ${paid} de 5 anos` : null;
  },
  "q-beta": (r) =>
    r.beta2y === null || r.beta2y === undefined
      ? "sem beta"
      : r.beta2y > QUALITY_DIP.maxBeta
        ? `beta ${x2(r.beta2y)}`
        : null,
  "q-with-market": (r) => {
    if (r.drawdown52w === null) return "sem queda calculada";
    if (r.drawdown52w > QUALITY_DIP.minFall)
      return `caiu só ${formatPct(-r.drawdown52w)} da máxima`;
    if (r.vsBenchmark !== null && r.vsBenchmark < QUALITY_DIP.maxWorseThanIndex)
      return `caiu ${pp(-r.vsBenchmark).replace("+", "")} a mais que o Ibovespa`;
    return null;
  },
};

/** The "Qualidade na queda" criteria as filter rules (stocks), first in the menu. */
export const QUALITY_RULES: { id: string; label: string }[] = [
  { id: "q-big", label: "Empresa grande: valor de mercado de R$ 10 bi ou mais" },
  { id: "proventos-4of5", label: "Pagou proventos em pelo menos 4 dos últimos 5 anos" },
  { id: "q-beta", label: "Beta de até 1 (oscila no máximo como o Ibovespa)" },
  {
    id: "q-with-market",
    label: "Caiu junto com o mercado: 10% ou mais da máxima, no máximo 10 p.p. pior que o Ibovespa",
  },
];

/**
 * Whether a row passes one rule of the filter menu: the "Qualidade na queda"
 * criteria are worked out here; the buy rules come from the screen
 * (null = no data, which does not pass). Rules of another asset type pass.
 */
export function rulePasses(r: OpportunityRow, id: string): boolean {
  const check = QUALITY_CHECKS[id];
  if (check && (id !== "proventos-4of5" || r.kind !== "fii")) {
    if (id === "proventos-4of5") {
      const x = r.rules?.find((y) => y.id === id);
      if (x) return x.ok === true;
    }
    return check(r) === null;
  }
  const x = r.rules?.find((y) => y.id === id);
  return x ? x.ok === true : true;
}

/** Multiples (group "Múltiplos") with a red dot: worse than both the sector and the market. */
export const MULTIPLE_KEYS = ["pl", "pvp", "evEbitda", "evEbit"] as const;

export function redMultiples(r: OpportunityRow, bench: Benchmarks | undefined): number {
  if (!bench) return 0;
  return MULTIPLE_KEYS.filter((k) => {
    const sec = r.sector ? (bench.bySector[r.sector]?.[k] ?? null) : null;
    return benchVerdict(k, r[k], [sec, bench.market[k]]) === "bad";
  }).length;
}

export function qualityDip(
  r: OpportunityRow,
): { ok: boolean; met: number; misses: string[] } | null {
  if (r.kind === "fii") return null;
  const misses = Object.values(QUALITY_CHECKS)
    .map((f) => f(r))
    .filter((m): m is string => m !== null);
  return { ok: misses.length === 0, met: 4 - Math.min(4, misses.length), misses };
}

const BASE_COLUMNS: Column[] = [
  {
    key: "ticker",
    label: "Ativo",
    numeric: false,
    value: (r) => r.ticker,
    render: (r) => (
      <>
        <Link href={`/ativo/${r.ticker}`}>{r.ticker}</Link>
        {r.held && r.rank !== null ? <span className="muted"> · na carteira</span> : null}
      </>
    ),
  },
  {
    key: "rank",
    label: "#",
    numeric: true,
    title: "Ordem do filtro",
    value: (r) => r.rank,
    render: (r) => r.rank ?? "",
  },
  {
    key: "qualityDip",
    label: "Qualidade na queda",
    title:
      "Empresa grande (valor de mercado de R$ 10 bi ou mais), que pagou proventos em 4 dos últimos 5 anos, com beta de até 1 e que caiu pelo menos 10% da máxima de 52 semanas junto com o mercado (no máximo 10 p.p. a mais que o Ibovespa)",
    numeric: false,
    desc: true,
    value: (r) => {
      const q = qualityDip(r);
      return q ? (q.ok ? 10 : q.met) : null;
    },
    render: (r) => {
      const q = qualityDip(r);
      if (!q) return "—";
      if (q.ok) return <span className="flag-ok">✓ sim</span>;
      return (
        <span className="muted" title={q.misses.join("; ")}>
          ✗ {q.misses[0]}
          {q.misses.length > 1 ? ` (+${q.misses.length - 1})` : ""}
        </span>
      );
    },
  },
  {
    key: "name",
    label: "Empresa",
    numeric: false,
    value: (r) => r.name || null,
    render: (r) => r.name || "—",
  },
  {
    key: "kind",
    label: "Tipo",
    numeric: false,
    value: (r) => r.kind,
    render: (r) => classLabel(r.kind),
  },
  {
    key: "close",
    label: "Preço",
    numeric: true,
    value: (r) => r.close,
    render: (r) => formatBRL(r.close),
  },
  {
    key: "drawdown52w",
    label: "Da máxima",
    title: "Queda desde a máxima de 52 semanas (preço ajustado por proventos)",
    numeric: true,
    value: (r) => r.drawdown52w,
    render: (r) => signed(r.drawdown52w),
  },
  {
    key: "vsBenchmark",
    label: "vs BOVA11",
    title:
      "Queda da ação menos a do BOVA11 (Ibovespa) no mesmo período. 10 p.p. ou mais pior: o motivo provavelmente é da própria empresa (resultado, setor, notícia), não do mercado. Vale pesquisar antes de comprar",
    numeric: true,
    value: (r) => r.vsBenchmark,
    render: (r) =>
      r.vsBenchmark === null ? (
        "—"
      ) : (
        <>
          {pp(r.vsBenchmark)}
          {r.specificFall ? (
            <div>
              <span className="status warn">mais que o mercado</span>
            </div>
          ) : null}
        </>
      ),
  },
  {
    key: "newLowLast5",
    label: "Freio",
    title: "Sem nova mínima de 52 semanas nos últimos 5 pregões",
    numeric: false,
    value: (r) => (r.newLowLast5 === null ? null : r.newLowLast5 ? "b" : "a"),
    render: (r) => (r.newLowLast5 === null ? "—" : r.newLowLast5 ? "nova mínima" : "ok"),
  },
  {
    key: "dividendYield12m",
    label: "DY 12m",
    numeric: true,
    desc: true,
    value: (r) => r.dividendYield12m,
    render: (r) => (r.dividendYield12m === null ? "—" : formatPct(r.dividendYield12m)),
  },
  {
    key: "regularity",
    label: "Regularidade",
    title: "Ações: anos com proventos nos últimos 5. FIIs: meses com rendimento nos últimos 12",
    numeric: true,
    desc: true,
    value: (r) => (r.regularity ? r.regularity.count / r.regularity.of : null),
    render: (r) =>
      r.regularity
        ? `${r.regularity.count}/${r.regularity.of} ${r.regularity.of === 5 ? "anos" : "meses"}`
        : "—",
  },
  {
    key: "avgVolume20d",
    label: "Volume/dia",
    title: "Média dos últimos 20 pregões",
    numeric: true,
    desc: true,
    value: (r) => r.avgVolume20d,
    render: (r) => (r.avgVolume20d === null ? "—" : volume(r.avgVolume20d)),
  },
  {
    key: "marketCap",
    label: "Valor de mercado",
    title: "Preço × todas as ações da empresa (quantidade dos balanços da CVM)",
    numeric: true,
    desc: true,
    value: (r) => r.marketCap ?? null,
    render: (r) => (r.marketCap ? volume(r.marketCap) : "—"),
  },
  {
    key: "beta2y",
    label: "Beta 2a",
    title:
      "Quanto a ação costuma oscilar quando o Ibovespa (BOVA11) se move, pelos retornos diários dos últimos 2 anos",
    numeric: true,
    value: (r) => r.beta2y ?? null,
    render: (r) => (r.beta2y === null || r.beta2y === undefined ? "—" : x2(r.beta2y)),
  },
  {
    key: "rsi14",
    label: "IFR 14d",
    title: "Índice de força relativa de Wilder, 14 pregões (0 a 100)",
    numeric: true,
    value: (r) => r.rsi14 ?? null,
    render: (r) => (r.rsi14 === null || r.rsi14 === undefined ? "—" : x1(r.rsi14)),
  },
  {
    key: "return1d",
    label: "1 dia",
    numeric: true,
    value: (r) => r.return1d,
    render: (r) => signed(r.return1d),
  },
  {
    key: "return1w",
    label: "1 semana",
    numeric: true,
    value: (r) => r.return1w,
    render: (r) => signed(r.return1w),
  },
  {
    key: "return1m",
    label: "1 mês",
    numeric: true,
    value: (r) => r.return1m,
    render: (r) => signed(r.return1m),
  },
  {
    key: "return3m",
    label: "3 meses",
    numeric: true,
    value: (r) => r.return3m,
    render: (r) => signed(r.return3m),
  },
  {
    key: "return6m",
    label: "6 meses",
    numeric: true,
    value: (r) => r.return6m,
    render: (r) => signed(r.return6m),
  },
  {
    key: "returnYtd",
    label: "No ano",
    numeric: true,
    value: (r) => r.returnYtd,
    render: (r) => signed(r.returnYtd),
  },
  {
    key: "return12m",
    label: "12 meses",
    numeric: true,
    value: (r) => r.return12m,
    render: (r) => signed(r.return12m),
  },
  {
    key: "return24m",
    label: "24 meses",
    numeric: true,
    value: (r) => r.return24m,
    render: (r) => signed(r.return24m),
  },
  {
    key: "pl",
    label: "P/L",
    title: "Preço ÷ lucro por ação dos últimos 12 meses (balanços da CVM)",
    numeric: true,
    value: (r) => r.pl,
    render: (r) => (r.pl === null ? "—" : r.pl < 0 ? "neg." : x1(r.pl)),
  },
  {
    key: "plAvg5",
    label: "P/L médio 5a",
    title: "Média do P/L no fim de cada um dos últimos 5 anos (anos com lucro)",
    numeric: true,
    value: (r) => r.plAvg5,
    render: (r) => (r.plAvg5 === null ? "—" : x1(r.plAvg5)),
  },
  {
    key: "pvp",
    label: "P/VP",
    title: "Preço ÷ valor patrimonial por ação",
    numeric: true,
    value: (r) => r.pvp,
    render: (r) => (r.pvp === null ? "—" : x2(r.pvp)),
  },
  {
    key: "evEbitda",
    label: "EV/EBITDA",
    title:
      "(Valor de mercado + dívida líquida) ÷ EBITDA dos últimos 12 meses. Não se aplica a bancos e seguradoras",
    numeric: true,
    value: (r) => r.evEbitda,
    render: (r) => (r.evEbitda === null ? "—" : x1(r.evEbitda)),
  },
  {
    key: "roe",
    label: "ROE",
    title: "Lucro dos últimos 12 meses ÷ patrimônio líquido",
    numeric: true,
    desc: true,
    value: (r) => r.roe,
    render: (r) => (r.roe === null ? "—" : formatPct(r.roe)),
  },
  {
    key: "netDebtEbitda",
    label: "Dív. líq./EBITDA",
    title: "Dívida líquida ÷ EBITDA dos últimos 12 meses (negativo = caixa líquido)",
    numeric: true,
    value: (r) => r.netDebtEbitda,
    render: (r) => (r.netDebtEbitda === null ? "—" : x1(r.netDebtEbitda)),
  },
  {
    key: "netMargin",
    label: "Margem líq.",
    title: "Lucro ÷ receita dos últimos 12 meses",
    numeric: true,
    desc: true,
    value: (r) => r.netMargin,
    render: (r) => (r.netMargin === null ? "—" : formatPct(r.netMargin)),
  },
  {
    key: "health",
    label: "Saúde",
    title:
      "Regras de saúde cumpridas: lucro, ROE, dívida, margem e P/L contra a própria média (balanços da CVM)",
    numeric: true,
    desc: true,
    value: (r) => (r.health ? r.health.passed / Math.max(1, r.health.total) : null),
    render: (r) =>
      r.health ? (
        <span title={`Balanço de ${r.health.dtRefer.split("-").reverse().join("/")}`}>
          {r.health.passed}/{r.health.total}
        </span>
      ) : (
        <span className="muted">sem balanço</span>
      ),
  },
  {
    key: "why",
    label: "Por que não está na lista",
    numeric: false,
    value: (r) => (r.why.length ? r.why.join(", ") : null),
    render: (r) => (r.why.length ? r.why.join(" · ") : ""),
  },
];

/** Base columns plus one DY column per year, right after "DY 12m". */
const VERDICT_TEXT = {
  good: "melhor que o setor e o mercado",
  mid: "entre o setor e o mercado",
  bad: "pior que o setor e o mercado",
} as const;

/** A median in the same format as the figure it sits under. */
function fmtBench(k: BenchKey, v: number) {
  return k === "roe" || k === "netMargin" ? formatPct(v) : k === "pvp" ? x2(v) : x1(v);
}

/* The owner's position (Painel): quantity, cost, value and result. */
const brl = (v: number | null | undefined) => (v === null || v === undefined ? "—" : formatBRL(v));
const signedBrl = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : <span className={sign(v)}>{formatSignedBRL(v)}</span>;
const withIncome = (r: OpportunityRow) =>
  r.holding && r.holding.pnl !== null ? r.holding.pnl + r.holding.income : null;
const withIncomePct = (r: OpportunityRow) => {
  const t = withIncome(r);
  return t === null || !r.holding || r.holding.costBasis <= 0 ? null : t / r.holding.costBasis;
};
export const HOLDING_COLUMNS: Column[] = [
  {
    key: "pos_qty",
    label: "Qtd.",
    numeric: true,
    desc: true,
    value: (r) => r.holding?.quantity ?? null,
    render: (r) => (r.holding ? formatQty(r.holding.quantity) : "—"),
  },
  {
    key: "pos_avg",
    label: "Preço médio",
    numeric: true,
    value: (r) => r.holding?.avgCost ?? null,
    render: (r) => brl(r.holding?.avgCost),
  },
  {
    key: "pos_value",
    label: "Valor",
    numeric: true,
    desc: true,
    value: (r) => r.holding?.marketValue ?? null,
    render: (r) => brl(r.holding?.marketValue),
  },
  {
    key: "pos_weight",
    label: "Peso",
    title: "Parte desta ação no total das ações",
    numeric: true,
    desc: true,
    value: (r) => r.holding?.weight ?? null,
    render: (r) => (r.holding ? formatPct(r.holding.weight) : "—"),
  },
  {
    key: "pos_day",
    label: "No dia",
    title: "Quanto a sua posição ganhou ou perdeu hoje, em R$",
    numeric: true,
    desc: true,
    value: (r) => r.holding?.dayChangeValue ?? null,
    render: (r) => signedBrl(r.holding?.dayChangeValue),
  },
  {
    key: "pos_pnl",
    label: "Resultado",
    title: "Valor de hoje − custo (preço médio × quantidade), sem proventos",
    numeric: true,
    desc: true,
    value: (r) => r.holding?.pnl ?? null,
    render: (r) => signedBrl(r.holding?.pnl),
  },
  {
    key: "pos_pnlPct",
    label: "Result. %",
    numeric: true,
    desc: true,
    value: (r) => r.holding?.pnlPct ?? null,
    render: (r) => signed(r.holding?.pnlPct ?? null),
  },
  {
    key: "pos_income",
    label: "Proventos",
    title: "Proventos com data-com desde a compra, pagos ou a receber (brutos)",
    numeric: true,
    desc: true,
    value: (r) => r.holding?.income ?? null,
    render: (r) => (r.holding && r.holding.income > 0 ? formatBRL(r.holding.income) : "—"),
  },
  {
    key: "pos_total",
    label: "C/ proventos",
    title: "Resultado + proventos desde a compra",
    numeric: true,
    desc: true,
    value: withIncome,
    render: (r) => signedBrl(withIncome(r)),
  },
  {
    key: "pos_totalPct",
    label: "C/ prov. %",
    numeric: true,
    desc: true,
    value: withIncomePct,
    render: (r) => signed(withIncomePct(r)),
  },
];

/*
 * What a value means, shown under the formula when hovering a column title:
 * which side is good, against the list's rule or the sector and market
 * medians. Owner's request (06/12/2026).
 */
const PEERS =
  "Embaixo do número: mediana do setor e do mercado. Ponto verde = melhor que os dois; amarelo = entre eles; vermelho = pior que os dois.";
const MEANING: Record<string, string> = {
  rank: "1 = melhor nota: maior margem até o teto de Bazin somada à maior queda (FIIs: queda + DY 12m).",
  close: "Último fechamento na B3.",
  drawdown52w:
    "Mais negativo = caiu mais. A lista pede queda de 20% ou mais (FIIs: 10%). Queda grande pode ser oportunidade ou problema na empresa: veja os múltiplos e a saúde.",
  vsBenchmark:
    "Negativo = caiu mais que o Ibovespa (BOVA11) no mesmo período. Abaixo de −10 p.p. a queda é da própria empresa, não do mercado: vale entender o motivo. Positivo = caiu menos que o mercado.",
  newLowLast5:
    '"ok" = parou de fazer novas mínimas (a queda perdeu força). Sem freio, o preço ainda está caindo e pode ficar mais barato.',
  dividendYield12m:
    "Acima de 5% passa na regra (6% é a referência de Bazin). Muito acima da média pode ser provento extraordinário, que não se repete.",
  dyAvg5:
    "Acima de 6% = o preço de hoje já está abaixo do teto de Bazin. Compare com o DY 12m: se o 12m está bem maior, o último ano foi fora do normal.",
  regularity:
    "Quanto mais perto do total, mais regular. Ações precisam de 4 dos 5 anos; FIIs, todos os 12 meses.",
  avgVolume20d:
    "Mais volume = mais fácil comprar e vender sem mexer no preço. A lista pede R$ 10 mi/dia (FIIs: R$ 2 mi).",
  bazin:
    "Preço de hoje abaixo do teto = barata pelo critério de dividendos (regra da lista). Acima = cara por esse critério.",
  bazinMargin:
    "Positivo = o preço está abaixo do teto (margem de segurança). Negativo = acima do teto; não passa na regra.",
  graham:
    "Preço de hoje abaixo do preço justo = barata por lucro e patrimônio. Não vale para empresas com prejuízo ou patrimônio negativo.",
  grahamUpside:
    "Positivo = espaço até o preço justo de Graham; quanto maior, mais barata. Negativo = acima do preço justo.",
  targetMedian:
    "Acima do preço de hoje = as casas veem potencial de alta. Abaixo = veem o preço atual como caro. Poucas casas ou alvos antigos valem menos.",
  pl: `Quantos anos de lucro pagam o preço. Mais baixo = mais barata; negativo = prejuízo. ${PEERS}`,
  plAvg5:
    "P/L de hoje abaixo desta média = barata em relação a ela mesma (regra da lista). Acima = mais cara que o normal dela.",
  pvp: `Abaixo de 1 = o mercado paga menos que o patrimônio contábil. Mais baixo = mais barata, mas pode refletir retorno fraco. ${PEERS}`,
  evEbitda: `Mais baixo = mais barata, já contando a dívida. ${PEERS}`,
  evEbit: `Mais baixo = mais barata. Melhor que EV/EBITDA para empresas com muita depreciação. ${PEERS}`,
  magic:
    "Posição entre as ações analisadas (1 = melhor): junta EV/EBIT baixo e ROE alto. Quanto menor, melhor a combinação de barata e rentável.",
  health:
    "Regras de saúde cumpridas, das que têm dados. Todas cumpridas = lucro, retorno, dívida, margem e P/L em ordem.",
  roe: `Mais alto = a empresa gera mais lucro com o capital dos sócios. A lista pede 10% ou mais. ${PEERS}`,
  netDebtEbitda: `Mais baixo = menos endividada; negativo = tem mais caixa que dívida. A lista aceita até 2,5. ${PEERS}`,
  netMargin: `Mais alta = fica mais lucro de cada real vendido. A lista não aceita queda de mais de 1/3 sobre a média de 3 anos. ${PEERS}`,
  why: "Regras em que o ativo não passou, com o número de cada uma.",
  marketCap:
    "Maior = empresa maior, em geral mais estável e mais acompanhada por analistas. Carteiras como a da Investing ficam acima de uns R$ 5 bi.",
  beta2y:
    "1 = oscila como o Ibovespa. Abaixo de 1 = mais defensiva (cai menos nas quedas do mercado, sobe menos nas altas); acima de 1 = mais arriscada. Perto de 0 = anda por conta própria.",
  rsi14:
    "Acima de 70 = subiu rápido demais (sobrecomprada); abaixo de 30 = caiu rápido demais (sobrevendida). Entre 30 e 70 = movimento normal.",
};
Object.assign(MEANING, {
  qualityDip:
    "✓ = o perfil que mais rendeu pelo risco depois de quedas fortes do Ibovespa (backtest 2010–2026): após quedas de 20% do índice, +13% em 12 meses na média, pior caso −6%. As de qualidade que caíram bem mais que o mercado (por motivo próprio) ficaram em −1% na média. ✗ mostra o primeiro critério que falta; passe o mouse para ver todos.",
  pos_pnl: "Positivo = a ação vale mais do que você pagou por ela. Não conta os proventos.",
  pos_total:
    "O que a ação já rendeu para você de verdade: a variação do preço mais os proventos recebidos ou a receber.",
  pos_weight: "Peso alto = mais concentração nessa empresa: uma queda dela pesa mais na carteira.",
});

const RETURN_MEANING =
  "Retorno total (preço + proventos). Positivo = subiu; negativo = caiu. Compare com a queda da máxima para ver se já está se recuperando.";
const DY_YEAR_MEANING =
  "Acima de 6% = pagou acima da referência de Bazin naquele ano. Anos muito diferentes dos outros indicam proventos extraordinários.";

function meaningOf(key: string): string | undefined {
  if (key.startsWith("return")) return RETURN_MEANING;
  if (key.startsWith("dy-")) return DY_YEAR_MEANING;
  return MEANING[key];
}

export function buildColumns(
  dyYears: number[],
  bench?: Benchmarks,
  opts: { holdings?: boolean; holdingsAtEnd?: boolean } = {},
): Column[] {
  const thisYear = dyYears.at(-1);
  const years: Column[] = dyYears.map((y, i) => ({
    key: `dy-${y}`,
    label: y === thisYear ? `DY ${y} (até hoje)` : `DY ${y}`,
    title:
      y === thisYear
        ? "Proventos com data-com neste ano ÷ preço de hoje"
        : `Proventos com data-com em ${y} ÷ fechamento do último pregão de ${y}`,
    numeric: true,
    desc: true,
    value: (r) => r.dyByYear[i] ?? null,
    render: (r) => {
      const v = r.dyByYear[i];
      return v === null || v === undefined ? "—" : formatPct(v);
    },
  }));
  const bazin: Column[] = [
    {
      key: "dyAvg5",
      label: "DY médio 5a",
      title: "Média anual dos proventos por ação dos últimos 60 meses ÷ preço de hoje",
      numeric: true,
      desc: true,
      value: (r) => (r.avgCash5 !== null && r.close > 0 ? r.avgCash5 / r.close : null),
      render: (r) => (r.avgCash5 !== null && r.close > 0 ? formatPct(r.avgCash5 / r.close) : "—"),
    },
    {
      key: "bazin",
      label: "Preço teto (Bazin)",
      title:
        "Preço em que a média anual de proventos dos últimos 60 meses renderia 6% ao ano (método Décio Bazin)",
      numeric: true,
      desc: true,
      value: (r) => r.bazinCeiling,
      render: (r) => (r.bazinCeiling !== null ? formatBRL(r.bazinCeiling) : "—"),
    },
    {
      key: "bazinMargin",
      label: "Margem p/ teto",
      title: "Quanto o preço teto está acima (+) ou abaixo (−) do preço de hoje",
      numeric: true,
      desc: true,
      value: (r) => (r.bazinCeiling !== null && r.close > 0 ? r.bazinCeiling / r.close - 1 : null),
      render: (r) =>
        signed(r.bazinCeiling !== null && r.close > 0 ? r.bazinCeiling / r.close - 1 : null),
    },
  ];
  const methods: Column[] = [
    {
      key: "targetMedian",
      label: "Alvo das casas",
      title:
        "Mediana dos preços-alvo das casas em notícias dos últimos 6 meses (o mais recente de cada casa); o % é o potencial sobre o preço de hoje",
      numeric: true,
      desc: true,
      value: (r) => (r.targets && r.close > 0 ? r.targets.median / r.close - 1 : null),
      render: (r) =>
        r.targets ? (
          <>
            {formatBRL(r.targets.median)}
            <span className="bench">
              {signed(r.close > 0 ? r.targets.median / r.close - 1 : null)} ·{" "}
              {r.targets.houses.length} {r.targets.houses.length === 1 ? "casa" : "casas"}
            </span>
          </>
        ) : (
          "—"
        ),
    },
    {
      key: "graham",
      label: "Preço justo (Graham)",
      title: "√(22,5 × lucro por ação × valor patrimonial por ação), método de Benjamin Graham",
      numeric: true,
      desc: true,
      value: (r) => r.graham,
      render: (r) => (r.graham === null ? "—" : formatBRL(r.graham)),
    },
    {
      key: "grahamUpside",
      label: "Upside Graham",
      title: "Quanto o preço justo de Graham está acima (+) ou abaixo (−) do preço de hoje",
      numeric: true,
      desc: true,
      value: (r) => (r.graham !== null && r.close > 0 ? r.graham / r.close - 1 : null),
      render: (r) => signed(r.graham !== null && r.close > 0 ? r.graham / r.close - 1 : null),
    },
    {
      key: "evEbit",
      label: "EV/EBIT",
      title: "(Valor de mercado + dívida líquida) ÷ lucro operacional dos últimos 12 meses",
      numeric: true,
      value: (r) => r.evEbit,
      render: (r) => (r.evEbit === null ? "—" : x1(r.evEbit)),
    },
    {
      key: "magic",
      label: "Fórmula Mágica",
      title:
        "Posição na Fórmula Mágica de Joel Greenblatt (menor EV/EBIT + maior ROE) entre as ações com liquidez; bancos e seguradoras ficam fora",
      numeric: true,
      value: (r) => r.magic?.rank ?? null,
      render: (r) => (r.magic ? `${r.magic.rank}º de ${r.magic.of}` : "—"),
    },
  ];
  // Multiples and health figures: a dot and the sector and market medians below.
  const withPeers = (c: Column): Column =>
    bench && c.key in BENCH_METRICS
      ? {
          ...c,
          render: (r) => {
            const k = c.key as BenchKey;
            const v = c.value(r);
            const num = typeof v === "number" ? v : null;
            const sec = r.sector ? (bench.bySector[r.sector]?.[k] ?? null) : null;
            const mkt = bench.market[k];
            if (num === null) return c.render(r);
            const verdict = benchVerdict(k, num, [sec, mkt]);
            const fmt = (x: number) => fmtBench(k, x);
            return (
              <>
                <span className={`bench-value ${verdict ?? ""}`}>
                  {verdict ? <span className="bench-dot" aria-hidden="true" /> : null}
                  {c.render(r)}
                </span>
                {sec !== null || mkt !== null ? (
                  <span className="bench">
                    {[
                      sec !== null ? `setor ${fmt(sec)}` : null,
                      mkt !== null ? `mercado ${fmt(mkt)}` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                ) : null}
                {verdict ? <span className="sr-only">{VERDICT_TEXT[verdict]}</span> : null}
              </>
            );
          },
        }
      : c;
  const all = new Map(
    [
      ...BASE_COLUMNS,
      ...years,
      ...bazin,
      ...methods,
      ...(opts.holdings ? HOLDING_COLUMNS : []),
    ].map((c) => [c.key, withPeers(c)]),
  );
  // Default order follows the analysis: who it is → price against the ceiling
  // → how far it fell → dividends → multiples → health → liquidity → verdict.
  const order: [ColumnGroup, string[]][] = [
    // Owner's order (06/12/2026): who it is, then size, liquidity and beta.
    ["Ativo", ["ticker", "name", "kind"]],
    ...(opts.holdings && !opts.holdingsAtEnd
      ? ([["Posição", HOLDING_COLUMNS.map((c) => c.key)]] as [ColumnGroup, string[]][])
      : []),
    ["Liquidez e risco", ["avgVolume20d", "marketCap", "beta2y"]],
    ["Preço", ["close", "bazin", "bazinMargin", "graham", "grahamUpside", "targetMedian"]],
    [
      "Queda",
      [
        "drawdown52w",
        "vsBenchmark",
        "newLowLast5",
        "rsi14",
        "return1d",
        "return1w",
        "return1m",
        "return3m",
        "return6m",
        "returnYtd",
        "return12m",
        "return24m",
      ],
    ],
    ["Dividendos", ["dividendYield12m", "dyAvg5", "regularity", ...years.map((c) => c.key)]],
    ["Múltiplos", ["pl", "plAvg5", "pvp", "evEbitda", "evEbit", "magic"]],
    ["Saúde", ["health", "roe", "netMargin", "netDebtEbitda"]],
    ["Resultado", ["rank", "why"]],
    // Oportunidades: the owner's position at the end, filled for held rows.
    ...(opts.holdings && opts.holdingsAtEnd
      ? ([["Posição", HOLDING_COLUMNS.map((c) => c.key)]] as [ColumnGroup, string[]][])
      : []),
  ];
  all.delete("qualityDip");
  const out: Column[] = [];
  for (const [group, keys] of order)
    for (const k of keys) {
      const c = all.get(k);
      if (c) {
        const m = meaningOf(c.key);
        out.push({ ...c, group, title: [c.title, m].filter(Boolean).join("\n\n") || undefined });
      }
    }
  // Anything not placed above keeps its place at the end.
  for (const c of all.values()) if (!out.some((o) => o.key === c.key)) out.push(c);
  return out;
}

export type ColumnGroup =
  | "Ativo"
  | "Posição"
  | "Preço"
  | "Queda"
  | "Dividendos"
  | "Múltiplos"
  | "Saúde"
  | "Liquidez"
  | "Liquidez e risco"
  | "Resultado";

/** Columns that mean nothing for FIIs (company statements, Bazin, past DY years). */
export function fiiHidden(dyYears: readonly number[]): string[] {
  return [
    "qualityDip",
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
    ...dyYears.slice(0, -1).map((y) => `dy-${y}`),
  ];
}

"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { MobileSort } from "@/components/MobileSort";
import { ResearchLinks, TargetsBlock } from "@/components/Targets";
import type { TargetSummary } from "@/core/targets";
import { classLabel, formatBRL, formatPct, formatSignedPct } from "@/core/format";
import { benchVerdict, BENCH_METRICS, type BenchKey, type Benchmarks } from "@/core/dip";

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
  /** Average cash per share, last 5 closed years (stocks). */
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
  /** Analysts' target prices found in the news (stocks). */
  targets: TargetSummary | null;
  /** Sector of activity (CVM register), for the peer comparison. */
  sector: string | null;
  /** Each health rule: passed, failed or without data. */
  healthRules: { label: string; ok: boolean | null }[];
  /** Health rules passed of those with data; null without statements. */
  health: { passed: number; total: number; dtRefer: string } | null;
}

interface Column {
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

const mi = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const volume = (v: number) =>
  v >= 1e9 ? `R$ ${mi.format(v / 1e9)} bi` : `R$ ${mi.format(v / 1e6)} mi`;
const sign = (v: number | null) => (v === null || v === 0 ? "" : v > 0 ? "up" : "down");
const signed = (v: number | null) =>
  v === null ? "—" : <span className={sign(v)}>{formatSignedPct(v)}</span>;
const one = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const two = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const x1 = (v: number) => one.format(v);
const x2 = (v: number) => two.format(v);
const pp = (v: number) => `${v > 0 ? "+" : ""}${mi.format(v * 100)} p.p.`;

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

function buildColumns(dyYears: number[], bench?: Benchmarks): Column[] {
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
      title: "Média dos proventos por ação dos últimos 5 anos fechados ÷ preço de hoje",
      numeric: true,
      desc: true,
      value: (r) => (r.avgCash5 !== null && r.close > 0 ? r.avgCash5 / r.close : null),
      render: (r) => (r.avgCash5 !== null && r.close > 0 ? formatPct(r.avgCash5 / r.close) : "—"),
    },
    {
      key: "bazin",
      label: "Preço teto (Bazin)",
      title:
        "Preço em que a média de proventos dos últimos 5 anos renderia 6% ao ano (método Décio Bazin)",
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
    [...BASE_COLUMNS, ...years, ...bazin, ...methods].map((c) => [c.key, withPeers(c)]),
  );
  // Default order follows the analysis: who it is → price against the ceiling
  // → how far it fell → dividends → multiples → health → liquidity → verdict.
  const order: [ColumnGroup, string[]][] = [
    ["Ativo", ["ticker", "rank", "name", "kind"]],
    ["Preço", ["close", "bazin", "bazinMargin", "graham", "grahamUpside", "targetMedian"]],
    [
      "Queda",
      [
        "drawdown52w",
        "vsBenchmark",
        "newLowLast5",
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
    ["Liquidez", ["avgVolume20d"]],
    ["Resultado", ["why"]],
  ];
  const out: Column[] = [];
  for (const [group, keys] of order)
    for (const k of keys) {
      const c = all.get(k);
      if (c) out.push({ ...c, group });
    }
  // Anything not placed above keeps its place at the end.
  for (const c of all.values()) if (!out.some((o) => o.key === c.key)) out.push(c);
  return out;
}

type ColumnGroup =
  "Ativo" | "Preço" | "Queda" | "Dividendos" | "Múltiplos" | "Saúde" | "Liquidez" | "Resultado";

/** Consecutive columns of the same section, for the header row above the titles. */
function groupSpans(columns: Column[]) {
  const out: { group: string; span: number }[] = [];
  for (const c of columns) {
    const g = c.key === "ticker" ? "" : (c.group ?? "");
    const last = out.at(-1);
    if (last && last.group === g) last.span++;
    else out.push({ group: g, span: 1 });
  }
  return out;
}

function sortRows(rows: OpportunityRow[], col: Column | null, dir: 1 | -1) {
  if (!col) return rows;
  return [...rows].sort((a, b) => {
    const x = col.value(a);
    const y = col.value(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    const c = typeof x === "string" ? x.localeCompare(String(y)) : x - (y as number);
    return c * dir;
  });
}

const KIND_ORDER = ["stock", "unit", "fii"];
const HIDDEN_EVENT = "oportunidades:colunas";
const memoryHidden = new Map<string, string>();

/** Hidden columns live in this browser's storage (one list per table). */
function readHidden(key: string): string {
  try {
    return localStorage.getItem(key) ?? memoryHidden.get(key) ?? "[]";
  } catch {
    return memoryHidden.get(key) ?? "[]";
  }
}

function subscribeHidden(onChange: () => void) {
  window.addEventListener(HIDDEN_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(HIDDEN_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** The owner's column layout: hidden columns and, when moved, the order. */
interface Layout {
  hidden: string[];
  order: string[];
}

function writeLayout(key: string, next: Layout) {
  try {
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Storage unavailable: the choice lasts until the page reloads.
    memoryHidden.set(key, JSON.stringify(next));
  }
  window.dispatchEvent(new Event(HIDDEN_EVENT));
}

function hasSaved(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null || memoryHidden.has(key);
  } catch {
    return memoryHidden.has(key);
  }
}

const strings = (v: unknown) =>
  Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : [];

/** Reads the saved layout; an older save was just the list of hidden columns. */
function parseLayout(raw: string): Layout {
  try {
    const v: unknown = JSON.parse(raw);
    if (Array.isArray(v)) return { hidden: strings(v), order: [] };
    const o = (v ?? {}) as { hidden?: unknown; order?: unknown };
    return { hidden: strings(o.hidden), order: strings(o.order) };
  } catch {
    return { hidden: [], order: [] };
  }
}

/** Columns in the owner's order; new columns keep their default place at the end. */
function arrange<T extends { key: string }>(columns: T[], order: string[]): T[] {
  if (order.length === 0) return columns;
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const known = order.filter((k) => byKey.has(k));
  const rest = columns.filter((c) => !known.includes(c.key)).map((c) => c.key);
  const keys = ["ticker", ...[...known, ...rest].filter((k) => k !== "ticker")];
  return keys.map((k) => byKey.get(k)!);
}

/**
 * Opportunities, then holdings outside the list; each part sorts on its own.
 * Filter by asset type and choose the columns (remembered in this browser).
 */
export function OpportunitiesTable({
  hits: allHits,
  held: allHeld,
  dyYears,
  storageKey,
  defaultHidden = [],
  benchmarks,
}: {
  hits: OpportunityRow[];
  held: OpportunityRow[];
  dyYears: number[];
  /** Where this table's column choice is remembered. */
  storageKey: string;
  /** Columns hidden until the owner chooses otherwise. */
  defaultHidden?: string[];
  /** Sector and market medians for the multiples and health figures (stocks). */
  benchmarks?: Benchmarks;
}) {
  const COLUMNS = useMemo(() => buildColumns(dyYears, benchmarks), [dyYears, benchmarks]);
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "rank", dir: 1 });
  const [kinds, setKinds] = useState<string[]>([]);
  const fallback = JSON.stringify({ hidden: defaultHidden, order: [] });
  const raw = useSyncExternalStore(
    subscribeHidden,
    () => (hasSaved(storageKey) ? readHidden(storageKey) : fallback),
    () => fallback,
  );
  const layout = parseLayout(raw);
  const hidden = layout.hidden;
  const ordered = arrange(COLUMNS, layout.order);
  const saveHidden = (next: string[]) => writeLayout(storageKey, { ...layout, hidden: next });
  const saveOrder = (keys: string[]) => writeLayout(storageKey, { ...layout, order: keys });
  /** Move `key` to `target`'s place (drag and drop), or one step with ↑/↓. */
  const moveTo = (key: string, target: string) => {
    if (key === target || key === "ticker" || target === "ticker") return;
    const keys = ordered.map((c) => c.key).filter((k) => k !== key);
    keys.splice(keys.indexOf(target), 0, key);
    saveOrder(keys);
  };
  const step = (key: string, delta: -1 | 1) => {
    const keys = ordered.map((c) => c.key);
    const i = keys.indexOf(key);
    const j = i + delta;
    if (j < 1 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j]!, keys[i]!];
    saveOrder(keys);
  };
  const [dragging, setDragging] = useState<string | null>(null);

  const columns = ordered.filter((c) => !hidden.includes(c.key));
  const available = [...new Set([...allHits, ...allHeld].map((r) => r.kind))].sort(
    (a, b) => KIND_ORDER.indexOf(a) - KIND_ORDER.indexOf(b),
  );
  const hits = useMemo(
    () => allHits.filter((r) => kinds.length === 0 || kinds.includes(r.kind)),
    [allHits, kinds],
  );
  const held = useMemo(
    () => allHeld.filter((r) => kinds.length === 0 || kinds.includes(r.kind)),
    [allHeld, kinds],
  );

  const col = COLUMNS.find((c) => c.key === sort.key) ?? null;
  const top = useMemo(() => sortRows(hits, col, sort.dir), [hits, col, sort.dir]);
  const bottom = useMemo(
    () => (sort.key === "rank" ? held : sortRows(held, col, sort.dir)),
    [held, col, sort.key, sort.dir],
  );

  const toggle = (c: Column) =>
    setSort((s) =>
      s.key === c.key
        ? { key: c.key, dir: s.dir === 1 ? -1 : 1 }
        : { key: c.key, dir: c.desc ? -1 : 1 },
    );

  return (
    <>
      <div className="filters">
        {available.length > 1 ? (
          <div className="toggle" role="group" aria-label="Tipo de ativo">
            <button type="button" aria-pressed={kinds.length === 0} onClick={() => setKinds([])}>
              Todos
            </button>
            {available.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kinds.includes(k)}
                onClick={() =>
                  setKinds((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))
                }
              >
                {classLabel(k)}
              </button>
            ))}
          </div>
        ) : null}
        <details className="col-chooser">
          <summary>Colunas{hidden.length ? ` (${hidden.length} ocultas)` : ""}</summary>
          <div className="col-chooser-panel">
            <p className="muted" style={{ margin: "0 0 0.5rem", fontSize: "0.75rem" }}>
              Marque o que aparece. Use ↑ ↓ (ou arraste o título da coluna) para mudar a ordem.
            </p>
            {ordered
              .filter((c) => c.key !== "ticker")
              .map((c, i, list) => (
                <div key={c.key} className="col-row-wrap">
                  {c.group && c.group !== list[i - 1]?.group ? (
                    <p className="col-group">{c.group}</p>
                  ) : null}
                  <div className="col-row">
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!hidden.includes(c.key)}
                        onChange={() =>
                          saveHidden(
                            hidden.includes(c.key)
                              ? hidden.filter((k) => k !== c.key)
                              : [...hidden, c.key],
                          )
                        }
                      />{" "}
                      {c.label}
                    </label>
                    <span className="col-move">
                      <button
                        type="button"
                        aria-label={`Mover ${c.label} para cima`}
                        disabled={i === 0}
                        onClick={() => step(c.key, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        aria-label={`Mover ${c.label} para baixo`}
                        disabled={i === list.length - 1}
                        onClick={() => step(c.key, 1)}
                      >
                        ↓
                      </button>
                    </span>
                  </div>
                </div>
              ))}
            {hidden.length || layout.order.length ? (
              <button
                type="button"
                className="link-button"
                onClick={() => writeLayout(storageKey, { hidden: defaultHidden, order: [] })}
              >
                Restaurar padrão
              </button>
            ) : null}
          </div>
        </details>
      </div>
      <MobileSort
        options={columns
          .filter((c) => c.key !== "why")
          .map((c) => ({ value: c.key, label: c.label }))}
        value={sort.key}
        dir={sort.dir}
        onChange={(v, dir) => setSort({ key: v, dir })}
      />
      <div className="scroll-x">
        <table className="num sortable opp-table">
          <thead>
            <tr className="groups">
              {groupSpans(columns).map((g, i) => (
                <th key={`${g.group}-${i}`} colSpan={g.span} scope="colgroup">
                  {g.group}
                </th>
              ))}
            </tr>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  aria-sort={
                    sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"
                  }
                  title={c.title}
                  draggable={c.key !== "ticker"}
                  onDragStart={(e) => {
                    setDragging(c.key);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    if (dragging && dragging !== c.key) e.preventDefault();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragging) moveTo(dragging, c.key);
                    setDragging(null);
                  }}
                  onDragEnd={() => setDragging(null)}
                  className={
                    [c.numeric ? "n" : "", dragging === c.key ? "dragging" : ""].join(" ").trim() ||
                    undefined
                  }
                >
                  <button type="button" onClick={() => toggle(c)}>
                    {c.label}
                    <span aria-hidden="true" className="sort-mark">
                      {sort.key === c.key ? (sort.dir === 1 ? "▲" : "▼") : ""}
                    </span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {top.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="muted">
                  Nenhum ativo passou em todas as regras{kinds.length ? " nesse filtro" : " hoje"}.
                </td>
              </tr>
            ) : null}
            {top.map((r) => (
              <Row key={r.ticker} r={r} columns={columns} />
            ))}
            {bottom.length ? (
              <tr className="sub">
                <td colSpan={columns.length}>
                  <span className="sticky-label">
                    Já na sua carteira, fora da lista ({bottom.length})
                  </span>
                </td>
              </tr>
            ) : null}
            {bottom.map((r) => (
              <Row key={r.ticker} r={r} columns={columns} />
            ))}
          </tbody>
        </table>
      </div>
      {benchmarks ? (
        <p className="muted bench-note">
          Múltiplos e saúde: embaixo de cada número, a mediana do setor (cadastro da CVM, com pelo
          menos {benchmarks.minPeers} empresas) e a do mercado (todas as ações analisadas, uma vez
          por empresa). Ponto verde: melhor que as duas; amarelo: entre elas; vermelho: pior que as
          duas. P/L, P/VP e EV negativos (prejuízo) contam como pior.
        </p>
      ) : null}
      <div className="opp-cards">
        {top.length === 0 ? (
          <p className="muted">
            Nenhum ativo passou em todas as regras{kinds.length ? " nesse filtro" : " hoje"}.
          </p>
        ) : null}
        {top.map((r) => (
          <OppCard key={r.ticker} r={r} columns={columns} />
        ))}
        {bottom.length ? (
          <h3 className="opp-section">Já na sua carteira, fora da lista ({bottom.length})</h3>
        ) : null}
        {bottom.map((r) => (
          <OppCard key={r.ticker} r={r} columns={columns} />
        ))}
      </div>
    </>
  );
}

/** Short-term returns shown as a strip of boxes in the card (the rest stay in the list). */
const STRIP_LABELS: Record<string, string> = {
  return1d: "1 dia",
  return1w: "1 semana",
  return1m: "1 mês",
  return3m: "3 meses",
  return6m: "6 meses",
  returnYtd: "No ano",
};

/** Keys shown in the card's header and summary, so the details skip them. */
const CARD_SUMMARY = new Set([
  "ticker",
  "rank",
  "name",
  "kind",
  "close",
  "why",
  "health",
  "targetMedian",
]);

/**
 * Phone card: what it is and its price, then the three numbers the rules
 * turn on (how far it fell, room to the Bazin ceiling or the yield, and the
 * yield), flags in plain words, and the full analysis grouped by subject
 * behind one tap.
 */
function OppCard({ r, columns }: { r: OpportunityRow; columns: Column[] }) {
  const stock = r.kind !== "fii";
  const margin = r.bazinCeiling !== null && r.close > 0 ? r.bazinCeiling / r.close - 1 : null;
  const avgYield = r.avgCash5 !== null && r.close > 0 ? r.avgCash5 / r.close : null;
  const kpis: { label: string; value: ReactNode; hint: ReactNode }[] = [
    {
      label: "Caiu",
      value: r.drawdown52w === null ? "—" : signed(r.drawdown52w),
      hint: "desde a máxima de 52 semanas",
    },
    stock
      ? {
          label: "Até o preço teto",
          value: signed(margin),
          hint: r.bazinCeiling !== null ? `teto ${formatBRL(r.bazinCeiling)}` : "sem teto Bazin",
        }
      : {
          label: "Pagou em",
          value: r.regularity ? `${r.regularity.count}/${r.regularity.of}` : "—",
          hint: "meses dos últimos 12",
        },
    {
      label: "Dividendos 12m",
      value: r.dividendYield12m === null ? "—" : formatPct(r.dividendYield12m),
      hint: stock && avgYield !== null ? `média 5 anos ${formatPct(avgYield)}` : "do preço de hoje",
    },
  ];
  const flags: { text: string; tone: "ok" | "warn" }[] = [];
  if (r.held) flags.push({ text: "Na carteira", tone: "ok" });
  if (r.health)
    flags.push({
      text: `Saúde ${r.health.passed}/${r.health.total}`,
      tone: r.health.passed === r.health.total ? "ok" : "warn",
    });
  else if (stock) flags.push({ text: "Sem balanço", tone: "warn" });
  if (r.specificFall)
    flags.push({
      text:
        r.vsBenchmark !== null
          ? `Caiu ${mi.format(Math.abs(r.vsBenchmark) * 100)} p.p. a mais que o Ibovespa: veja o motivo`
          : "Caiu bem mais que o Ibovespa: veja o motivo",
      tone: "warn",
    });
  if (r.newLowLast5) flags.push({ text: "Nova mínima esta semana", tone: "warn" });

  // The rest, grouped by subject in the order of the table's columns.
  const groups: { group: string; cols: Column[] }[] = [];
  for (const c of columns) {
    if (CARD_SUMMARY.has(c.key)) continue;
    const g = c.group ?? "Outros";
    const last = groups.at(-1);
    if (last && last.group === g) last.cols.push(c);
    else groups.push({ group: g, cols: [c] });
  }

  return (
    <article className="opp-card">
      <header className="opp-head">
        <div className="opp-id">
          {r.rank !== null ? <span className="opp-rank">{r.rank}º</span> : null}
          <div>
            <Link href={`/ativo/${r.ticker}`} className="opp-ticker">
              {r.ticker}
            </Link>
            <span className="opp-name">
              {r.name} · {classLabel(r.kind)}
            </span>
          </div>
        </div>
        <span className="opp-price">{formatBRL(r.close)}</span>
      </header>

      <dl className="opp-kpis">
        {kpis.map((k) => (
          <div key={k.label}>
            <dt>{k.label}</dt>
            <dd>{k.value}</dd>
            <dd className="opp-hint">{k.hint}</dd>
          </div>
        ))}
      </dl>

      {flags.length ? (
        <ul className="opp-flags">
          {flags.map((f) => (
            <li key={f.text}>
              <span className={`status ${f.tone}`}>{f.text}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {stock ? (
        <TargetsBlock ticker={r.ticker} targets={r.targets} close={r.close} />
      ) : (
        <p className="targets-line">
          <ResearchLinks ticker={r.ticker} stock={false} />
        </p>
      )}

      {r.why.length ? (
        <p className="opp-why">
          <strong>Por que não está na lista:</strong> {r.why.join(" · ")}
        </p>
      ) : null}

      {groups.length ? (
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
              {g.cols.some((c) => STRIP_LABELS[c.key]) ? (
                <div className="opp-years opp-returns" aria-label="Variação do preço">
                  {g.cols
                    .filter((c) => STRIP_LABELS[c.key])
                    .map((c) => (
                      <div key={c.key} title={c.title}>
                        <span>{STRIP_LABELS[c.key]}</span>
                        <strong>{c.render(r)}</strong>
                      </div>
                    ))}
                </div>
              ) : null}
              <dl className="opp-grid">
                {g.cols
                  .filter((c) => !c.key.startsWith("dy-") && !STRIP_LABELS[c.key])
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

function Row({ r, columns }: { r: OpportunityRow; columns: Column[] }) {
  return (
    <tr>
      {columns.map((c, i) => (
        <td
          key={c.key}
          className={
            [
              c.numeric ? "n" : c.key === "why" ? "wrap" : "",
              i > 1 && c.group && c.group !== columns[i - 1]?.group ? "group-start" : "",
            ]
              .join(" ")
              .trim() || undefined
          }
          data-label={c.label}
        >
          {c.render(r)}
        </td>
      ))}
    </tr>
  );
}

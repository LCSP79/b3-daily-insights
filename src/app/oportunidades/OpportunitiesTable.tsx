"use client";

import Link from "next/link";
import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { classLabel, formatBRL, formatPct, formatSignedPct } from "@/core/format";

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
  return3m: number | null;
  return6m: number | null;
  returnYtd: number | null;
  return12m: number | null;
  /** Why it is not on the list (holdings only). */
  why: string[];
  /** DY per year, aligned with the table's dyYears. */
  dyByYear: (number | null)[];
  /** Average cash per share, last 5 closed years (stocks). */
  avgCash5: number | null;
  /** Bazin ceiling price (average ÷ 6%). */
  bazinCeiling: number | null;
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
}

const mi = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const volume = (v: number) =>
  v >= 1e9 ? `R$ ${mi.format(v / 1e9)} bi` : `R$ ${mi.format(v / 1e6)} mi`;
const sign = (v: number | null) => (v === null || v === 0 ? "" : v > 0 ? "up" : "down");
const signed = (v: number | null) =>
  v === null ? "—" : <span className={sign(v)}>{formatSignedPct(v)}</span>;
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
      "Queda menos a do BOVA11 no mesmo período. Bem pior (−10 p.p.) = problema mais da empresa que do mercado",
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
              <span className="status warn">da empresa</span>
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
    key: "health",
    label: "Saúde (balanços)",
    title:
      "Lucro, ROE, dívida, margem e P/L (P/VP nos FIIs): entram quando os balanços da CVM forem carregados",
    numeric: false,
    value: () => null,
    render: () => <span className="muted">pendente</span>,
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
function buildColumns(dyYears: number[]): Column[] {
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
  const at = BASE_COLUMNS.findIndex((c) => c.key === "dividendYield12m") + 1;
  return [...BASE_COLUMNS.slice(0, at), ...years, ...bazin, ...BASE_COLUMNS.slice(at)];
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

function writeHidden(key: string, next: string[]) {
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

function parseHidden(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : [];
  } catch {
    return [];
  }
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
}: {
  hits: OpportunityRow[];
  held: OpportunityRow[];
  dyYears: number[];
  /** Where this table's column choice is remembered. */
  storageKey: string;
  /** Columns hidden until the owner chooses otherwise. */
  defaultHidden?: string[];
}) {
  const COLUMNS = useMemo(() => buildColumns(dyYears), [dyYears]);
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: "rank", dir: 1 });
  const [kinds, setKinds] = useState<string[]>([]);
  const fallback = JSON.stringify(defaultHidden);
  const raw = useSyncExternalStore(
    subscribeHidden,
    () => {
      const v = readHidden(storageKey);
      return v === "[]" && !hasSaved(storageKey) ? fallback : v;
    },
    () => fallback,
  );
  const hidden = parseHidden(raw);
  const saveHidden = (next: string[]) => writeHidden(storageKey, next);

  const columns = COLUMNS.filter((c) => !hidden.includes(c.key));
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
            {COLUMNS.filter((c) => c.key !== "ticker").map((c) => (
              <label key={c.key} className="check">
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
            ))}
            {hidden.length ? (
              <button type="button" className="link-button" onClick={() => saveHidden([])}>
                Mostrar todas
              </button>
            ) : null}
          </div>
        </details>
      </div>
      <div className="scroll-x">
        <table className="num sortable">
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={c.numeric ? "n" : undefined}
                  aria-sort={
                    sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"
                  }
                  title={c.title}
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
    </>
  );
}

function Row({ r, columns }: { r: OpportunityRow; columns: Column[] }) {
  return (
    <tr>
      {columns.map((c) => (
        <td key={c.key} className={c.numeric ? "n" : c.key === "why" ? "wrap" : undefined}>
          {c.render(r)}
        </td>
      ))}
    </tr>
  );
}

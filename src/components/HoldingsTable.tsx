"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { MobileSort } from "./MobileSort";
import {
  classLabel,
  formatBRL,
  formatDate,
  formatPct,
  formatQty,
  formatSignedBRL,
  formatSignedPct,
} from "@/core/format";
import type { PositionRow } from "@/core/report";

type Key =
  | "ticker"
  | "quantity"
  | "avgCost"
  | "close"
  | "dayChangePct"
  | "marketValue"
  | "pnl"
  | "pnlPct"
  | "incomeReceived"
  | "totalReturn"
  | "totalReturnPct"
  | "weight";

const COLUMNS: { key: Key; label: string; numeric: boolean }[] = [
  { key: "ticker", label: "Ativo", numeric: false },
  { key: "quantity", label: "Qtd.", numeric: true },
  { key: "avgCost", label: "Preço médio", numeric: true },
  { key: "close", label: "Preço", numeric: true },
  { key: "dayChangePct", label: "No dia", numeric: true },
  { key: "marketValue", label: "Valor", numeric: true },
  { key: "pnl", label: "Resultado", numeric: true },
  { key: "pnlPct", label: "Result. %", numeric: true },
  { key: "incomeReceived", label: "Proventos", numeric: true },
  { key: "totalReturn", label: "C/ proventos", numeric: true },
  { key: "totalReturnPct", label: "C/ prov. %", numeric: true },
  { key: "weight", label: "Peso", numeric: true },
];

/** Price result plus proventos received, in R$ and over the cost. */
const totalReturn = (r: PositionRow) => (r.pnl === null ? null : r.pnl + r.incomeReceived);
const totalReturnPct = (r: PositionRow) => {
  const t = totalReturn(r);
  return t === null || r.costBasis <= 0 ? null : t / r.costBasis;
};

const sign = (v: number | null) => (v === null || v === 0 ? "" : v > 0 ? "up" : "down");

interface Props {
  rows: PositionRow[];
  /** Class display order. */
  classes: string[];
}

/**
 * Positions with a filter by asset type and sortable columns. Unsorted, rows
 * are grouped by type with subtotals; sorted, it is one flat list.
 */
export function HoldingsTable({ rows, classes }: Props) {
  // Selected types; empty means all.
  const [selected, setSelected] = useState<string[]>([]);
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 } | null>(null);
  // Asset types whose positions are hidden under their subtotal (tap the subtotal).
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const toggleCollapsed = (c: string) =>
    setCollapsed((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]));

  const visible = useMemo(
    () => rows.filter((r) => selected.length === 0 || selected.includes(r.assetClass)),
    [rows, selected],
  );
  const toggleClass = (c: string) =>
    setSelected((s) => (s.includes(c) ? s.filter((x) => x !== c) : [...s, c]));
  const total = visible.reduce((s, r) => s + r.marketValue, 0);
  const visibleCost = visible.reduce((s, r) => s + r.costBasis, 0);
  const weightOf = (r: PositionRow) => (total > 0 ? r.marketValue / total : 0);

  const sorted = useMemo(() => {
    if (!sort) return visible;
    const val = (r: PositionRow) =>
      sort.key === "weight"
        ? r.marketValue
        : sort.key === "totalReturn"
          ? totalReturn(r)
          : sort.key === "totalReturnPct"
            ? totalReturnPct(r)
            : r[sort.key];
    return [...visible].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
      return c * sort.dir;
    });
  }, [visible, sort]);

  function toggle(key: Key) {
    setSort((s) =>
      s?.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === "ticker" ? 1 : -1 },
    );
  }

  const groups = sort
    ? [{ cls: null as string | null, rows: sorted }]
    : classes
        .map((c) => ({ cls: c as string | null, rows: visible.filter((r) => r.assetClass === c) }))
        .filter((g) => g.rows.length > 0);

  return (
    <>
      <div className="filters">
        <div className="toggle" role="group" aria-label="Tipo de ativo">
          <button
            type="button"
            aria-pressed={selected.length === 0}
            onClick={() => setSelected([])}
          >
            Todos
          </button>
          {classes.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={selected.includes(c)}
              onClick={() => toggleClass(c)}
            >
              {classLabel(c)}
            </button>
          ))}
        </div>
        {sort ? (
          <button type="button" className="link-button" onClick={() => setSort(null)}>
            Agrupar por tipo
          </button>
        ) : null}
      </div>
      <MobileSort
        options={[
          { value: "", label: "Agrupar por tipo" },
          ...COLUMNS.map((c) => ({ value: c.key, label: c.label })),
        ]}
        value={sort?.key ?? ""}
        dir={sort?.dir ?? -1}
        onChange={(v, dir) => setSort(v === "" ? null : { key: v as Key, dir })}
      />
      <div className="scroll-x">
        <table className="num sortable cards">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  className={c.numeric ? "n" : undefined}
                  aria-sort={
                    sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"
                  }
                >
                  <button type="button" onClick={() => toggle(c.key)}>
                    {c.label}
                    <span aria-hidden="true" className="sort-mark">
                      {sort?.key === c.key ? (sort.dir === 1 ? "▲" : "▼") : ""}
                    </span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {!sort && groups.length > 1 ? (
              <GroupRows
                total
                label={
                  selected.length
                    ? `Total: ${classes
                        .filter((c) => selected.includes(c))
                        .map(classLabel)
                        .join(" + ")}`
                    : "Total"
                }
                rows={[]}
                value={total}
                pnl={total - visibleCost}
                pnlPct={visibleCost > 0 ? (total - visibleCost) / visibleCost : null}
                income={visible.reduce((s, r) => s + r.incomeReceived, 0)}
                cost={visibleCost}
                weight={total > 0 ? 1 : 0}
                weightOf={weightOf}
                collapsed={groups.every((g) => g.cls && collapsed.includes(g.cls))}
                onToggle={() =>
                  setCollapsed(
                    groups.every((g) => g.cls && collapsed.includes(g.cls))
                      ? []
                      : groups.map((g) => g.cls!).filter(Boolean),
                  )
                }
              />
            ) : null}
            {groups.map((g) => {
              const value = g.rows.reduce((s, r) => s + r.marketValue, 0);
              const cost = g.rows.reduce((s, r) => s + r.costBasis, 0);
              const pnl = value - cost;
              return (
                <GroupRows
                  key={g.cls ?? "all"}
                  label={
                    g.cls
                      ? classLabel(g.cls)
                      : selected.length
                        ? classes
                            .filter((c) => selected.includes(c))
                            .map(classLabel)
                            .join(" + ")
                        : "Todos"
                  }
                  rows={g.cls && collapsed.includes(g.cls) ? [] : g.rows}
                  count={g.rows.length}
                  collapsed={g.cls ? collapsed.includes(g.cls) : undefined}
                  onToggle={g.cls ? () => toggleCollapsed(g.cls!) : undefined}
                  value={value}
                  pnl={pnl}
                  pnlPct={cost > 0 ? pnl / cost : null}
                  income={g.rows.reduce((s, r) => s + r.incomeReceived, 0)}
                  cost={cost}
                  weight={total > 0 ? value / total : 0}
                  weightOf={weightOf}
                />
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: "0.8125rem", margin: "0.5rem 0 0" }}>
        &quot;C/ proventos&quot; soma ao resultado os proventos com data-com desde a compra, pagos
        ou a receber (brutos). Marque um ou mais tipos (clique de novo para desmarcar). Peso em
        relação ao que está filtrado. Clique no título de uma coluna para ordenar. Toque no subtotal
        de um tipo para esconder ou mostrar as posições dele (no Total, todas de uma vez).
      </p>
    </>
  );
}

function GroupRows(props: {
  /** Grand-total row for everything selected. */
  total?: boolean;
  label: string;
  rows: PositionRow[];
  value: number;
  pnl: number;
  pnlPct: number | null;
  income: number;
  cost: number;
  weight: number;
  weightOf: (r: PositionRow) => number;
  /** Number of positions in the group (shown when they are hidden). */
  count?: number;
  /** Set when the group can be folded: whether its positions are hidden. */
  collapsed?: boolean;
  onToggle?: () => void;
}) {
  const foldable = props.onToggle !== undefined;
  return (
    <>
      <tr
        className={[props.total ? "sub total" : "sub", foldable ? "foldable" : ""].join(" ").trim()}
        onClick={props.onToggle}
      >
        <td colSpan={5} className="group-label">
          <span className="sticky-label">
            {foldable ? (
              <button
                type="button"
                className="fold"
                aria-expanded={!props.collapsed}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggle!();
                }}
              >
                <span aria-hidden="true" className="fold-mark">
                  {props.collapsed ? "▸" : "▾"}
                </span>
                {props.label}
                {props.collapsed && props.count ? (
                  <span className="fold-count">
                    {props.count} {props.count === 1 ? "ativo" : "ativos"}
                  </span>
                ) : null}
              </button>
            ) : (
              props.label
            )}
          </span>
        </td>
        <td data-label={COLUMNS[5].label} className="n">
          {formatBRL(props.value)}
        </td>
        <td data-label={COLUMNS[6].label} className={`n ${sign(props.pnl)}`}>
          {formatSignedBRL(props.pnl)}
        </td>
        <td data-label={COLUMNS[7].label} className={`n ${sign(props.pnlPct)}`}>
          {props.pnlPct !== null ? formatSignedPct(props.pnlPct) : "—"}
        </td>
        <td data-label={COLUMNS[8].label} className="n">
          {props.income > 0 ? formatBRL(props.income) : "—"}
        </td>
        <td data-label={COLUMNS[9].label} className={`n ${sign(props.pnl + props.income)}`}>
          {formatSignedBRL(props.pnl + props.income)}
        </td>
        <td data-label={COLUMNS[10].label} className={`n ${sign(props.pnl + props.income)}`}>
          {props.cost > 0 ? formatSignedPct((props.pnl + props.income) / props.cost) : "—"}
        </td>
        <td data-label={COLUMNS[11].label} className="n">
          {formatPct(props.weight)}
        </td>
      </tr>
      {props.rows.map((r) => (
        <tr key={`${r.account}-${r.ticker}`}>
          <td data-label={COLUMNS[0].label}>
            <Link href={`/ativo/${r.ticker}`}>{r.ticker}</Link>
          </td>
          <td data-label={COLUMNS[1].label} className="n">
            {formatQty(r.quantity)}
          </td>
          <td data-label={COLUMNS[2].label} className="n">
            {formatBRL(r.avgCost)}
          </td>
          <td data-label={COLUMNS[3].label} className="n">
            {r.close !== null ? formatBRL(r.close) : "—"}
            {r.stalePrice && r.priceDate ? (
              <span className="muted"> ({formatDate(r.priceDate)})</span>
            ) : null}
          </td>
          <td data-label={COLUMNS[4].label} className={`n ${sign(r.dayChangePct)}`}>
            {r.dayChangePct !== null ? formatSignedPct(r.dayChangePct) : "—"}
          </td>
          <td data-label={COLUMNS[5].label} className="n">
            {formatBRL(r.marketValue)}
          </td>
          <td data-label={COLUMNS[6].label} className={`n ${sign(r.pnl)}`}>
            {r.pnl !== null ? formatSignedBRL(r.pnl) : "—"}
          </td>
          <td data-label={COLUMNS[7].label} className={`n ${sign(r.pnlPct)}`}>
            {r.pnlPct !== null ? formatSignedPct(r.pnlPct) : "—"}
          </td>
          <td data-label={COLUMNS[8].label} className="n">
            {r.incomeReceived > 0 ? formatBRL(r.incomeReceived) : "—"}
          </td>
          <td data-label={COLUMNS[9].label} className={`n ${sign(totalReturn(r))}`}>
            {totalReturn(r) !== null ? formatSignedBRL(totalReturn(r)!) : "—"}
          </td>
          <td data-label={COLUMNS[10].label} className={`n ${sign(totalReturnPct(r))}`}>
            {totalReturnPct(r) !== null ? formatSignedPct(totalReturnPct(r)!) : "—"}
          </td>
          <td data-label={COLUMNS[11].label} className="n">
            {formatPct(props.weightOf(r))}
          </td>
        </tr>
      ))}
    </>
  );
}

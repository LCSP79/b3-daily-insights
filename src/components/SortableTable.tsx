"use client";

import { useMemo, useState, type ReactNode } from "react";
import { MobileSort } from "./MobileSort";

export interface SortColumn {
  label: ReactNode;
  numeric?: boolean;
  /** First click sorts descending (amounts, yields). */
  desc?: boolean;
  title?: string;
}

export interface SortRow {
  key: string;
  /** One sort value per column; null always goes last. */
  sort: (number | string | null)[];
  cells: ReactNode[];
  className?: string;
}

interface Props {
  columns: SortColumn[];
  rows: SortRow[];
  /** Rows kept at the top/bottom whatever the sort (totals, cash). */
  pinnedTop?: SortRow[];
  pinnedBottom?: SortRow[];
  className?: string;
  /** Initial order (column index, 1 = ascending); rows as given when absent. */
  defaultSort?: { col: number; dir: 1 | -1 };
}

/** A table whose columns sort on click (again to reverse). Rows render as given. */
export function SortableTable({
  columns,
  rows,
  pinnedTop = [],
  pinnedBottom = [],
  className,
  defaultSort,
}: Props) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(defaultSort ?? null);

  const sorted = useMemo(() => {
    if (!sort) return rows;
    return [...rows].sort((a, b) => {
      const x = a.sort[sort.col] ?? null;
      const y = b.sort[sort.col] ?? null;
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      const c = typeof x === "string" ? x.localeCompare(String(y), "pt-BR") : x - (y as number);
      return c * sort.dir;
    });
  }, [rows, sort]);

  const toggle = (i: number) =>
    setSort((s) =>
      s?.col === i
        ? { col: i, dir: s.dir === 1 ? -1 : 1 }
        : { col: i, dir: columns[i]!.desc ? -1 : 1 },
    );

  const render = (r: SortRow) => (
    <tr key={r.key} className={r.className}>
      {r.cells.map((c, i) => (
        <td
          key={i}
          className={columns[i]?.numeric ? "n" : undefined}
          data-label={
            typeof columns[i]?.label === "string" ? (columns[i]!.label as string) : undefined
          }
        >
          {c}
        </td>
      ))}
    </tr>
  );

  const labels = columns.map((c, i) => ({
    value: String(i),
    label: typeof c.label === "string" ? c.label : `Coluna ${i + 1}`,
  }));
  return (
    <div className="scroll-x">
      {rows.length > 1 ? (
        <MobileSort
          options={[{ value: "", label: "Ordem original" }, ...labels]}
          value={sort ? String(sort.col) : ""}
          dir={sort?.dir ?? 1}
          onChange={(v, dir) => setSort(v === "" ? null : { col: Number(v), dir })}
        />
      ) : null}
      <table className={`num sortable cards ${className ?? ""}`}>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th
                key={i}
                className={c.numeric ? "n" : undefined}
                title={c.title}
                aria-sort={sort?.col === i ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
              >
                <button type="button" onClick={() => toggle(i)}>
                  {c.label}
                  <span aria-hidden="true" className="sort-mark">
                    {sort?.col === i ? (sort.dir === 1 ? "▲" : "▼") : ""}
                  </span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pinnedTop.map(render)}
          {sorted.map(render)}
          {pinnedBottom.map(render)}
        </tbody>
      </table>
    </div>
  );
}

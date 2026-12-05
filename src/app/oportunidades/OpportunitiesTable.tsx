"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { classLabel, formatBRL, formatSignedPct, formatPct } from "@/core/format";

export interface OpportunityRow {
  ticker: string;
  /** Short name from B3 (e.g. "PETROBRAS"). */
  name: string;
  kind: string;
  close: number;
  /** Position in the screen's own ranking (1 = best). */
  rank: number;
  held: boolean;
  return3m: number | null;
  return6m: number | null;
  returnYtd: number | null;
  return12m: number | null;
  dividendYield12m: number | null;
  avgVolume20d: number | null;
}

type Key = Exclude<keyof OpportunityRow, "held">;

const COLUMNS: { key: Key; label: string; numeric: boolean; title?: string }[] = [
  { key: "rank", label: "#", numeric: true, title: "Ordem do filtro" },
  { key: "ticker", label: "Ativo", numeric: false },
  { key: "name", label: "Empresa", numeric: false },
  { key: "kind", label: "Tipo", numeric: false },
  { key: "close", label: "Preço", numeric: true },
  { key: "return3m", label: "3 meses", numeric: true },
  { key: "return6m", label: "6 meses", numeric: true },
  { key: "returnYtd", label: "No ano", numeric: true },
  { key: "return12m", label: "12 meses", numeric: true },
  {
    key: "dividendYield12m",
    label: "DY 12m",
    numeric: true,
    title: "Proventos de 12 meses ÷ preço",
  },
  {
    key: "avgVolume20d",
    label: "Volume/dia",
    numeric: true,
    title: "Média dos últimos 20 pregões",
  },
];

const mi = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const volume = (v: number) =>
  v >= 1e9 ? `R$ ${mi.format(v / 1e9)} bi` : `R$ ${mi.format(v / 1e6)} mi`;
const sign = (v: number | null) => (v === null || v === 0 ? "" : v > 0 ? "up" : "down");

function cell(row: OpportunityRow, key: Key) {
  const v = row[key];
  switch (key) {
    case "ticker":
      return (
        <>
          <Link href={`/ativo/${row.ticker}`}>{row.ticker}</Link>
          {row.held ? <span className="muted"> · na carteira</span> : null}
        </>
      );
    case "name":
      return row.name || "—";
    case "kind":
      return classLabel(row.kind);
    case "close":
      return formatBRL(row.close);
    case "rank":
      return row.rank;
    case "dividendYield12m":
      return v === null ? "—" : formatPct(v as number);
    case "avgVolume20d":
      return v === null ? "—" : volume(v as number);
    default:
      return v === null ? (
        "—"
      ) : (
        <span className={sign(v as number)}>{formatSignedPct(v as number)}</span>
      );
  }
}

/** Opportunities with every indicator; click a header to sort. */
export function OpportunitiesTable({ rows }: { rows: OpportunityRow[] }) {
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>({ key: "rank", dir: 1 });

  const sorted = useMemo(() => {
    const out = [...rows];
    out.sort((a, b) => {
      const x = a[sort.key];
      const y = b[sort.key];
      // Missing values always go last, whatever the direction.
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      const c = typeof x === "string" ? x.localeCompare(String(y)) : (x as number) - (y as number);
      return c * sort.dir;
    });
    return out;
  }, [rows, sort]);

  // First click: returns ascending (biggest falls first), DY and volume
  // descending, ranking and text ascending. A second click flips it.
  const FIRST_DESC: Key[] = ["dividendYield12m", "avgVolume20d"];
  function toggle(key: Key) {
    setSort((s) =>
      s.key === key
        ? { key, dir: s.dir === 1 ? -1 : 1 }
        : { key, dir: FIRST_DESC.includes(key) ? -1 : 1 },
    );
  }

  return (
    <div className="scroll-x">
      <table className="num sortable">
        <thead>
          <tr>
            {COLUMNS.map((c) => (
              <th
                key={c.key}
                className={c.numeric ? "n" : undefined}
                aria-sort={
                  sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"
                }
                title={c.title}
              >
                <button type="button" onClick={() => toggle(c.key)}>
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
          {sorted.map((r) => (
            <tr key={r.ticker}>
              {COLUMNS.map((c) => (
                <td key={c.key} className={c.numeric ? "n" : undefined}>
                  {cell(r, c.key)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

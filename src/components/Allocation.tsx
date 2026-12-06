import { formatBRL, formatPct } from "@/core/format";
import { SortableTable } from "./SortableTable";
import type { AllocationKey } from "@/server/portfolio";

/** Fixed color per class: color follows the entity, never its rank. */
export const ALLOCATION_COLORS: Record<AllocationKey, { color: string; darkInk?: boolean }> = {
  fixed_income: { color: "var(--s1)" },
  stock: { color: "var(--s2)" },
  fii: { color: "var(--s3)" },
  etf: { color: "var(--s4)", darkInk: true },
  crypto: { color: "var(--s5)" },
  cash: { color: "var(--s7)" },
  receivable: { color: "var(--s6)" },
};

interface Part {
  key: AllocationKey;
  label: string;
  value: number;
  weight: number;
}

/** Tall segmented bar: one whole split into parts, with legend and table. */
export function Allocation({ parts }: { parts: Part[] }) {
  return (
    <>
      {/* Shares print inside a block only where they fit; the table has them all. */}
      <div
        className="segbar"
        role="img"
        aria-label={parts.map((p) => `${p.label} ${formatPct(p.weight)}`).join(", ")}
      >
        {parts.map((p) => (
          <div
            key={p.key}
            className={ALLOCATION_COLORS[p.key].darkInk ? "dark-ink" : undefined}
            style={{ flexGrow: p.weight, flexBasis: 0, background: ALLOCATION_COLORS[p.key].color }}
            title={`${p.label}: ${formatBRL(p.value)} (${formatPct(p.weight)})`}
          >
            {p.weight >= 0.15 ? formatPct(p.weight) : ""}
          </div>
        ))}
      </div>
      <ul className="legend">
        {parts.map((p) => (
          <li key={p.key}>
            <span
              className="key-box"
              style={{ ["--k" as string]: ALLOCATION_COLORS[p.key].color }}
            />
            {p.label}
          </li>
        ))}
      </ul>
      <SortableTable
        columns={[
          { label: "Classe" },
          { label: "Valor", numeric: true, desc: true },
          { label: "Peso", numeric: true, desc: true },
        ]}
        rows={parts.map((p) => ({
          key: p.key,
          sort: [p.label, p.value, p.weight],
          cells: [p.label, formatBRL(p.value), formatPct(p.weight)],
        }))}
      />
    </>
  );
}

"use client";

import { useState } from "react";
import { StackedColumns } from "@/components/StackedColumns";

export interface YearPoint {
  year: string;
  contributed: number;
  value: number;
}

interface Props {
  scenarios: { id: string; label: string; points: YearPoint[] }[];
  labelled: string[];
}

/** Scenario switch above one chart: aportes vs juros, year by year. */
export function ProjectionChart({ scenarios, labelled }: Props) {
  const [id, setId] = useState(scenarios[0]!.id);
  const s = scenarios.find((x) => x.id === id) ?? scenarios[0]!;
  return (
    <>
      {scenarios.length > 1 ? (
        <div className="toggle" role="group" aria-label="Cenário">
          {scenarios.map((x) => (
            <button key={x.id} type="button" aria-pressed={x.id === id} onClick={() => setId(x.id)}>
              {x.label}
            </button>
          ))}
        </div>
      ) : null}
      <StackedColumns
        title={`Projeção do patrimônio até 2040, ${s.label}: aportes e juros acumulados`}
        x={s.points.map((p) => p.year)}
        parts={[
          { id: "aportes", label: "Aportes acumulados", color: "var(--s1)" },
          { id: "juros", label: "Juros acumulados", color: "var(--s2)" },
        ]}
        values={s.points.map((p) => [p.contributed, Math.max(0, p.value - p.contributed)])}
        labelled={labelled}
      />
    </>
  );
}

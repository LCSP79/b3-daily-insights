"use client";

import { useEffect, useId, useRef, useState } from "react";
import { formatBRL } from "@/core/format";
import { axisBRL, niceTicks } from "./chart-utils";

export interface StackPart {
  id: string;
  label: string;
  color: string;
}

interface Props {
  /** Column labels, e.g. years. */
  x: string[];
  parts: StackPart[];
  /** values[col][part], all ≥ 0, stacked bottom-up in parts order. */
  values: number[][];
  /** Columns whose total is printed on the cap. */
  labelled?: string[];
  height?: number;
  title: string;
}

const M = { top: 20, right: 8, bottom: 26, left: 64 };

export function StackedColumns({ x, parts, values, labelled = [], height = 300, title }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(280, Math.floor(e!.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const totals = values.map((col) => col.reduce((s, v) => s + v, 0));
  const ticks = niceTicks(0, Math.max(...totals, 1));
  const top = ticks.at(-1)!;
  const iw = width - M.left - M.right;
  const ih = height - M.top - M.bottom;
  const band = iw / x.length;
  const bw = Math.min(24, band * 0.7);
  const py = (v: number) => M.top + ih - (v / top) * ih;
  const step = Math.max(1, Math.ceil(x.length / Math.max(2, Math.floor(iw / 44))));

  const tipX = hover === null ? 0 : M.left + band * hover + band / 2;
  const flip = tipX > width * 0.6;

  return (
    <div className="chart" ref={wrap}>
      <ul className="legend">
        {parts.map((p) => (
          <li key={p.id}>
            <span className="key-box" style={{ ["--k" as string]: p.color }} />
            {p.label}
          </li>
        ))}
      </ul>
      <svg
        width={width}
        height={height}
        role="img"
        aria-labelledby={titleId}
        tabIndex={0}
        onPointerLeave={() => setHover(null)}
        onBlur={() => setHover(null)}
        onFocus={() => setHover(x.length - 1)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const cur = hover ?? x.length - 1;
          setHover(Math.min(x.length - 1, Math.max(0, cur + (e.key === "ArrowRight" ? 1 : -1))));
        }}
      >
        <title id={titleId}>{title}</title>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.left} x2={width - M.right} y1={py(t)} y2={py(t)} stroke="var(--viz-grid)" />
            <text x={M.left - 8} y={py(t)} textAnchor="end" dominantBaseline="middle">
              {axisBRL(t)}
            </text>
          </g>
        ))}
        {x.map((label, i) => {
          const cx = M.left + band * i + band / 2;
          let acc = 0;
          const last = values[i]!.reduce((k, v, j) => (v > 0 ? j : k), -1);
          return (
            <g
              key={label}
              onPointerEnter={() => setHover(i)}
              onPointerDown={() => setHover(i)}
              opacity={hover === null || hover === i ? 1 : 0.55}
            >
              <rect x={M.left + band * i} y={M.top} width={band} height={ih} fill="transparent" />
              {values[i]!.map((v, j) => {
                if (v <= 0) return null;
                const y0 = py(acc);
                acc += v;
                const y1 = py(acc);
                // 2px surface gap between stacked segments.
                const h = Math.max(0, y0 - y1 - (j < last ? 2 : 0));
                const r = j === last ? Math.min(4, h) : 0;
                const xL = cx - bw / 2;
                const d =
                  r > 0
                    ? `M${xL},${y1 + h}V${y1 + r}Q${xL},${y1} ${xL + r},${y1}H${xL + bw - r}Q${xL + bw},${y1} ${xL + bw},${y1 + r}V${y1 + h}Z`
                    : `M${xL},${y1 + h}V${y1}H${xL + bw}V${y1 + h}Z`;
                return <path key={parts[j]!.id} d={d} fill={parts[j]!.color} />;
              })}
              {/* Cap labels only where columns are wide enough; the table below has every value. */}
              {labelled.includes(label) && (band >= 56 || i === x.length - 1) ? (
                <text
                  x={i === x.length - 1 ? cx + bw / 2 : cx}
                  y={py(totals[i]!) - 6}
                  textAnchor={i === x.length - 1 ? "end" : "middle"}
                  style={{ fill: "var(--viz-ink)" }}
                >
                  {axisBRL(totals[i]!)}
                </text>
              ) : null}
              {(x.length - 1 - i) % step === 0 ? (
                <text x={cx} y={height - 8} textAnchor="middle">
                  {label}
                </text>
              ) : null}
            </g>
          );
        })}
        <line x1={M.left} x2={width - M.right} y1={py(0)} y2={py(0)} stroke="var(--viz-axis)" />
      </svg>
      {hover !== null ? (
        <div
          className="tooltip"
          style={{
            top: 36,
            left: flip ? undefined : tipX + 16,
            right: flip ? width - tipX + 16 : undefined,
          }}
          aria-live="polite"
        >
          <div className="t-head">{x[hover]}</div>
          <div className="t-row">
            <span />
            <strong>{formatBRL(totals[hover]!)}</strong>
            <span>Total</span>
          </div>
          {parts.map((p, j) => (
            <div className="t-row" key={p.id}>
              <span className="key-box" style={{ ["--k" as string]: p.color }} />
              <strong>{formatBRL(values[hover]![j]!)}</strong>
              <span>{p.label}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

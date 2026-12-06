"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { formatBRL, formatDate } from "@/core/format";
import { axisBRL, monthLabel, niceTicks } from "./chart-utils";

export interface LineSeries {
  id: string;
  label: string;
  /** CSS color, normally a palette slot variable such as "var(--s1)". */
  color: string;
  /** One value per x position; null leaves a gap. */
  values: (number | null)[];
  /** Light wash under the line (single-series charts only). */
  area?: boolean;
}

export interface Marker {
  index: number;
  seriesId: string;
  label: string;
}

export interface RefLine {
  value: number;
  label: string;
}

interface Props {
  /** X positions: YYYY-MM (months) or YYYY-MM-DD (days). */
  x: string[];
  series: LineSeries[];
  markers?: Marker[];
  refLines?: RefLine[];
  height?: number;
  /** Accessible name of the chart. */
  title: string;
  /** Show the legend (charts with two or more series). */
  legend?: boolean;
}

const M = { top: 12, right: 16, bottom: 26, left: 64 };

const xText = (x: string) => (x.length === 7 ? monthLabel(x) : formatDate(x));

export function LineChart({
  x,
  series,
  markers = [],
  refLines = [],
  height = 280,
  title,
  legend,
}: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  const [tipW, setTipW] = useState(180);
  const tip = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const showLegend =
    Boolean(legend) && (series.length > 1 || markers.length > 0 || refLines.length > 0);

  useLayoutEffect(() => {
    if (tip.current) setTipW(tip.current.offsetWidth);
  }, [hover]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(280, Math.floor(e!.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    const all = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
    for (const r of refLines) all.push(r.value);
    const min = all.length ? Math.min(...all) : 0;
    const max = all.length ? Math.max(...all) : 1;
    const pad = (max - min) * 0.05 || Math.abs(max) * 0.05 || 1;
    const lo = min >= 0 && min < max * 0.3 ? 0 : min - pad;
    const ticks = niceTicks(lo, max + pad);
    const y0 = ticks[0]!;
    const y1 = ticks.at(-1)!;
    const iw = width - M.left - M.right;
    const ih = height - M.top - M.bottom;
    const n = x.length;
    const px = (i: number) => M.left + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
    const py = (v: number) => M.top + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
    return { ticks, px, py, iw, ih };
  }, [series, refLines, width, height, x.length]);

  const paths = series.map((s) => {
    let d = "";
    let pen = false;
    s.values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${geo.px(i).toFixed(1)},${geo.py(v).toFixed(1)}`;
      pen = true;
    });
    let area = "";
    if (s.area) {
      const idx = s.values.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0);
      if (idx.length > 1) {
        const base = geo.py(geo.ticks[0]!);
        area = `${d}L${geo.px(idx.at(-1)!).toFixed(1)},${base}L${geo.px(idx[0]!).toFixed(1)},${base}Z`;
      }
    }
    return { s, d, area };
  });

  // About one x label per 90px, always including the last point.
  const step = Math.max(1, Math.ceil(x.length / Math.max(2, Math.floor(geo.iw / 90))));
  const xTicks = x.map((_, i) => i).filter((i) => (x.length - 1 - i) % step === 0);

  function pick(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const rel = e.clientX - rect.left - M.left;
    const i = Math.round((rel / geo.iw) * (x.length - 1));
    setHover(Math.min(x.length - 1, Math.max(0, i)));
  }

  function onKey(e: KeyboardEvent<SVGSVGElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const cur = hover ?? x.length - 1;
      setHover(Math.min(x.length - 1, Math.max(0, cur + (e.key === "ArrowRight" ? 1 : -1))));
    } else if (e.key === "Escape") setHover(null);
  }

  // Tooltip beside the crosshair, flipped and clamped to stay inside the chart.
  const cx = hover === null ? 0 : geo.px(hover);
  const preferred = cx + 12 + tipW <= width ? cx + 12 : cx - 12 - tipW;
  const tipLeft = Math.max(0, Math.min(width - tipW, preferred));

  return (
    <div className="chart" ref={wrap}>
      {showLegend ? (
        <ul className="legend">
          {series.map((s) => (
            <li key={s.id}>
              <span className="key-line" style={{ ["--k" as string]: s.color }} />
              {s.label}
            </li>
          ))}
          {markers.length ? (
            <li>
              <span className="key-dot" style={{ ["--k" as string]: series[0]!.color }} />
              Compras
            </li>
          ) : null}
          {refLines.map((r) => (
            <li key={r.label}>
              <span className="key-line" style={{ ["--k" as string]: "var(--viz-ink-2)" }} />
              {r.label}
            </li>
          ))}
        </ul>
      ) : null}
      <svg
        width={width}
        height={height}
        role="img"
        aria-labelledby={titleId}
        tabIndex={0}
        onPointerMove={pick}
        onPointerDown={pick}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setHover(x.length - 1)}
        onBlur={() => setHover(null)}
        onKeyDown={onKey}
      >
        <title id={titleId}>{title}</title>
        {geo.ticks.map((t) => (
          <g key={t}>
            <line
              x1={M.left}
              x2={width - M.right}
              y1={geo.py(t)}
              y2={geo.py(t)}
              stroke="var(--viz-grid)"
              strokeWidth={1}
            />
            <text x={M.left - 8} y={geo.py(t)} textAnchor="end" dominantBaseline="middle">
              {axisBRL(t)}
            </text>
          </g>
        ))}
        <line
          x1={M.left}
          x2={width - M.right}
          y1={geo.py(geo.ticks[0]!)}
          y2={geo.py(geo.ticks[0]!)}
          stroke="var(--viz-axis)"
          strokeWidth={1}
        />
        {xTicks.map((i) => (
          <text
            key={i}
            x={geo.px(i)}
            y={height - 8}
            textAnchor={i === x.length - 1 ? "end" : "middle"}
          >
            {xText(x[i]!)}
          </text>
        ))}
        {refLines.map((r) => (
          <g key={r.label}>
            <line
              x1={M.left}
              x2={width - M.right}
              y1={geo.py(r.value)}
              y2={geo.py(r.value)}
              stroke="var(--viz-ink-2)"
              strokeWidth={1}
            />
          </g>
        ))}
        {paths.map(({ s, area }) =>
          area ? <path key={`${s.id}-a`} d={area} fill={s.color} opacity={0.1} /> : null,
        )}
        {paths.map(({ s, d }) => (
          <path
            key={s.id}
            d={d}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {markers.map((m) => {
          const s = series.find((z) => z.id === m.seriesId);
          const v = s?.values[m.index];
          if (!s || v === null || v === undefined) return null;
          return (
            <circle
              key={`${m.index}-${m.label}`}
              cx={geo.px(m.index)}
              cy={geo.py(v)}
              r={4}
              fill={s.color}
              stroke="var(--viz-surface)"
              strokeWidth={2}
            />
          );
        })}
        {hover !== null ? (
          <g>
            <line
              x1={geo.px(hover)}
              x2={geo.px(hover)}
              y1={M.top}
              y2={geo.py(geo.ticks[0]!)}
              stroke="var(--viz-axis)"
              strokeWidth={1}
            />
            {series.map((s) => {
              const v = s.values[hover];
              return v === null || v === undefined ? null : (
                <circle
                  key={s.id}
                  cx={geo.px(hover)}
                  cy={geo.py(v)}
                  r={4}
                  fill={s.color}
                  stroke="var(--viz-surface)"
                  strokeWidth={2}
                />
              );
            })}
          </g>
        ) : null}
      </svg>
      {hover !== null ? (
        <div
          className="tooltip"
          style={{
            top: 36,
            left: tipLeft,
          }}
          ref={tip}
          aria-live="polite"
        >
          <div className="t-head">{xText(x[hover]!)}</div>
          {series.map((s) => {
            const v = s.values[hover];
            return (
              <div className="t-row" key={s.id}>
                <span className="key-line" style={{ ["--k" as string]: s.color }} />
                <strong>{v === null || v === undefined ? "—" : formatBRL(v)}</strong>
                <span>{s.label}</span>
              </div>
            );
          })}
          {markers
            .filter((m) => m.index === hover)
            .map((m) => (
              <div className="t-row" key={m.label}>
                <span className="key-dot" style={{ ["--k" as string]: series[0]!.color }} />
                <span />
                <span>{m.label}</span>
              </div>
            ))}
        </div>
      ) : null}
    </div>
  );
}

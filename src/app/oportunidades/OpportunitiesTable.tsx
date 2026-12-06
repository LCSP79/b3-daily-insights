"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { MobileSort } from "@/components/MobileSort";
import { AssetCard } from "@/components/AssetCard";
import { classLabel, formatBRL, formatSignedBRL, formatSignedPct } from "@/core/format";
import { issuerCode } from "@/core/corporate-events";
import type { Benchmarks } from "@/core/dip";
import {
  buildColumns,
  QUALITY_RULES,
  redMultiples,
  rulePasses,
  type Column,
  type OpportunityRow,
} from "./columns";

export type { OpportunityRow } from "./columns";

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

/** Rules the owner switched off in this table (remembered in this browser). */
function parseOff(raw: string): string[] {
  try {
    return strings(JSON.parse(raw));
  } catch {
    return [];
  }
}

function writeOff(key: string, off: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(off));
  } catch {
    memoryHidden.set(key, JSON.stringify(off));
  }
  window.dispatchEvent(new Event(HIDDEN_EVENT));
}

/** Companies the owner hid from the buy lists (both tables, this browser). */
const HIDDEN_COMPANIES_KEY = "oportunidades:empresas-ocultas";

/** Liquidity is applied before the analysis: switching it off would add nothing. */
const NO_ROWS: OpportunityRow[] = [];
const NO_RULES: { id: string; label: string }[] = [];
const FIXED_RULES = new Set(["liquidity-stock", "liquidity-fii"]);

/**
 * The buy list again with only the rules still switched on: every asset
 * analysed today that passes them, ordered by the same score.
 */
function customList(pool: OpportunityRow[], on: string[]) {
  const passes = (r: OpportunityRow) => on.every((id) => rulePasses(r, id));
  const hits = pool
    .filter(passes)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .map((r, i) => ({ ...r, rank: i + 1 }));
  const inList = new Set(hits.map((r) => r.ticker));
  const held = pool
    .filter((r) => !inList.has(r.ticker) && (r.held || Boolean(r.position)))
    .map((r) => ({ ...r, rank: null }))
    .sort((a, b) => a.ticker.localeCompare(b.ticker));
  return { hits, held };
}

/**
 * Opportunities, then holdings outside the list; each part sorts on its own.
 * Filter by asset type and choose the columns (remembered in this browser).
 */
export function OpportunitiesTable({
  hits: listHits,
  held: listHeld,
  others = NO_ROWS,
  rules = NO_RULES,
  dyYears,
  storageKey,
  defaultHidden = [],
  benchmarks,
  mode = "screen",
  withPositions = false,
}: {
  hits: OpportunityRow[];
  held: OpportunityRow[];
  /** The rest analysed today, for the list with rules switched off. */
  others?: OpportunityRow[];
  /** The buy rules of this table's assets, for the rule filter. */
  rules?: { id: string; label: string }[];
  dyYears: number[];
  /** Where this table's column choice is remembered. */
  storageKey: string;
  /** Columns hidden until the owner chooses otherwise. */
  defaultHidden?: string[];
  /** Sector and market medians for the multiples and health figures (stocks). */
  benchmarks?: Benchmarks;
  /**
   * "holdings": the Painel's stocks, one list with the owner's position
   * (row.holding) in front of the analysis; no list filters.
   */
  mode?: "screen" | "holdings";
  /** Screen mode: the owner's position columns at the end (rows with `holding`). */
  withPositions?: boolean;
}) {
  const holdings = mode === "holdings";
  const COLUMNS = useMemo(
    () =>
      buildColumns(dyYears, benchmarks, {
        holdings: holdings || withPositions,
        holdingsAtEnd: !holdings && withPositions,
      }),
    [dyYears, benchmarks, holdings, withPositions],
  );
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>(
    holdings ? { key: "pos_value", dir: -1 } : { key: "rank", dir: 1 },
  );
  const [kinds, setKinds] = useState<string[]>([]);
  // Quick filters: price under the Bazin ceiling; minimum years with proventos (of 5).
  const [underBazin, setUnderBazin] = useState(false);
  const [minPaid, setMinPaid] = useState(0);
  // Minimum health rules passed (of 5).
  const [minHealth, setMinHealth] = useState(0);
  // Leave out rows with a red dot in any multiple (worse than sector and market).
  const [noRedMultiples, setNoRedMultiples] = useState(false);
  // Which rows: everything, only the buy list, or only what the owner holds.
  const [show, setShow] = useState<"all" | "held" | "notHeld">("all");
  const fallback = JSON.stringify({ hidden: defaultHidden, order: [] });
  const raw = useSyncExternalStore(
    subscribeHidden,
    () => (hasSaved(storageKey) ? readHidden(storageKey) : fallback),
    () => fallback,
  );
  const layout = parseLayout(raw);
  // Rules switched on (remembered in this browser). The default is the buy
  // rules the owner approved; the "Qualidade na queda" criteria start off.
  const onKey = `${storageKey}:regras-ligadas`;
  const defaultOn = useMemo(
    () => rules.filter((r) => !r.id.startsWith("q-") && !FIXED_RULES.has(r.id)).map((r) => r.id),
    [rules],
  );
  const qualityOn = useMemo(
    () => QUALITY_RULES.map((r) => r.id).filter((id) => rules.some((r) => r.id === id)),
    [rules],
  );
  const onRaw = useSyncExternalStore(
    subscribeHidden,
    () => (hasSaved(onKey) ? readHidden(onKey) : ""),
    () => "",
  );
  const {
    on,
    hits: allHits,
    held: allHeld,
  } = useMemo(() => {
    const ids =
      onRaw === ""
        ? defaultOn
        : parseOff(onRaw).filter((id) => rules.some((r) => r.id === id) && !FIXED_RULES.has(id));
    const same = ids.length === defaultOn.length && ids.every((id) => defaultOn.includes(id));
    return same || holdings
      ? { on: ids, hits: listHits, held: listHeld }
      : { on: ids, ...customList([...listHits, ...listHeld, ...others], ids) };
  }, [onRaw, rules, defaultOn, listHits, listHeld, others, holdings]);
  const isDefault = on.length === defaultOn.length && on.every((id) => defaultOn.includes(id));
  const isQuality = on.length === qualityOn.length && on.every((id) => qualityOn.includes(id));
  const preset = isDefault
    ? "Comprar na queda"
    : isQuality && qualityOn.length
      ? "Qualidade na queda"
      : on.length === 0
        ? "Sem regras"
        : "Personalizado";
  const hiddenRaw = useSyncExternalStore(
    subscribeHidden,
    () => (hasSaved(HIDDEN_COMPANIES_KEY) ? readHidden(HIDDEN_COMPANIES_KEY) : "[]"),
    () => "[]",
  );
  const hiddenCompanies = useMemo(() => parseOff(hiddenRaw), [hiddenRaw]);
  const hideCompany = (ticker: string) =>
    writeOff(HIDDEN_COMPANIES_KEY, [...new Set([...hiddenCompanies, issuerCode(ticker)])]);
  const showCompany = (code: string) =>
    writeOff(
      HIDDEN_COMPANIES_KEY,
      hiddenCompanies.filter((c) => c !== code),
    );
  const toggleRule = (id: string) =>
    writeOff(onKey, on.includes(id) ? on.filter((k) => k !== id) : [...on, id]);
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
  // Hidden companies leave the buy list (the rest move up); one the owner
  // holds goes to the holdings part instead of disappearing.
  const { listed, heldAll, hiddenHere } = useMemo(() => {
    if (holdings) return { listed: allHits, heldAll: allHeld, hiddenHere: NO_ROWS };
    const out = (r: OpportunityRow) => hiddenCompanies.includes(issuerCode(r.ticker));
    const gone = allHits.filter(out);
    return {
      listed: allHits.filter((r) => !out(r)).map((r, i) => ({ ...r, rank: i + 1 })),
      heldAll: [
        ...allHeld,
        ...gone.filter((r) => r.held || Boolean(r.position)).map((r) => ({ ...r, rank: null })),
      ],
      hiddenHere: gone,
    };
  }, [allHits, allHeld, hiddenCompanies, holdings]);
  const keep = useMemo(
    () => (r: OpportunityRow) =>
      (kinds.length === 0 || kinds.includes(r.kind)) &&
      (!underBazin || (r.bazinCeiling !== null && r.close > 0 && r.bazinCeiling > r.close)) &&
      (minPaid === 0 || (r.regularity?.of === 5 && r.regularity.count >= minPaid)) &&
      (minHealth === 0 || (r.health !== null && r.health.passed >= minHealth)) &&
      (!noRedMultiples || redMultiples(r, benchmarks) === 0),
    [kinds, underBazin, minPaid, minHealth, noRedMultiples, benchmarks],
  );
  const hits = useMemo(
    () =>
      listed.filter(
        (r) => keep(r) && (show === "all" || (show === "held") === (r.held || Boolean(r.position))),
      ),
    [listed, keep, show],
  );
  const held = useMemo(
    () => (show === "notHeld" ? [] : heldAll.filter(keep)),
    [heldAll, keep, show],
  );
  const hasBazin = [...listed, ...heldAll].some((r) => r.bazinCeiling !== null);
  const hasYears = [...listed, ...heldAll].some((r) => r.regularity?.of === 5);
  const hasHealth = [...listed, ...heldAll].some((r) => r.health !== null);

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
        {!holdings ? (
          <div className="toggle" role="group" aria-label="Carteira">
            {(
              [
                ["all", "Todas"],
                ["held", "Na carteira"],
                ["notHeld", "Fora da carteira"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>
                {label}
              </button>
            ))}
          </div>
        ) : null}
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
        {hasBazin ? (
          <label className="check quick-filter">
            <input
              type="checkbox"
              checked={underBazin}
              onChange={(e) => setUnderBazin(e.target.checked)}
            />{" "}
            Margem p/ teto &gt; 0
          </label>
        ) : null}
        {hasYears ? (
          <label className="quick-filter">
            Regularidade{" "}
            <select value={minPaid} onChange={(e) => setMinPaid(Number(e.target.value))}>
              <option value={0}>qualquer</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}/5 ou mais
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {benchmarks ? (
          <label className="check quick-filter">
            <input
              type="checkbox"
              checked={noRedMultiples}
              onChange={(e) => setNoRedMultiples(e.target.checked)}
            />{" "}
            Sem bolinha vermelha nos múltiplos
          </label>
        ) : null}
        {hasHealth ? (
          <label className="quick-filter">
            Saúde{" "}
            <select value={minHealth} onChange={(e) => setMinHealth(Number(e.target.value))}>
              <option value={0}>qualquer</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}/5 ou mais
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {rules.length && !holdings ? (
          <details className="col-chooser">
            <summary>Filtro de oportunidades: {preset}</summary>
            <div className="col-chooser-panel">
              <div
                className="toggle"
                role="group"
                aria-label="Atalhos"
                style={{ marginBottom: "0.5rem" }}
              >
                <button
                  type="button"
                  aria-pressed={isDefault}
                  onClick={() => writeOff(onKey, defaultOn)}
                >
                  Comprar na queda
                </button>
                {qualityOn.length ? (
                  <button
                    type="button"
                    aria-pressed={isQuality}
                    onClick={() => writeOff(onKey, qualityOn)}
                  >
                    Qualidade na queda
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-pressed={on.length === 0}
                  onClick={() => writeOff(onKey, [])}
                >
                  Sem regras
                </button>
              </div>
              <p className="muted" style={{ margin: "0 0 0.5rem", fontSize: "0.75rem" }}>
                A tabela mostra as ações que passam em todas as regras marcadas. Vale só nesta tela
                e neste navegador; o e-mail e o Painel seguem &quot;Comprar na queda&quot;.
              </p>
              {rules.map((r) => (
                <div key={r.id} className="col-row">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={FIXED_RULES.has(r.id) || on.includes(r.id)}
                      disabled={FIXED_RULES.has(r.id)}
                      onChange={() => toggleRule(r.id)}
                    />{" "}
                    {r.label.replace(/^FIIs: /, "")}
                    {FIXED_RULES.has(r.id) ? " (sempre aplicada)" : ""}
                  </label>
                </div>
              ))}
            </div>
          </details>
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
      {hiddenHere.length ? (
        <p className="custom-rules">
          {hiddenHere.length === 1 ? "1 ativo oculto" : `${hiddenHere.length} ativos ocultos`} da
          lista:{" "}
          {hiddenHere.map((r, i) => (
            <span key={r.ticker}>
              {i ? ", " : ""}
              {r.ticker}{" "}
              <button
                type="button"
                className="link-button"
                onClick={() => showCompany(issuerCode(r.ticker))}
              >
                mostrar
              </button>
            </span>
          ))}
          {hiddenHere.length > 1 ? (
            <>
              {" · "}
              <button
                type="button"
                className="link-button"
                onClick={() =>
                  writeOff(
                    HIDDEN_COMPANIES_KEY,
                    hiddenCompanies.filter(
                      (c) => !hiddenHere.some((r) => issuerCode(r.ticker) === c),
                    ),
                  )
                }
              >
                mostrar todos
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {!holdings && !isDefault ? (
        <p className="custom-rules">
          Filtro {preset === "Personalizado" ? "personalizado" : `"${preset}"`}: {allHits.length}{" "}
          {allHits.length === 1 ? "ação passa" : "ações passam"}
          {on.length ? ` em ${on.length} ${on.length === 1 ? "regra" : "regras"}` : " (sem regras)"}
          .{" "}
          <button type="button" className="link-button" onClick={() => writeOff(onKey, defaultOn)}>
            Voltar a &quot;Comprar na queda&quot;
          </button>
        </p>
      ) : null}
      {holdings && top.length ? <HoldingsSummary rows={top} /> : null}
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
                  {holdings
                    ? "Nenhuma ação na carteira."
                    : show === "held"
                      ? "Nenhuma ação sua está na lista de compra hoje."
                      : `Nenhum ativo passou em todas as regras${kinds.length ? " nesse filtro" : " hoje"}.`}
                </td>
              </tr>
            ) : null}
            {top.map((r) => (
              <Row
                key={r.ticker}
                r={r}
                columns={columns}
                onHide={holdings ? undefined : () => hideCompany(r.ticker)}
              />
            ))}
            {bottom.length ? (
              <tr className="sub">
                <td colSpan={columns.length}>
                  <span className="sticky-label">
                    Na sua carteira, fora do filtro ({bottom.length})
                  </span>
                </td>
              </tr>
            ) : null}
            {bottom.length && top.length ? (
              // The column titles again, so the section reads without scrolling up.
              <tr className="repeat-head" aria-hidden="true">
                {columns.map((c) => (
                  <th key={c.key} className={c.numeric ? "n" : undefined} title={c.title}>
                    {c.label}
                  </th>
                ))}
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
            {holdings
              ? "Nenhuma ação na carteira."
              : `Nenhum ativo passou em todas as regras${kinds.length ? " nesse filtro" : " hoje"}.`}
          </p>
        ) : null}
        {holdings
          ? top.map((r) => (
              <AssetCard
                key={r.ticker}
                r={r}
                columns={columns}
                position={r.holding}
                weightLabel="das ações"
              />
            ))
          : null}
        {(holdings ? NO_ROWS : top).map((r) => (
          <div key={r.ticker} className="hideable">
            <AssetCard
              r={r}
              columns={columns}
              position={r.holding}
              weightLabel={r.kind === "fii" ? "dos seus FIIs" : "das suas ações"}
            />
            <button
              type="button"
              className="link-button hide-company"
              onClick={() => hideCompany(r.ticker)}
            >
              Ocultar {r.ticker} da lista
            </button>
          </div>
        ))}
        {bottom.length ? (
          <h3 className="opp-section">Na sua carteira, fora do filtro ({bottom.length})</h3>
        ) : null}
        {bottom.map((r) => (
          <AssetCard
            key={r.ticker}
            r={r}
            columns={columns}
            position={r.holding}
            weightLabel={r.kind === "fii" ? "dos seus FIIs" : "das suas ações"}
          />
        ))}
      </div>
    </>
  );
}

/** Short-term returns shown as a strip of boxes in the card (the rest stay in the list). */
function Row({
  r,
  columns,
  onHide,
}: {
  r: OpportunityRow;
  columns: Column[];
  /** Hide the company from the buy list (list rows only). */
  onHide?: () => void;
}) {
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
          {onHide && c.key === "ticker" ? (
            <button
              type="button"
              className="hide-row"
              title={`Ocultar ${r.ticker} da lista`}
              aria-label={`Ocultar ${r.ticker} da lista`}
              onClick={onHide}
            >
              ✕
            </button>
          ) : null}
        </td>
      ))}
    </tr>
  );
}

/** Painel: the stocks' total value and result, above the table and the cards. */
function HoldingsSummary({ rows }: { rows: OpportunityRow[] }) {
  const hs = rows.map((r) => r.holding).filter((h) => h !== undefined);
  const value = hs.reduce((s, h) => s + h.marketValue, 0);
  const cost = hs.reduce((s, h) => s + h.costBasis, 0);
  const income = hs.reduce((s, h) => s + h.income, 0);
  const day = hs.reduce((s, h) => s + (h.dayChangeValue ?? 0), 0);
  const pnl = value - cost;
  const cls = (v: number) => (v > 0 ? "up" : v < 0 ? "down" : undefined);
  return (
    <p className="holdings-summary">
      <span>
        <small>Valor</small> {formatBRL(value)}
      </span>
      <span>
        <small>Hoje</small> <b className={cls(day)}>{formatSignedBRL(day)}</b>
      </span>
      <span>
        <small>Vs. preço médio</small>{" "}
        <b className={cls(pnl)}>
          {formatSignedBRL(pnl)} ({cost > 0 ? formatSignedPct(pnl / cost) : "—"})
        </b>
      </span>
      <span>
        <small>C/ proventos</small>{" "}
        <b className={cls(pnl + income)}>
          {formatSignedBRL(pnl + income)} ({cost > 0 ? formatSignedPct((pnl + income) / cost) : "—"}
          )
        </b>
      </span>
    </p>
  );
}

"use client";

import { useMemo, useState } from "react";
import type { Benchmarks } from "@/core/dip";
import { AssetCard } from "@/components/AssetCard";
import { buildColumns, fiiHidden, type OpportunityRow } from "./columns";

/**
 * "Por que não está na lista?": type any ticker the screen examined and see
 * each buy rule passed (✓), failed (✗, with the number) or without data (–),
 * then the same card as the list. Tickers not examined failed the liquidity
 * pre-filter or have no price today.
 */
export function WhyNot({
  rows,
  dyYears,
  benchmarks,
}: {
  rows: OpportunityRow[];
  dyYears: number[];
  benchmarks?: Benchmarks;
}) {
  const [query, setQuery] = useState("");
  const [ticker, setTicker] = useState<string | null>(null);
  const byTicker = useMemo(() => new Map(rows.map((r) => [r.ticker, r])), [rows]);
  const stockColumns = useMemo(() => buildColumns(dyYears, benchmarks), [dyYears, benchmarks]);
  const fiiColumns = useMemo(
    () => stockColumns.filter((c) => !fiiHidden(dyYears).includes(c.key)),
    [stockColumns, dyYears],
  );
  const r = ticker ? byTicker.get(ticker) : undefined;

  return (
    <div className="why-not">
      <form
        className="why-not-form"
        onSubmit={(e) => {
          e.preventDefault();
          setTicker(query.trim().toUpperCase() || null);
        }}
      >
        <label htmlFor="why-ticker">Ticker</label>
        <input
          id="why-ticker"
          list="why-tickers"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ex.: CURY3"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
        />
        <datalist id="why-tickers">
          {rows.map((x) => (
            <option key={x.ticker} value={x.ticker}>
              {x.name}
            </option>
          ))}
        </datalist>
        <button type="submit">Ver</button>
      </form>

      {ticker && !r ? (
        <p className="muted">
          {ticker} não foi analisada hoje: negocia menos que o mínimo de liquidez (R$ 10 milhões por
          dia para ações, R$ 2 milhões para FIIs), não teve cotação no último pregão ou não é ação,
          unit ou FII.
        </p>
      ) : null}

      {r ? (
        <>
          <p className={`why-verdict ${r.rank !== null ? "up" : ""}`}>
            {r.rank !== null
              ? `${r.ticker} está na lista de compra (${r.rank}º).`
              : `${r.ticker} está fora da lista de compra.`}
          </p>
          {r.rules?.length ? (
            <ul className="health-rules why-rules">
              {r.rules.map((h) => (
                <li key={h.label} className={h.ok === null ? "" : h.ok ? "rule-ok" : "rule-no"}>
                  <span aria-hidden="true">{h.ok === null ? "–" : h.ok ? "✓" : "✗"}</span>
                  <span className="sr-only">
                    {h.ok === null ? "sem dados" : h.ok ? "cumpre" : "não cumpre"}:
                  </span>{" "}
                  <span>
                    {h.label}
                    {h.why ? <strong className="why-number"> — {h.why}</strong> : null}
                    {h.ok === null ? <span className="muted"> — sem dados</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="why-card">
            <AssetCard r={r} columns={r.kind === "fii" ? fiiColumns : stockColumns} />
          </div>
        </>
      ) : null}
    </div>
  );
}

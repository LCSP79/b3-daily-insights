import type { TargetSummary } from "@/core/targets";
import { formatBRL, formatSignedPct } from "@/core/format";

const REC_LABEL = { compra: "Compra", neutra: "Neutra", venda: "Venda" } as const;
const br = (d: string) => d.split("-").reverse().join("/");
const site = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};
const tone = (v: number) => (v > 0 ? "up" : v < 0 ? "down" : "");

/** Pages to read more about a stock: Investing (by search) and Preço Justo AI. */
export function ResearchLinks({ ticker, stock = true }: { ticker: string; stock?: boolean }) {
  return (
    <span className="research-links">
      <a
        href={`https://br.investing.com/search/?q=${encodeURIComponent(ticker)}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        Investing ↗
      </a>
      {stock ? (
        <a
          href={`https://precojusto.ai/acao/${ticker.toLowerCase()}#consenso`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Preço Justo ↗
        </a>
      ) : null}
    </span>
  );
}

/**
 * Analysts' target prices found in the news: the median, range and number of
 * houses in one line; house by house (date, recommendation, target, upside
 * and the article) behind a tap.
 */
export function TargetsBlock({
  ticker,
  targets,
  close,
  compact = false,
}: {
  ticker: string;
  targets: TargetSummary | null | undefined;
  close: number | null;
  /** The median is already on the card: the line only opens the list. */
  compact?: boolean;
}) {
  const up = (v: number) => (close && close > 0 ? v / close - 1 : null);
  if (!targets)
    return (
      <div className="targets">
        <p className="targets-line muted">
          Sem preço-alvo nas notícias dos últimos 6 meses. <ResearchLinks ticker={ticker} />
        </p>
      </div>
    );
  const m = up(targets.median);
  return (
    <div className="targets">
      <details>
        <summary className="targets-line">
          {compact ? (
            <span className="targets-label">
              Preço-alvo de {targets.houses.length} {targets.houses.length === 1 ? "casa" : "casas"}
              {targets.houses.length > 1
                ? `: ${formatBRL(targets.low)} a ${formatBRL(targets.high)}`
                : ""}
            </span>
          ) : (
            <>
              <span className="targets-label">Preço-alvo das casas</span>{" "}
              <strong>{formatBRL(targets.median)}</strong>
              {m !== null ? <span className={tone(m)}> ({formatSignedPct(m)})</span> : null}
              <span className="muted">
                {" "}
                · mediana de {targets.houses.length}{" "}
                {targets.houses.length === 1 ? "casa" : "casas"}
                {targets.houses.length > 1
                  ? ` · ${formatBRL(targets.low)} a ${formatBRL(targets.high)}`
                  : ""}
              </span>
            </>
          )}
        </summary>
        <ul className="targets-list">
          {targets.houses.map((h) => {
            const u = up(h.target);
            return (
              <li key={`${h.house}-${h.date}`}>
                <div className="targets-house">
                  <strong>{h.house}</strong>
                  <span className="muted">
                    {h.date ? br(h.date) : ""}
                    {h.recommendation ? ` · ${REC_LABEL[h.recommendation]}` : ""}
                  </span>
                </div>
                <div className="targets-value">
                  {formatBRL(h.target)}
                  {u !== null ? <span className={tone(u)}> {formatSignedPct(u)}</span> : null}
                  <a href={h.url} target="_blank" rel="noopener noreferrer">
                    {site(h.url)} ↗
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
        <p className="muted targets-note">
          Lidos de notícias (pode haver erro de leitura): confira no link. Só o alvo mais recente de
          cada casa nos últimos 6 meses.
        </p>
      </details>
      <p className="targets-links">
        <ResearchLinks ticker={ticker} />
      </p>
    </div>
  );
}

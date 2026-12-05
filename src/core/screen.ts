/**
 * Section 3 of the daily email: "Boas oportunidades de compra".
 *
 * THE OWNER HAS NOT DEFINED THE SCREENING RULES YET. Everything here is a
 * pluggable engine plus a placeholder rule set, and the output is always
 * labelled "regras provisórias" until the owner approves real rules
 * (set `provisional: false` only then).
 */
import { formatPct } from "./format";
import type { AssetKind } from "./cotahist";

export interface Candidate {
  ticker: string;
  kind: AssetKind;
  close: number;
  /** Total return over ~3 months (fraction). */
  return3m?: number;
  /** Total return over 12 months (fraction). */
  return12m?: number;
  /** Cash distributions over 12 months / price (fraction). */
  dividendYield12m?: number;
  /** Average daily traded volume, last 20 sessions (BRL). */
  avgVolume20d?: number;
  /** Years in the last 5 with at least one distribution. */
  yearsPaying?: number;
  priceToBook?: number;
}

export interface ScreenRule {
  id: string;
  /** Short pt-BR description shown in the email. */
  label: string;
  /** null = data missing: candidate is skipped, not failed. */
  test: (c: Candidate) => boolean | null;
}

export interface RuleSet {
  name: string;
  provisional: boolean;
  /** Which asset kinds the screen covers. */
  kinds: readonly AssetKind[];
  rules: readonly ScreenRule[];
  /** Ranking: higher first. */
  score: (c: Candidate) => number;
  maxResults: number;
}

export interface ScreenHit {
  ticker: string;
  kind: AssetKind;
  close: number;
  score: number;
  reasons: string[];
}

export interface ScreenResult {
  ruleSetName: string;
  provisional: boolean;
  ruleLabels: string[];
  hits: ScreenHit[];
  /** Candidates skipped for missing data. */
  skipped: number;
  excludedHeld: number;
}

/** Placeholder rules — NOT the owner's rules. Replace after discussion. */
export const PROVISIONAL_RULES: RuleSet = {
  name: "regras provisórias",
  provisional: true,
  kinds: ["stock", "unit", "fii"],
  rules: [
    {
      id: "liquidity",
      label: "volume médio diário acima de R$ 5 milhões",
      test: (c) => (c.avgVolume20d === undefined ? null : c.avgVolume20d >= 5_000_000),
    },
    {
      id: "fell-3m",
      label: "queda de 15% ou mais em 3 meses",
      test: (c) => (c.return3m === undefined ? null : c.return3m <= -0.15),
    },
    {
      id: "pays-dividends",
      label: "pagou proventos em pelo menos 4 dos últimos 5 anos",
      test: (c) => (c.yearsPaying === undefined ? null : c.yearsPaying >= 4),
    },
  ],
  score: (c) => -(c.return3m ?? 0) + (c.dividendYield12m ?? 0),
  maxResults: 5,
};

export function runScreen(
  candidates: readonly Candidate[],
  ruleSet: RuleSet = PROVISIONAL_RULES,
  options: { excludeTickers?: ReadonlySet<string> } = {},
): ScreenResult {
  const kinds = new Set(ruleSet.kinds);
  let skipped = 0;
  let excludedHeld = 0;
  const hits: ScreenHit[] = [];

  for (const c of candidates) {
    if (!kinds.has(c.kind)) continue;
    if (options.excludeTickers?.has(c.ticker)) {
      excludedHeld++;
      continue;
    }
    const outcomes = ruleSet.rules.map((r) => r.test(c));
    if (outcomes.some((o) => o === null)) {
      skipped++;
      continue;
    }
    if (outcomes.every((o) => o === true)) {
      hits.push({
        ticker: c.ticker,
        kind: c.kind,
        close: c.close,
        score: ruleSet.score(c),
        reasons: describe(c),
      });
    }
  }

  hits.sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker));
  return {
    ruleSetName: ruleSet.name,
    provisional: ruleSet.provisional,
    ruleLabels: ruleSet.rules.map((r) => r.label),
    hits: hits.slice(0, ruleSet.maxResults),
    skipped,
    excludedHeld,
  };
}

function describe(c: Candidate): string[] {
  const out: string[] = [];
  if (c.return3m !== undefined) out.push(`${formatPct(c.return3m)} em 3 meses`);
  if (c.return12m !== undefined) out.push(`${formatPct(c.return12m)} em 12 meses`);
  if (c.dividendYield12m !== undefined) out.push(`DY 12m ${formatPct(c.dividendYield12m)}`);
  if (c.priceToBook !== undefined) out.push(`P/VP ${c.priceToBook.toFixed(2).replace(".", ",")}`);
  return out;
}

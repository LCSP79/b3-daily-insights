/**
 * Section 2 of the daily email: "Insights da carteira".
 * Rule-based insights about current positions only. Each rule is a pure
 * function of the day's position report plus optional market context.
 * Text is in Brazilian Portuguese; it describes facts and never tells the
 * owner to buy or sell.
 */
import type { DailyPosition } from "./report";
import { previousTradingDay } from "./calendar";
import { classLabel, formatBRL, formatDate, formatPct } from "./format";

export type Severity = "info" | "attention";

export interface Insight {
  id: string;
  rule: string;
  ticker?: string;
  severity: Severity;
  text: string;
  /** For sorting: bigger = more important within the same severity. */
  score: number;
}

export interface InsightConfig {
  /** Absolute daily move that is worth mentioning (fraction). */
  dayMove: number;
  /** Price this far below average cost is flagged (fraction, positive). */
  belowAvgCost: number;
  /** Gain vs average cost worth mentioning (fraction). */
  aboveAvgCost: number;
  /** Max weight of one holding within its class before flagging. */
  maxWeightInClass: number;
  /** Max weight of one holding in the whole portfolio before flagging. */
  maxWeightInPortfolio: number;
  /** Distance to the 52-week low considered "near" (fraction above it). */
  near52wLow: number;
  /** Days ahead to announce ex-dates of held assets. */
  exDateLookaheadDays: number;
  /** Only flag class concentration when the class has at least this many holdings. */
  minHoldingsForClassConcentration: number;
}

export const DEFAULT_INSIGHT_CONFIG: InsightConfig = {
  dayMove: 0.03,
  belowAvgCost: 0.1,
  aboveAvgCost: 0.2,
  maxWeightInClass: 0.4,
  maxWeightInPortfolio: 0.25,
  near52wLow: 0.05,
  exDateLookaheadDays: 7,
  minHoldingsForClassConcentration: 3,
};

export interface MarketContext {
  /** 52-week low/high of the adjusted close per ticker. */
  range52w?: ReadonlyMap<string, { low: number; high: number; lowDate: string }>;
  /** Announced distributions for held tickers. */
  upcomingDistributions?: readonly {
    ticker: string;
    exDate: string;
    payDate?: string;
    amountPerUnit: number;
    kind: "dividendo" | "jcp" | "rendimento";
  }[];
  /** Today's date for look-ahead windows (B3 local). Defaults to session date. */
  today?: string;
  /**
   * Whole portfolio value, including fixed income and cash. When given, the
   * per-asset concentration is measured against it instead of against the
   * B3 and crypto holdings alone.
   */
  portfolioTotal?: number;
}

type Rule = (report: DailyPosition, ctx: MarketContext, cfg: InsightConfig) => Insight[];

const dayMoves: Rule = (report, _ctx, cfg) =>
  report.rows
    .filter((r) => r.dayChangePct !== null && Math.abs(r.dayChangePct) >= cfg.dayMove)
    .map((r) => ({
      id: `day-move:${r.ticker}`,
      rule: "day-move",
      ticker: r.ticker,
      severity: "info" as const,
      score: Math.abs(r.dayChangePct!),
      text: `${r.ticker} ${r.dayChangePct! > 0 ? "subiu" : "caiu"} ${formatPct(Math.abs(r.dayChangePct!))} no dia (${formatSignedValue(r.dayChangeValue!)} na sua posição).`,
    }));

const vsAverageCost: Rule = (report, _ctx, cfg) => {
  const out: Insight[] = [];
  for (const r of report.rows) {
    if (r.close === null || r.avgCost <= 0 || r.stalePrice) continue;
    const diff = r.close / r.avgCost - 1;
    if (diff <= -cfg.belowAvgCost) {
      out.push({
        id: `below-avg:${r.ticker}`,
        rule: "below-avg-cost",
        ticker: r.ticker,
        severity: "attention",
        score: -diff,
        text: `${r.ticker} está ${formatPct(-diff)} abaixo do seu preço médio (${formatBRL(r.close)} contra ${formatBRL(r.avgCost)}).`,
      });
    } else if (diff >= cfg.aboveAvgCost) {
      out.push({
        id: `above-avg:${r.ticker}`,
        rule: "above-avg-cost",
        ticker: r.ticker,
        severity: "info",
        score: diff,
        text: `${r.ticker} está ${formatPct(diff)} acima do seu preço médio (${formatBRL(r.close)} contra ${formatBRL(r.avgCost)}).`,
      });
    }
  }
  return out;
};

const concentration: Rule = (report, ctx, cfg) => {
  const out: Insight[] = [];
  const countByClass = new Map<string, number>();
  for (const r of report.rows)
    countByClass.set(r.assetClass, (countByClass.get(r.assetClass) ?? 0) + 1);

  const total = ctx.portfolioTotal && ctx.portfolioTotal > 0 ? ctx.portfolioTotal : null;
  for (const r of report.rows) {
    const weight = total ? r.marketValue / total : r.weight;
    if (weight > cfg.maxWeightInPortfolio) {
      out.push({
        id: `conc-portfolio:${r.ticker}`,
        rule: "concentration-portfolio",
        ticker: r.ticker,
        severity: "attention",
        score: weight,
        text: total
          ? `${r.ticker} é ${formatPct(weight)} do patrimônio total, acima do limite de concentração por ativo.`
          : `${r.ticker} é ${formatPct(weight)} da carteira de renda variável, acima do limite de concentração por ativo.`,
      });
    }
    const n = countByClass.get(r.assetClass) ?? 0;
    if (n >= cfg.minHoldingsForClassConcentration && r.weightInClass > cfg.maxWeightInClass) {
      out.push({
        id: `conc-class:${r.ticker}`,
        rule: "concentration-class",
        ticker: r.ticker,
        severity: "attention",
        score: r.weightInClass,
        text: `${r.ticker} concentra ${formatPct(r.weightInClass)} de ${classLabel(r.assetClass)} (${n} ativos na classe).`,
      });
    }
  }
  return out;
};

const near52wLow: Rule = (report, ctx, cfg) => {
  if (!ctx.range52w) return [];
  const out: Insight[] = [];
  for (const r of report.rows) {
    const range = ctx.range52w.get(r.ticker);
    if (!range || r.close === null || r.stalePrice || range.low <= 0) continue;
    const above = r.close / range.low - 1;
    if (above <= cfg.near52wLow) {
      out.push({
        id: `near-52w-low:${r.ticker}`,
        rule: "near-52w-low",
        ticker: r.ticker,
        severity: "info",
        score: cfg.near52wLow - above,
        text:
          above <= 0.0005
            ? `${r.ticker} fechou na mínima de 52 semanas (${formatBRL(r.close)}).`
            : `${r.ticker} está ${formatPct(above)} acima da mínima de 52 semanas (${formatBRL(range.low)} em ${formatDate(range.lowDate)}).`,
      });
    }
  }
  return out;
};

const upcomingExDates: Rule = (report, ctx, cfg) => {
  if (!ctx.upcomingDistributions) return [];
  const today = ctx.today ?? report.sessionDate;
  const limit = addDaysIso(today, cfg.exDateLookaheadDays);
  const held = new Map(report.rows.map((r) => [r.ticker, r] as const));
  return ctx.upcomingDistributions
    .filter((d) => held.has(d.ticker) && d.exDate > today && d.exDate <= limit)
    .map((d) => {
      const row = held.get(d.ticker)!;
      const est = d.amountPerUnit * row.quantity;
      const label = d.kind === "jcp" ? "JCP" : d.kind === "rendimento" ? "Rendimento" : "Dividendo";
      return {
        id: `ex-date:${d.ticker}:${d.exDate}`,
        rule: "upcoming-ex-date",
        ticker: d.ticker,
        severity: "info" as const,
        score: 1 / (1 + daysBetween(today, d.exDate)),
        text: `${label} de ${d.ticker}: ${formatBRL(d.amountPerUnit)} por cota/ação, data-com ${formatDate(previousTradingDay(d.exDate))}. Estimativa para sua posição: ${formatBRL(est)}${d.payDate ? `, pagamento em ${formatDate(d.payDate)}` : ""}.`,
      };
    });
};

const dataHealth: Rule = (report) =>
  report.missingPrices.length === 0
    ? []
    : [
        {
          id: "missing-prices",
          rule: "missing-prices",
          severity: "attention",
          score: report.missingPrices.length,
          text: `Sem cotação de ${formatDate(report.sessionDate)} para ${report.missingPrices.join(", ")}. Esses ativos aparecem pelo último preço disponível ou pelo custo.`,
        },
      ];

export const RULES: Record<string, Rule> = {
  "data-health": dataHealth,
  "day-move": dayMoves,
  "vs-average-cost": vsAverageCost,
  concentration,
  "near-52w-low": near52wLow,
  "upcoming-ex-date": upcomingExDates,
};

export function generateInsights(
  report: DailyPosition,
  ctx: MarketContext = {},
  cfg: InsightConfig = DEFAULT_INSIGHT_CONFIG,
): Insight[] {
  const all = Object.values(RULES).flatMap((rule) => rule(report, ctx, cfg));
  const sevRank: Record<Severity, number> = { attention: 0, info: 1 };
  return all.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || b.score - a.score);
}

function formatSignedValue(v: number): string {
  return (v > 0 ? "+" : v < 0 ? "-" : "") + formatBRL(Math.abs(v));
}

function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

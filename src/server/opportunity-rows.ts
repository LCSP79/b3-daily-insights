import type { Db } from "mongodb";
import { DIP_RULES, HEALTH_RULES } from "@/core/dip";
import { computePositions, openPositions } from "@/core/positions";
import type { TargetSummary } from "@/core/targets";
import type { OpportunityRow } from "@/app/oportunidades/columns";
import { cachedDipScreen, type DipRow, type DipScreen } from "./opportunities";
import { loadTransactions } from "./store";
import { targetsFor } from "./targets";

/*
 * The Oportunidades analysis as card/table rows, for both pages that show
 * it: Oportunidades (the list and the holdings outside it) and the Painel
 * (the holdings' cards).
 */

export function toRow(
  x: DipRow,
  rank: number | null,
  targets?: Map<string, TargetSummary>,
  positions?: Map<string, { quantity: number; avgCost: number }>,
): OpportunityRow {
  const m = x.metrics;
  return {
    ticker: m.ticker,
    name: x.name,
    kind: m.kind,
    close: m.close,
    rank,
    score: x.score,
    marketCap: m.fund?.marketCap ?? null,
    beta2y: m.beta2y ?? null,
    rsi14: m.rsi14 ?? null,
    held: x.held,
    drawdown52w: m.drawdown52w,
    vsBenchmark:
      m.drawdown52w !== null && m.benchmarkSinceHigh !== null
        ? m.drawdown52w - m.benchmarkSinceHigh
        : null,
    specificFall: x.specificFall,
    newLowLast5: m.newLowLast5,
    dividendYield12m: m.dividendYield12m,
    regularity:
      m.kind === "fii"
        ? m.monthsPaid12 === null
          ? null
          : { count: m.monthsPaid12, of: 12 }
        : m.yearsWithProventos === null
          ? null
          : { count: m.yearsWithProventos, of: 5 },
    avgVolume20d: m.avgVolume20d,
    return1d: m.return1d ?? null,
    return1w: m.return1w ?? null,
    return1m: m.return1m ?? null,
    return3m: m.return3m,
    return6m: m.return6m,
    returnYtd: m.returnYtd,
    return12m: m.return12m,
    return24m: m.return24m ?? null,
    dyByYear: x.dyByYear,
    avgCash5: x.avgCash5,
    bazinCeiling: x.bazinCeiling,
    pl: m.fund?.pl ?? null,
    pvp: m.fund?.pvp ?? null,
    evEbitda: m.fund?.evEbitda ?? null,
    roe: m.fund?.roe ?? null,
    netDebtEbitda: m.fund?.netDebtEbitda ?? null,
    netMargin: m.fund?.netMargin ?? null,
    plAvg5: m.fund?.plAvg5 ?? null,
    graham: m.fund?.graham ?? null,
    evEbit: m.fund?.evEbit ?? null,
    magic: x.magicRank ? { rank: x.magicRank, of: x.magicOf ?? 0 } : null,
    health: m.fund
      ? {
          passed: HEALTH_RULES.filter(
            (id) => !x.failedIds.includes(id) && !x.missingIds.includes(id),
          ).length,
          total: HEALTH_RULES.filter((id) => !x.missingIds.includes(id)).length,
          dtRefer: m.fund.dtRefer,
        }
      : null,
    why: [...x.failed, ...(x.missing.length ? ["sem dados para: " + x.missing.join("; ")] : [])],
    sector: x.sector ?? null,
    targets: targets?.get(x.metrics.ticker) ?? null,
    position: positions?.get(x.metrics.ticker) ?? null,
    rules: DIP_RULES.filter((r) => r.kinds.includes(m.kind)).map((r) => {
      const i = x.failedIds.indexOf(r.id);
      return {
        id: r.id,
        label: r.label,
        ok: x.missingIds.includes(r.id) ? null : i < 0,
        why: i >= 0 ? x.failed[i] : undefined,
      };
    }),
    healthRules: m.fund
      ? DIP_RULES.filter((r) => HEALTH_RULES.includes(r.id)).map((r) => ({
          label: r.label,
          ok: x.missingIds.includes(r.id) ? null : !x.failedIds.includes(r.id),
        }))
      : [],
  };
}

/** Units and average price of each held ticker (all accounts together). */
async function heldPositions(db: Db, session: string) {
  const out = new Map<string, { quantity: number; avgCost: number }>();
  for (const p of openPositions(computePositions(await loadTransactions(db), { asOf: session }))) {
    const cur = out.get(p.ticker);
    const quantity = (cur?.quantity ?? 0) + p.quantity;
    const cost = (cur ? cur.quantity * cur.avgCost : 0) + p.costBasis;
    out.set(p.ticker, { quantity, avgCost: quantity > 0 ? cost / quantity : 0 });
  }
  return out;
}

export interface Analysis {
  screen: DipScreen;
  /** Every asset analysed (the list and the holdings), by ticker. */
  rows: Map<string, OpportunityRow>;
  stocks: { hits: OpportunityRow[]; held: OpportunityRow[]; examined: number };
  fiis: { hits: OpportunityRow[]; held: OpportunityRow[]; examined: number };
  /** Every other asset examined (for "Por que não está na lista?"). */
  others: OpportunityRow[];
}

/** The day's screen (cached) as rows, ranked within stocks and within FIIs. */
export async function loadAnalysis(db: Db, session: string): Promise<Analysis> {
  const screen = await cachedDipScreen(db, session);
  const [targets, positions] = await Promise.all([
    targetsFor(
      db,
      session,
      [...screen.hits, ...screen.heldOthers, ...(screen.others ?? [])]
        .filter((x) => x.metrics.kind !== "fii")
        .map((x) => x.metrics.ticker),
    ),
    heldPositions(db, session),
  ]);
  const isFii = (x: DipRow) => x.metrics.kind === "fii";
  const group = (fii: boolean) => ({
    hits: screen.hits
      .filter((x) => isFii(x) === fii)
      .map((x, i) => toRow(x, i + 1, targets, positions)),
    held: screen.heldOthers
      .filter((x) => isFii(x) === fii)
      .map((x) => toRow(x, null, targets, positions)),
    examined: screen.funnel.find((f) => f.kind === (fii ? "fii" : "stock"))?.examined ?? 0,
  });
  const stocks = group(false);
  const fiis = group(true);
  const others = (screen.others ?? []).map((x) => toRow(x, null, targets, positions));
  const rows = new Map(
    [...stocks.hits, ...stocks.held, ...fiis.hits, ...fiis.held, ...others].map((r) => [
      r.ticker,
      r,
    ]),
  );
  return { screen, rows, stocks, fiis, others };
}

/**
 * A row for a held stock the day's analysis does not cover (no price today,
 * no data): every figure unknown except the price and the reference prices
 * computed for the Painel.
 */
export function stubRow(
  ticker: string,
  kind: string,
  close: number,
  ref?: { bazin: number | null; graham: number | null; targets: TargetSummary | null },
): OpportunityRow {
  return {
    ticker,
    name: "",
    kind,
    close,
    rank: null,
    held: true,
    drawdown52w: null,
    vsBenchmark: null,
    specificFall: false,
    newLowLast5: null,
    dividendYield12m: null,
    regularity: null,
    avgVolume20d: null,
    return1d: null,
    return1w: null,
    return1m: null,
    return3m: null,
    return6m: null,
    returnYtd: null,
    return12m: null,
    return24m: null,
    why: [],
    dyByYear: [],
    avgCash5: null,
    bazinCeiling: ref?.bazin ?? null,
    pl: null,
    pvp: null,
    evEbitda: null,
    roe: null,
    netDebtEbitda: null,
    netMargin: null,
    plAvg5: null,
    graham: ref?.graham ?? null,
    evEbit: null,
    magic: null,
    targets: ref?.targets ?? null,
    sector: null,
    healthRules: [],
    health: null,
  };
}

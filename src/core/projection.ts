/**
 * Future projection of the portfolio (Phase 3, PLAN §4.10).
 *
 * Month by month from the start month: the balance grows at the scenario's
 * annual rate for one month, then the month's contribution is added.
 * Contributions: a fixed monthly amount, plus a yearly amount in May
 * starting in a given year. The May amount either replaces that month's
 * regular amount or is added to it (still to be confirmed by the owner).
 */

export interface ContributionPlan {
  monthly: number;
  yearly: { month: number; amount: number; fromYear: number; mode: "replace" | "add" };
}

export const OWNER_PLAN: ContributionPlan = {
  monthly: 10_000,
  yearly: { month: 5, amount: 60_000, fromYear: 2027, mode: "replace" },
};

export interface ProjectionPoint {
  /** YYYY-MM, value at the end of the month. */
  month: string;
  contributed: number;
  value: number;
}

export interface ProjectionInput {
  /** YYYY-MM-DD of the starting value; projection starts the next month. */
  startDate: string;
  startValue: number;
  startContributed: number;
  /** Last month to project, YYYY-MM. */
  until: string;
  /** Annual rate (fraction) in force in a calendar year. */
  rateForYear: (year: number) => number;
  plan: ContributionPlan;
}

export function contributionFor(plan: ContributionPlan, year: number, month: number): number {
  const y = plan.yearly;
  if (month === y.month && year >= y.fromYear) {
    return y.mode === "replace" ? y.amount : y.amount + plan.monthly;
  }
  return plan.monthly;
}

export function project(input: ProjectionInput): ProjectionPoint[] {
  let year = Number(input.startDate.slice(0, 4));
  let month = Number(input.startDate.slice(5, 7));
  let value = input.startValue;
  let contributed = input.startContributed;
  const out: ProjectionPoint[] = [];
  for (;;) {
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
    const key = `${year}-${String(month).padStart(2, "0")}`;
    if (key > input.until) break;
    value *= (1 + input.rateForYear(year)) ** (1 / 12);
    const c = contributionFor(input.plan, year, month);
    value += c;
    contributed += c;
    out.push({ month: key, contributed, value });
  }
  return out;
}

/**
 * Rate path from the Focus survey: median Selic expected for each year,
 * minus the usual CDI-Selic spread (0.10 p.p.). Years after the last one
 * surveyed keep the last value.
 */
export function focusRatePath(selicByYear: Record<string, number>, spread = 0.001) {
  const years = Object.keys(selicByYear)
    .map(Number)
    .sort((a, b) => a - b);
  return (year: number): number => {
    let pick = years[0]!;
    for (const y of years) if (y <= year) pick = y;
    return selicByYear[String(pick)]! / 100 - spread;
  };
}

/** Months of the reserve: total in BRL converted to AUD over the monthly cost. */
export function reserveMonths(totalBrl: number, audPerBrl: number, monthlyCostAud: number) {
  return (totalBrl * audPerBrl) / monthlyCostAud;
}

/** AUD per BRL from the PTAX buy/sell quotes (BRL per AUD), as the workbook does. */
export const audPerBrl = (buy: number, sell: number) => 1 / ((buy + sell) / 2);

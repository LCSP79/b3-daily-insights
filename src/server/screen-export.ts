import { DIP_RULES } from "@/core/dip";
import { qualityDip, type OpportunityRow } from "@/app/oportunidades/columns";

/*
 * The day's analysis as CSV, one row per asset examined, for studying the
 * rules outside the app (e.g. comparing with another strategy's picks).
 * Public market figures only: nothing about the owner's holdings.
 */

type Cell = number | string | boolean | null | undefined;

const COLUMNS: [string, (r: OpportunityRow) => Cell][] = [
  ["ticker", (r) => r.ticker],
  ["name", (r) => r.name],
  ["kind", (r) => r.kind],
  ["sector", (r) => r.sector],
  ["list_rank", (r) => r.rank],
  ["score", (r) => r.score],
  ["close", (r) => r.close],
  ["market_cap", (r) => r.marketCap],
  ["volume_20d", (r) => r.avgVolume20d],
  ["drawdown_52w", (r) => r.drawdown52w],
  ["vs_bova11_pp", (r) => r.vsBenchmark],
  ["new_low_last5", (r) => r.newLowLast5],
  ["rsi14", (r) => r.rsi14],
  ["beta_2y", (r) => r.beta2y],
  ["ret_1d", (r) => r.return1d],
  ["ret_1w", (r) => r.return1w],
  ["ret_1m", (r) => r.return1m],
  ["ret_3m", (r) => r.return3m],
  ["ret_6m", (r) => r.return6m],
  ["ret_ytd", (r) => r.returnYtd],
  ["ret_12m", (r) => r.return12m],
  ["ret_24m", (r) => r.return24m],
  ["dy_12m", (r) => r.dividendYield12m],
  ["dy_60m_avg", (r) => (r.avgCash5 !== null && r.close > 0 ? r.avgCash5 / r.close : null)],
  ["paid_count", (r) => r.regularity?.count],
  ["paid_of", (r) => r.regularity?.of],
  ["bazin_ceiling", (r) => r.bazinCeiling],
  [
    "bazin_margin",
    (r) => (r.bazinCeiling !== null && r.close > 0 ? r.bazinCeiling / r.close - 1 : null),
  ],
  ["graham", (r) => r.graham],
  ["graham_upside", (r) => (r.graham !== null && r.close > 0 ? r.graham / r.close - 1 : null)],
  ["target_median", (r) => r.targets?.median],
  ["target_houses", (r) => r.targets?.houses.length],
  ["pl", (r) => r.pl],
  ["pl_avg5", (r) => r.plAvg5],
  ["pvp", (r) => r.pvp],
  ["ev_ebitda", (r) => r.evEbitda],
  ["ev_ebit", (r) => r.evEbit],
  ["roe", (r) => r.roe],
  ["net_margin", (r) => r.netMargin],
  ["net_debt_ebitda", (r) => r.netDebtEbitda],
  ["magic_rank", (r) => r.magic?.rank],
  ["health_passed", (r) => r.health?.passed],
  ["health_total", (r) => r.health?.total],
  ["quality_dip", (r) => qualityDip(r)?.ok],
  // One column per buy rule: 1 passed, 0 failed, empty without data.
  ...DIP_RULES.map((rule): [string, (r: OpportunityRow) => Cell] => [
    `rule_${rule.id}`,
    (r) => {
      const x = r.rules?.find((y) => y.id === rule.id);
      return x ? x.ok : undefined;
    },
  ]),
];

function cell(v: Cell): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") return Number.isFinite(v) ? String(Number(v.toPrecision(10))) : "";
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function screenCsv(rows: readonly OpportunityRow[]): string {
  const lines = [COLUMNS.map(([h]) => h).join(",")];
  for (const r of rows) lines.push(COLUMNS.map(([, f]) => cell(f(r))).join(","));
  return lines.join("\n") + "\n";
}

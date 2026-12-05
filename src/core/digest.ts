/**
 * Assembles the three sections of the daily email and renders them as plain
 * text (pt-BR). The HTML email template arrives in Phase 2; it will render
 * the same Digest object.
 */
import type { DailyPosition } from "./report";
import type { Insight } from "./insights";
import type { ScreenResult } from "./screen";
import {
  classLabel,
  formatBRL,
  formatDate,
  formatPct,
  formatQty,
  formatSignedBRL,
  formatSignedPct,
} from "./format";

export interface Digest {
  sessionDate: string;
  position: DailyPosition;
  insights: Insight[];
  screen: ScreenResult;
}

export const DISCLAIMER =
  "Análise informativa gerada automaticamente; não é recomendação de investimento.";

export function digestSubject(d: Digest): string {
  const t = d.position.total;
  const day = t.dayChangePct !== null ? ` · ${formatSignedPct(t.dayChangePct)} no dia` : "";
  return `Carteira em ${formatDate(d.sessionDate)}: ${formatBRL(t.marketValue)}${day}`;
}

export function renderDigestText(d: Digest): string {
  const lines: string[] = [];
  const p = d.position;

  lines.push(`POSIÇÃO DO DIA — pregão de ${formatDate(d.sessionDate)}`, "");
  lines.push(
    `Total: ${formatBRL(p.total.marketValue)} | Resultado: ${formatSignedBRL(p.total.pnl)}` +
      (p.total.pnlPct !== null ? ` (${formatSignedPct(p.total.pnlPct)})` : "") +
      (p.total.dayChangePct !== null && p.total.dayChangeValue !== null
        ? ` | No dia: ${formatSignedBRL(p.total.dayChangeValue)} (${formatSignedPct(p.total.dayChangePct)})`
        : " | No dia: sem cotação do pregão anterior para comparar"),
    "",
  );

  for (const c of p.byClass) {
    lines.push(
      `${classLabel(c.assetClass)} — ${formatBRL(c.marketValue)} (${formatPct(c.weight)}) | ` +
        `resultado ${formatSignedBRL(c.pnl)}` +
        (c.pnlPct !== null ? ` (${formatSignedPct(c.pnlPct)})` : ""),
    );
    for (const r of p.rows.filter((x) => x.assetClass === c.assetClass)) {
      const price = r.close !== null ? formatBRL(r.close) : "sem cotação";
      const day = r.dayChangePct !== null ? ` | dia ${formatSignedPct(r.dayChangePct)}` : "";
      const pnl = r.pnlPct !== null ? ` | ${formatSignedPct(r.pnlPct)} vs PM` : "";
      lines.push(
        `  ${r.ticker.padEnd(7)} ${formatQty(r.quantity)} × ${price} (PM ${formatBRL(r.avgCost)}) = ${formatBRL(r.marketValue)}${day}${pnl}${r.stalePrice ? " *" : ""}`,
      );
    }
    lines.push("");
  }
  if (p.missingPrices.length > 0) lines.push("* cotação ausente ou de outro dia", "");

  lines.push("INSIGHTS DA CARTEIRA", "");
  if (d.insights.length === 0) lines.push("Nada fora do normal hoje.");
  for (const i of d.insights) lines.push(`${i.severity === "attention" ? "!" : "-"} ${i.text}`);
  lines.push("");

  lines.push(
    `BOAS OPORTUNIDADES DE COMPRA${d.screen.provisional ? " (regras provisórias)" : ""}`,
    "",
  );
  if (d.screen.provisional) {
    lines.push("Critérios ainda em definição com você. Por enquanto:");
    for (const l of d.screen.ruleLabels) lines.push(`  • ${l}`);
    lines.push("");
  }
  if (d.screen.hits.length === 0) {
    lines.push(
      d.screen.skipped > 0
        ? `Nenhum ativo passou nos critérios hoje. Ainda faltam dados de proventos de ${d.screen.skipped} ativos; eles são carregados aos poucos, um lote por dia.`
        : "Nenhum ativo passou nos critérios hoje.",
    );
  }
  for (const h of d.screen.hits) {
    lines.push(
      `- ${h.ticker} a ${formatBRL(h.close)}${h.reasons.length ? `: ${h.reasons.join(", ")}` : ""}`,
    );
  }
  lines.push("", DISCLAIMER);

  return lines.join("\n");
}

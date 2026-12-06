"use server";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { auth } from "@/auth";
import { getDb } from "@/lib/db";
import { isTradingDay, previousTradingDay, sessionToReport } from "@/core/calendar";
import { renderDigestText, digestSubject } from "@/core/digest";
import { formatDate } from "@/core/format";
import {
  buildDigest,
  importTransactionsCsv,
  ingestDay,
  ingestYear,
  refreshNextBatch,
  refreshTickers,
  sendDigest,
} from "@/server/jobs";
import { latestQuoteDate, loadTransactions } from "@/server/store";
import { refreshCashHistory } from "@/server/opportunities";
import { refreshCvm } from "@/server/cvm";
import { refreshTargets } from "@/server/targets";
import { ownerEmail } from "@/server/email";
import { ingestCrypto } from "@/server/crypto";
import {
  buildDashboard,
  importPhase3Seeds,
  refreshBcb,
  snapshotValuation,
} from "@/server/portfolio";
import { dateInZone } from "@/core/calendar";

export interface ActionState {
  ok: boolean;
  message: string;
  detail?: string;
}

async function requireOwner() {
  const session = await auth();
  if (!session?.user) throw new Error("not signed in");
}

function fail(err: unknown): ActionState {
  return {
    ok: false,
    message: "Erro inesperado.",
    detail: err instanceof Error ? err.message : String(err),
  };
}

function dateFrom(formData: FormData): string {
  const raw = String(formData.get("date") ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  return sessionToReport(new Date());
}

export async function importSeedAction(): Promise<ActionState> {
  try {
    await requireOwner();
    const csv = await readFile(join(process.cwd(), "data/seed/transactions_seed.csv"), "utf8");
    const r = await importTransactionsCsv(await getDb(), csv, "seed:transactions_seed.csv");
    if (r.status === "error") {
      return {
        ok: false,
        message: "O arquivo tem linhas inválidas.",
        detail: JSON.stringify(r.errors),
      };
    }
    const pending = r.pending.map((p) => p.ticker).join(", ");
    const seed = (name: string) => readFile(join(process.cwd(), "data/seed", name), "utf8");
    const p3 = await importPhase3Seeds(await getDb(), {
      cashFlows: await seed("cash_flows_seed.csv"),
      fixedIncome: await seed("fixed_income_seed.csv"),
      valuations: await seed("valuations_seed.csv"),
      receivables: await seed("receivables_seed.csv"),
    });
    return {
      ok: true,
      message:
        `${r.inserted} operações novas importadas, ${r.existing} já existiam. ` +
        `Aportes e retiradas: ${p3.flows.inserted} novos, ${p3.flows.existing} já existiam. ` +
        `Renda fixa: ${p3.lots} títulos. Posições anotadas na planilha: ${p3.valuations}. ` +
        `Proventos a receber de ações já vendidas: ${p3.receivables}.`,
      detail: pending ? `Aguardando dados (quantidade/preço): ${pending}.` : undefined,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function ingestDayAction(
  _prev: ActionState | null,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireOwner();
    const date = dateFrom(formData);
    if (!isTradingDay(date)) {
      return {
        ok: false,
        message: `${formatDate(date)} não teve pregão. Último pregão antes: ${formatDate(previousTradingDay(date))}.`,
      };
    }
    const db = await getDb();
    const r = await ingestDay(db, date, { force: formData.get("force") === "on" });
    // Crypto holdings are priced at the same B3 close.
    const cryptoTickers = [
      ...new Set(
        (await loadTransactions(db)).filter((t) => t.assetClass === "crypto").map((t) => t.ticker),
      ),
    ];
    const crypto = await ingestCrypto(db, cryptoTickers, date);
    const cryptoNote = crypto.saved.length ? ` Cripto: ${crypto.saved.join(", ")}.` : "";
    switch (r.status) {
      case "ok":
        return {
          ok: true,
          message: `Pregão de ${formatDate(date)} carregado: ${r.rows} ativos.${cryptoNote}`,
        };
      case "already":
        return {
          ok: true,
          message: `Pregão de ${formatDate(date)} já estava carregado (${r.rows ?? "?"} ativos). Marque "recarregar" para baixar de novo.${cryptoNote}`,
        };
      case "not_published":
        return { ok: false, message: `A B3 ainda não publicou o arquivo de ${formatDate(date)}.` };
      case "not_trading_day":
        return { ok: false, message: `${formatDate(date)} não teve pregão.` };
      case "error":
        return { ok: false, message: `Falha ao carregar ${formatDate(date)}.`, detail: r.message };
    }
  } catch (err) {
    return fail(err);
  }
}

export async function ingestYearAction(
  _prev: ActionState | null,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireOwner();
    const year = Number(formData.get("year"));
    const current = new Date().getUTCFullYear();
    if (!Number.isInteger(year) || year < 2000 || year > current) {
      return { ok: false, message: "Ano inválido." };
    }
    const started = Date.now();
    const r = await ingestYear(await getDb(), year);
    const secs = Math.round((Date.now() - started) / 1000);
    if (r.status === "ok") {
      return {
        ok: true,
        message: `${year} carregado: ${r.rows} cotações em ${r.days} pregões (${secs}s).`,
      };
    }
    if (r.status === "not_published")
      return { ok: false, message: `Arquivo anual de ${year} não encontrado na B3.` };
    return { ok: false, message: `Falha ao carregar ${year}.`, detail: r.message };
  } catch (err) {
    return fail(err);
  }
}

export async function previewDigestAction(
  _prev: ActionState | null,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireOwner();
    const date = dateFrom(formData);
    const digest = await buildDigest(await getDb(), date);
    return { ok: true, message: digestSubject(digest), detail: renderDigestText(digest) };
  } catch (err) {
    return fail(err);
  }
}

export async function sendDigestAction(
  _prev: ActionState | null,
  formData: FormData,
): Promise<ActionState> {
  try {
    await requireOwner();
    const to = ownerEmail();
    if (!to) return { ok: false, message: "ALLOWED_EMAILS não está configurado." };
    const date = dateFrom(formData);
    const db = await getDb();
    const digest = await buildDigest(db, date);
    const r = await sendDigest(db, digest, to, { force: formData.get("force") === "on" });
    if (r.status === "sent")
      return { ok: true, message: `E-mail enviado para ${to}: "${r.subject}".` };
    if (r.status === "already_sent") {
      return {
        ok: true,
        message: `O e-mail de ${formatDate(date)} já foi enviado. Marque "enviar de novo" para repetir.`,
      };
    }
    return { ok: false, message: "O envio falhou.", detail: r.message };
  } catch (err) {
    return fail(err);
  }
}

export async function refreshEventsAction(): Promise<ActionState> {
  try {
    await requireOwner();
    const db = await getDb();
    const deadline = Date.now() + 240_000; // stay inside the 300 s function limit
    const tickers = [...new Set((await loadTransactions(db)).map((t) => t.ticker))];
    const held = await refreshTickers(db, tickers, { deadline });
    const batch = await refreshNextBatch(db, new Date(), 150, { deadline });
    const errors = [...held.errors, ...batch.errors];
    return {
      ok: errors.length === 0,
      message:
        `Carteira: ${held.ok + held.empty} emissores atualizados. ` +
        `Lote: ${batch.ok + batch.empty} de ${batch.batch} emissores, ${batch.events} eventos.` +
        (errors.length ? ` ${errors.length} falharam (tentam de novo no próximo lote).` : ""),
      detail: errors.length ? errors.map((e) => `${e.code}: ${e.message}`).join("\n") : undefined,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function refreshBcbAction(): Promise<ActionState> {
  try {
    await requireOwner();
    const db = await getDb();
    const r = await refreshBcb(db, dateInZone(new Date(), "America/Sao_Paulo"));
    const dashboard = await buildDashboard(db);
    if (dashboard) await snapshotValuation(db, dashboard);
    const focus = r.focus
      ? ` Focus de ${formatDate(r.focus.asOf)}: Selic ` +
        Object.entries(r.focus.byYear)
          .slice(0, 5)
          .map(([y, v]) => `${y} ${v.toString().replace(".", ",")}%`)
          .join(", ") +
        "."
      : "";
    return {
      ok: r.errors.length === 0,
      message: `CDI: ${r.cdi} dias gravados. Dólar australiano: ${r.aud} dias.${focus}`,
      detail: r.errors.length ? r.errors.join("\n") : undefined,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function refreshCashHistoryAction(): Promise<ActionState> {
  try {
    await requireOwner();
    const db = await getDb();
    const session = (await latestQuoteDate(db)) ?? sessionToReport(new Date());
    const r = await refreshCashHistory(db, session, { deadline: Date.now() + 240_000 });
    return {
      ok: r.errors.length === 0,
      message:
        `Histórico de proventos (5 anos): ${r.done} empresas carregadas agora; ` +
        `${r.total - r.remaining} de ${r.total} com liquidez prontas.` +
        (r.remaining ? ` Faltam ${r.remaining}: clique de novo.` : ""),
      detail: r.errors.length ? r.errors.slice(0, 10).join("\n") : undefined,
    };
  } catch (err) {
    return fail(err);
  }
}

export async function refreshCvmAction(): Promise<ActionState> {
  try {
    await requireOwner();
    const db = await getDb();
    const r = await refreshCvm(db, dateInZone(new Date(), "America/Sao_Paulo"), {
      deadline: Date.now() + 200_000,
    });
    const lines = [
      r.sectors.status === "loaded"
        ? `Setores (cadastro da CVM): ${r.sectors.companies} empresas`
        : r.sectors.status === "error"
          ? `Setores (cadastro da CVM): erro (${r.sectors.message})`
          : "Setores: já atualizados neste mês",
      ...r.done.map(
        (d) =>
          `${d.kind} ${d.year}: ${d.status === "ok" ? `${d.filings} balanços` : d.status}${d.message ? ` (${d.message})` : ""}`,
      ),
    ];
    return {
      ok: r.done.every((d) => d.status !== "error"),
      message: r.done.length
        ? `Balanços da CVM carregados.${r.remaining ? ` Faltam ${r.remaining} arquivos: clique de novo.` : " Tudo em dia."}`
        : "Balanços da CVM já estão em dia.",
      detail: lines.join("\n") || undefined,
    };
  } catch (err) {
    return fail(err);
  }
}

/** Search the news for analysts' target prices (what is due, up to 15 searches). */
export async function refreshTargetsAction(): Promise<ActionState> {
  try {
    const db = await getDb();
    const session = await latestQuoteDate(db);
    if (!session) return { ok: false, message: "Ainda não há cotações." };
    const r = await refreshTargets(db, session, { deadline: Date.now() + 200_000 });
    if (r.status === "no_key")
      return { ok: false, message: "TAVILY_API_KEY não está configurada na Vercel." };
    return {
      ok: r.status === "ok",
      message: `${r.searched} buscas, ${r.found} preços-alvo novos.${r.remaining ? ` Faltam ${r.remaining} ações: clique de novo.` : " Tudo em dia."}`,
      detail: r.errors?.length ? r.errors.join("\n") : undefined,
    };
  } catch (err) {
    return fail(err);
  }
}

import type { DailyRate } from "@/core/finance";

/**
 * Banco Central do Brasil open data (Phase 3).
 * - SGS series 12: CDI, % per business day.
 * - PTAX (Olinda): AUD closing quotes in BRL.
 * - Focus survey (Olinda): median Selic expected for each year.
 * Reachable from Vercel and GitHub Actions (checked by scripts/probe-bcb.ts).
 */

const SGS = "https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados";
const OLINDA = "https://olinda.bcb.gov.br/olinda/servico";

export interface FetchOptions {
  fetchImpl?: typeof fetch;
}

const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const us = (iso: string) => `${iso.slice(5, 7)}-${iso.slice(8, 10)}-${iso.slice(0, 4)}`;
const fromBr = (s: string) => `${s.slice(6, 10)}-${s.slice(3, 5)}-${s.slice(0, 2)}`;

async function getJson(url: string, opts: FetchOptions): Promise<unknown> {
  const res = await (opts.fetchImpl ?? fetch)(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  // SGS answers 404 when the range has no data yet (e.g. today before publication).
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`BCB HTTP ${res.status} for ${url}`);
  return res.json();
}

export async function fetchCdi(from: string, to: string, opts: FetchOptions = {}) {
  const url = `${SGS}?formato=json&dataInicial=${br(from)}&dataFinal=${br(to)}`;
  const body = (await getJson(url, opts)) as { data: string; valor: string }[];
  return body.map((r): DailyRate => ({ date: fromBr(r.data), value: Number(r.valor) }));
}

export interface PtaxQuote {
  date: string;
  /** BRL per AUD */
  buy: number;
  sell: number;
}

export async function fetchPtaxAud(from: string, to: string, opts: FetchOptions = {}) {
  const url =
    `${OLINDA}/PTAX/versao/v1/odata/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)` +
    `?@moeda='AUD'&@dataInicial='${us(from)}'&@dataFinalCotacao='${us(to)}'` +
    `&$format=json&$filter=tipoBoletim%20eq%20'Fechamento'`;
  const body = (await getJson(url, opts)) as {
    value: { cotacaoCompra: number; cotacaoVenda: number; dataHoraCotacao: string }[];
  };
  return (body.value ?? []).map((r): PtaxQuote => ({
    date: r.dataHoraCotacao.slice(0, 10),
    buy: r.cotacaoCompra,
    sell: r.cotacaoVenda,
  }));
}

export interface FocusSelic {
  /** Survey date. */
  asOf: string;
  /** Median Selic (% a.a.) expected for the end of each year. */
  byYear: Record<string, number>;
}

export async function fetchFocusSelic(opts: FetchOptions = {}): Promise<FocusSelic | null> {
  const url =
    `${OLINDA}/Expectativas/versao/v1/odata/ExpectativasMercadoAnuais?$top=40&$orderby=Data%20desc` +
    `&$filter=Indicador%20eq%20'Selic'%20and%20baseCalculo%20eq%200&$format=json` +
    `&$select=Data,DataReferencia,Mediana`;
  const body = (await getJson(url, opts)) as {
    value: { Data: string; DataReferencia: string; Mediana: number }[];
  };
  const rows = body.value ?? [];
  if (rows.length === 0) return null;
  const asOf = rows[0]!.Data;
  const byYear: Record<string, number> = {};
  for (const r of rows) if (r.Data === asOf) byYear[r.DataReferencia] = r.Mediana;
  return { asOf, byYear };
}

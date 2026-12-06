/**
 * Spike: BCB endpoints used by Phase 3.
 *   npx tsx scripts/probe-bcb.ts
 */
const urls: [string, string][] = [
  [
    "SGS 12 CDI daily",
    "https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados?formato=json&dataInicial=01/12/2026&dataFinal=05/12/2026",
  ],
  [
    "SGS 12 CDI ultimos 3",
    "https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados/ultimos/3?formato=json",
  ],
  [
    "PTAX AUD period",
    "https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@moeda='AUD'&@dataInicial='12-01-2026'&@dataFinalCotacao='12-05-2026'&$format=json&$filter=tipoBoletim%20eq%20'Fechamento'",
  ],
  [
    "Focus Selic anual",
    "https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoAnuais?$top=12&$orderby=Data%20desc&$filter=Indicador%20eq%20'Selic'%20and%20baseCalculo%20eq%200&$format=json&$select=Indicador,Data,DataReferencia,Media,Mediana,numeroRespondentes",
  ],
  [
    "Focus Selic reunioes",
    "https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoSelic?$top=10&$orderby=Data%20desc&$format=json&$filter=baseCalculo%20eq%200",
  ],
];
async function main() {
  for (const [label, url] of urls) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" } });
      const text = await res.text();
      console.log(`\n=== ${label}: HTTP ${res.status}\n${text.slice(0, 1500)}`);
    } catch (err) {
      console.log(`\n=== ${label}: FAILED ${err instanceof Error ? err.message : err}`);
    }
  }
}
main();
export {};

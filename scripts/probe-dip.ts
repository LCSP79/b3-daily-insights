/**
 * Spike: CVM open data (DFP/ITR) for P/L, P/VP and EV/EBITDA.
 *   npx tsx scripts/probe-dip.ts
 */
import { unzipSync, strFromU8 } from "fflate";

const BASE = "https://dados.cvm.gov.br/dados/CIA_ABERTA/DOC";

async function main() {
  for (const url of [
    `${BASE}/ITR/DADOS/itr_cia_aberta_2026.zip`,
    `${BASE}/DFP/DADOS/dfp_cia_aberta_2025.zip`,
  ]) {
    const t0 = Date.now();
    const res = await fetch(url);
    const buf = new Uint8Array(await res.arrayBuffer());
    console.log(
      `\n=== ${url}: HTTP ${res.status}, ${(buf.length / 1e6).toFixed(1)} MB in ${Date.now() - t0} ms`,
    );
    if (!res.ok) continue;
    const files = unzipSync(buf);
    for (const [name, data] of Object.entries(files)) {
      const text = new TextDecoder("latin1").decode(data);
      const lines = text.split("\n");
      console.log(`  ${name}: ${(data.length / 1e6).toFixed(1)} MB, ${lines.length} lines`);
      if (
        /(DRE_con|BPP_con|BPA_con|DFC_MI_con|composicao_capital|_cia_aberta_20\d\d\.csv)/.test(name)
      ) {
        console.log(`    ${lines[0]}`);
        // Petrobras (CD_CVM 9512) sample rows
        const sample = lines
          .filter((l) => l.includes(";009512;") || l.includes(";9512;"))
          .slice(0, 6);
        for (const l of sample) console.log(`    ${l.slice(0, 300)}`);
      }
    }
    void strFromU8;
  }
}
main();
export {};

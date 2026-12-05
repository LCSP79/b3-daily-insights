/**
 * Spike: Binance public market data for BRL pairs.
 *   npx tsx scripts/probe-crypto.ts
 */
const hosts = ["https://data-api.binance.vision", "https://api.binance.com"];

async function main() {
  // 04/12/2026 20:00–21:00 UTC = 17:00–18:00 São Paulo (B3 close).
  const start = Date.UTC(2026, 11, 4, 20, 0, 0);
  for (const host of hosts) {
    for (const symbol of ["BTCBRL", "ETHBRL"]) {
      const url = `${host}/api/v3/klines?symbol=${symbol}&interval=1h&startTime=${start}&limit=2`;
      try {
        const res = await fetch(url);
        const text = await res.text();
        console.log(`${host} ${symbol}: HTTP ${res.status} ${text.slice(0, 400)}`);
      } catch (err) {
        console.log(`${host} ${symbol}: FAILED ${err instanceof Error ? err.message : err}`);
      }
    }
  }
}
main();

export {};

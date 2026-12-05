/**
 * Diagnostic: download a B3 zip and print its local/central headers.
 *   npx tsx scripts/zipinfo-b3.ts COTAHIST_A2025.ZIP
 */
import { B3_SERIES_BASE } from "../src/server/b3";

async function main() {
  const name = process.argv[2] ?? "COTAHIST_A2025.ZIP";
  const res = await fetch(B3_SERIES_BASE + name);
  const buf = new Uint8Array(await res.arrayBuffer());
  const dv = new DataView(buf.buffer);
  console.log(
    `${name}: HTTP ${res.status}, ${buf.length} bytes, content-length ${res.headers.get("content-length")}`,
  );

  // Local file header
  const sig = dv.getUint32(0, true).toString(16);
  const flags = dv.getUint16(6, true);
  const method = dv.getUint16(8, true);
  const csize = dv.getUint32(18, true);
  const usize = dv.getUint32(22, true);
  const nlen = dv.getUint16(26, true);
  const xlen = dv.getUint16(28, true);
  const fname = new TextDecoder("latin1").decode(buf.slice(30, 30 + nlen));
  console.log(
    `local: sig=${sig} version=${dv.getUint16(4, true)} flags=0x${flags.toString(16)} method=${method} csize=${csize} usize=${usize} name=${fname} extra=${xlen}`,
  );
  if (xlen) {
    let o = 30 + nlen;
    const end = o + xlen;
    while (o < end) {
      const id = dv.getUint16(o, true);
      const len = dv.getUint16(o + 2, true);
      console.log(`  extra id=0x${id.toString(16)} len=${len}`);
      o += 4 + len;
    }
  }
  // End of central directory
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      const entries = dv.getUint16(i + 10, true);
      const cdOffset = dv.getUint32(i + 16, true);
      console.log(`EOCD at ${i}: entries=${entries} cdOffset=${cdOffset}`);
      const c = cdOffset;
      console.log(
        `central: method=${dv.getUint16(c + 10, true)} flags=0x${dv.getUint16(c + 8, true).toString(16)} csize=${dv.getUint32(c + 20, true)} usize=${dv.getUint32(c + 24, true)} versionMadeBy=${dv.getUint16(c + 4, true)}`,
      );
      break;
    }
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});

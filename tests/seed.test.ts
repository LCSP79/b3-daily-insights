import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Guards the seed file built from XP brokerage notes (Aug–Nov 2026).
 * Expected quantities and average prices come from the XP position report
 * of 26/11/2026. A proper parser and position engine arrive in Phase 1;
 * this test keeps the seed honest until then.
 */
function loadSeed() {
  const text = readFileSync(join(process.cwd(), "data/seed/transactions_seed.csv"), "utf8");
  const [header, ...lines] = text.trim().split("\n");
  const cols = header!.split(",");
  return lines.map((line) => {
    const values = line.split(",");
    return Object.fromEntries(cols.map((c, i) => [c, values[i] ?? ""]));
  });
}

function derivePositions(rows: Record<string, string>[]) {
  const pos = new Map<string, { qty: number; cost: number }>();
  for (const r of rows) {
    if (!r.quantity) continue;
    const qty = Number(r.quantity);
    const price = Number(r.unit_price);
    const p = pos.get(r.ticker!) ?? { qty: 0, cost: 0 };
    if (r.type === "buy") {
      p.cost += qty * price;
      p.qty += qty;
    } else if (r.type === "sell") {
      const avg = p.cost / p.qty;
      p.qty -= qty;
      p.cost -= qty * avg;
    }
    pos.set(r.ticker!, p);
  }
  return pos;
}

describe("transactions seed", () => {
  const rows = loadSeed();
  const pos = derivePositions(rows);

  it.each([
    ["GOLD11", 1000, 23.54],
    ["BBAS3", 400, 15.85],
    ["TRXF11", 40, 56.65],
    ["XPML11", 20, 89.425],
  ])("%s derives to %i units at average %f", (ticker, qty, avg) => {
    const p = pos.get(ticker)!;
    expect(p.qty).toBe(qty);
    // Within half a centavo, matching how XP displays average price.
    expect(Math.abs(p.cost / p.qty - avg)).toBeLessThanOrEqual(0.005);
  });

  it("flags the FIIs still missing quantity and price", () => {
    const missing = rows.filter((r) => r.status === "missing_qty_price").map((r) => r.ticker);
    expect(missing.sort()).toEqual(["GARE11", "GGRC11", "MCCI11", "MXRF11", "PVBI11", "TGAR11"]);
  });
});

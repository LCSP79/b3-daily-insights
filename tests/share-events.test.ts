import { describe, expect, it } from "vitest";
import { shareEventsAsTransactions } from "@/server/jobs";
import { computePositions, type Transaction } from "@/core/positions";
import type { CorporateEvent } from "@/core/corporate-events";

const buy = (ticker: string, date: string, qty: number, price: number): Transaction => ({
  account: "XP",
  ticker,
  assetClass: "stock",
  tradeDate: date,
  type: "buy",
  quantity: qty,
  unitPrice: price,
  fees: 0,
});

const ev = (e: Partial<CorporateEvent> & Pick<CorporateEvent, "kind" | "exDate">): CorporateEvent =>
  ({ isin: "X", label: "L", dataCom: e.exDate, ratio: 1, ...e }) as CorporateEvent;

describe("shareEventsAsTransactions", () => {
  const trades = [buy("MGLU3", "2024-01-10", 1000, 2.0)];
  const events = new Map<string, CorporateEvent[]>([
    [
      "MGLU3",
      [
        ev({ kind: "split", exDate: "2020-10-14", ratio: 4 }), // before first buy: ignored
        ev({ kind: "reverse_split", exDate: "2024-05-27", ratio: 0.1, label: "GRUPAMENTO" }),
        ev({ kind: "bonus", exDate: "2025-12-30", ratio: 1.05, label: "BONIFICACAO" }),
        {
          kind: "cash",
          isin: "X",
          cashKind: "dividendo",
          label: "DIVIDENDO",
          amount: 0.08,
          dataCom: "2026-04-24",
          exDate: "2026-04-27",
        },
        ev({ kind: "split", exDate: "2027-01-10", ratio: 2 }), // after the report date: ignored
      ],
    ],
  ]);

  it("turns share events after the first buy into transactions, skipping cash", () => {
    const tx = shareEventsAsTransactions(events, trades, "2026-12-04");
    expect(tx.map((t) => `${t.type}@${t.tradeDate}`)).toEqual([
      "reverse_split@2024-05-27",
      "bonus@2025-12-30",
    ]);
  });

  it("produces the right holding: 1000 → grupamento 10:1 → 100 → 5% bonus → 105", () => {
    const tx = shareEventsAsTransactions(events, trades, "2026-12-04");
    const [p] = computePositions([...trades, ...tx]);
    expect(p!.quantity).toBeCloseTo(105, 10);
    expect(p!.costBasis).toBeCloseTo(2000, 10);
  });

  it("ignores events of tickers never traded", () => {
    expect(
      shareEventsAsTransactions(events, [buy("PETR4", "2024-01-10", 100, 30)], "2026-12-04"),
    ).toEqual([]);
  });
});

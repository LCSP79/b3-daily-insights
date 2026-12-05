/**
 * Position engine: transactions → positions, using the Brazilian average-cost
 * convention.
 *
 * - Buy: avgCost = (qty·avg + buyQty·price [+ fees]) / (qty + buyQty).
 * - Sell: avgCost unchanged; realized P&L = sellQty·(price − avg) [− fees].
 * - Split / reverse split: quantity × ratio, cost basis unchanged.
 * - Bonus shares (bonificação): quantity added at the cost per share
 *   declared by the company; cost basis grows by qty × declared cost.
 * - Opening balance: sets quantity and average cost directly (when full
 *   history isn't available).
 *
 * Fees: XP's displayed average price excludes brokerage costs (verified on
 * BBAS3, 26/11/2026), so the default leaves fees out of the average and
 * tracks them separately. Set includeFeesInCost for the tax-report view,
 * where Receita Federal rules add costs to the average.
 */

export type TransactionType =
  "buy" | "sell" | "opening_balance" | "split" | "reverse_split" | "bonus";

export interface Transaction {
  account: string;
  ticker: string;
  assetClass: string;
  tradeDate: string; // YYYY-MM-DD
  type: TransactionType;
  /** Units bought/sold/received. For splits: unused (0). */
  quantity: number;
  /** Price per unit for buy/sell/opening; declared cost per bonus share. */
  unitPrice: number;
  fees: number;
  /**
   * Split ratio: new units per old unit (2 = 1:2 split; 0.1 = 10:1 reverse).
   * For bonus shares with quantity 0: units after per unit before (1.05 = 5%),
   * applied to whatever is held that day.
   */
  ratio?: number;
  note?: string;
}

export interface RealizedTrade {
  tradeDate: string;
  quantity: number;
  sellPrice: number;
  avgCost: number;
  fees: number;
  pnl: number;
}

export interface Position {
  account: string;
  ticker: string;
  assetClass: string;
  quantity: number;
  avgCost: number;
  costBasis: number;
  feesPaid: number;
  realizedPnl: number;
  realized: RealizedTrade[];
  firstBuyDate?: string;
  lastTradeDate?: string;
}

export interface EngineOptions {
  includeFeesInCost?: boolean;
  /** Only apply transactions on or before this date. */
  asOf?: string;
}

export class PositionError extends Error {
  constructor(
    message: string,
    public readonly transaction: Transaction,
  ) {
    super(`${message} (${transaction.ticker} ${transaction.type} ${transaction.tradeDate})`);
  }
}

const EPS = 1e-9;

/** Same-day order: openings and corporate events before trades, buys before sells. */
const TYPE_ORDER: Record<TransactionType, number> = {
  opening_balance: 0,
  split: 1,
  reverse_split: 1,
  bonus: 2,
  buy: 3,
  sell: 4,
};

export function sortTransactions(txs: readonly Transaction[]): Transaction[] {
  return txs
    .map((t, i) => ({ t, i }))
    .sort(
      (a, b) =>
        a.t.tradeDate.localeCompare(b.t.tradeDate) ||
        TYPE_ORDER[a.t.type] - TYPE_ORDER[b.t.type] ||
        a.i - b.i,
    )
    .map(({ t }) => t);
}

function key(t: { account: string; ticker: string }) {
  return `${t.account}|${t.ticker}`;
}

export function computePositions(
  transactions: readonly Transaction[],
  options: EngineOptions = {},
): Position[] {
  const includeFees = options.includeFeesInCost ?? false;
  const book = new Map<string, Position>();

  for (const tx of sortTransactions(transactions)) {
    if (options.asOf && tx.tradeDate > options.asOf) continue;
    validate(tx);

    let p = book.get(key(tx));
    if (!p) {
      p = {
        account: tx.account,
        ticker: tx.ticker,
        assetClass: tx.assetClass,
        quantity: 0,
        avgCost: 0,
        costBasis: 0,
        feesPaid: 0,
        realizedPnl: 0,
        realized: [],
      };
      book.set(key(tx), p);
    }

    switch (tx.type) {
      case "opening_balance": {
        if (p.quantity > EPS)
          throw new PositionError("opening balance on a non-empty position", tx);
        p.quantity = tx.quantity;
        p.costBasis = tx.quantity * tx.unitPrice;
        p.firstBuyDate ??= tx.tradeDate;
        break;
      }
      case "buy": {
        const added = tx.quantity * tx.unitPrice + (includeFees ? tx.fees : 0);
        p.costBasis += added;
        p.quantity += tx.quantity;
        p.feesPaid += tx.fees;
        p.firstBuyDate ??= tx.tradeDate;
        break;
      }
      case "sell": {
        if (tx.quantity > p.quantity + EPS) {
          throw new PositionError(`selling ${tx.quantity} but only ${p.quantity} held`, tx);
        }
        const avg = p.costBasis / p.quantity;
        const fees = includeFees ? tx.fees : 0;
        const pnl = tx.quantity * (tx.unitPrice - avg) - fees;
        p.realized.push({
          tradeDate: tx.tradeDate,
          quantity: tx.quantity,
          sellPrice: tx.unitPrice,
          avgCost: avg,
          fees: tx.fees,
          pnl,
        });
        p.realizedPnl += pnl;
        p.feesPaid += tx.fees;
        p.quantity -= tx.quantity;
        p.costBasis -= tx.quantity * avg;
        if (p.quantity <= EPS) {
          p.quantity = 0;
          p.costBasis = 0;
          p.firstBuyDate = undefined; // a later buy starts a new holding period
        }
        break;
      }
      case "split":
      case "reverse_split": {
        p.quantity = p.quantity * tx.ratio!;
        break;
      }
      case "bonus": {
        // Either an explicit quantity, or a ratio applied to the holding.
        const added = tx.quantity > 0 ? tx.quantity : p.quantity * ((tx.ratio ?? 1) - 1);
        p.quantity += added;
        p.costBasis += added * tx.unitPrice;
        break;
      }
    }

    p.avgCost = p.quantity > EPS ? p.costBasis / p.quantity : 0;
    p.lastTradeDate = tx.tradeDate;
  }

  return [...book.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
}

function validate(tx: Transaction) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tx.tradeDate)) throw new PositionError("invalid date", tx);
  if (tx.type === "split" || tx.type === "reverse_split") {
    if (!tx.ratio || tx.ratio <= 0) throw new PositionError("split needs a positive ratio", tx);
    if (tx.type === "split" && tx.ratio < 1) throw new PositionError("split ratio must be ≥ 1", tx);
    if (tx.type === "reverse_split" && tx.ratio > 1) {
      throw new PositionError("reverse split ratio must be ≤ 1", tx);
    }
    return;
  }
  if (tx.type === "bonus" && tx.quantity === 0) {
    if (!tx.ratio || tx.ratio < 1)
      throw new PositionError("bonus needs a quantity or a ratio ≥ 1", tx);
    if (tx.unitPrice < 0) throw new PositionError("negative price", tx);
    return;
  }
  if (!(tx.quantity > 0)) throw new PositionError("quantity must be positive", tx);
  if (tx.unitPrice < 0 || tx.fees < 0) throw new PositionError("negative price or fees", tx);
}

/** Positions still held. */
export function openPositions(positions: readonly Position[]): Position[] {
  return positions.filter((p) => p.quantity > EPS);
}

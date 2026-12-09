/**
 * Cost corrections — what a stock-in adjustment brought in (its lines, with the cost each line has now) and the history.
 * Reads inventory's documents; writes happen only in corrections.service.ts through the owning modules.
 */
import type { TenantTx } from "@/lib/db/tenant";
import { variantLabel } from "@/modules/products";

export type StockInLine = {
  /** `${variantId}|${lineCostCents}` — a line = what came in of one variant at one cost */
  key: string;
  variantId: string;
  label: string;
  sku: string;
  serialized: boolean;
  quantity: number;
  /** The cost it came in with, and the cost it has now (after corrections) */
  lineCostCents: number;
  costCents: number;
  identifiers: string[];
  stockUnitIds: string[];
};

/** The lines a stock-in adjustment (opening stock, found, stocktake extras …) brought into stock. */
export async function stockInLines(db: TenantTx, adjustmentId: string): Promise<StockInLine[]> {
  const [moves, corrections] = await Promise.all([
    db.inventoryMovement.findMany({
      where: { refType: "ADJUSTMENT", refId: adjustmentId, type: "ADJUSTMENT_IN", quantity: { gt: 0 } },
      include: { variant: { include: { product: true } }, stockUnit: { select: { id: true, imei: true, serialNumber: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.costCorrection.findMany({
      where: { kind: "ADJUSTMENT_LINE", adjustmentId },
      orderBy: { createdAt: "asc" },
      select: { variantId: true, lineCostCents: true, toCents: true },
    }),
  ]);
  const current = new Map<string, number>();
  for (const c of corrections) current.set(`${c.variantId}|${c.lineCostCents}`, c.toCents);
  const lines = new Map<string, StockInLine>();
  for (const m of moves) {
    const lineCost = m.unitCostCents ?? 0;
    const key = `${m.variantId}|${lineCost}`;
    const line =
      lines.get(key) ??
      ({
        key,
        variantId: m.variantId,
        label: variantLabel(m.variant.product.name, m.variant),
        sku: m.variant.sku,
        serialized: m.variant.product.type === "SERIALIZED",
        quantity: 0,
        lineCostCents: lineCost,
        costCents: current.get(key) ?? lineCost,
        identifiers: [],
        stockUnitIds: [],
      } satisfies StockInLine);
    line.quantity += m.quantity;
    if (m.stockUnit) {
      line.identifiers.push(m.stockUnit.imei ?? m.stockUnit.serialNumber ?? m.stockUnit.id);
      line.stockUnitIds.push(m.stockUnit.id);
    }
    lines.set(key, line);
  }
  return [...lines.values()];
}

export type StockInHistoryRow = {
  /** `${adjustmentId}|${variantId}|${lineCostCents}` */
  key: string;
  at: string;
  adjustmentId: string;
  adjustmentNo: string;
  /** The adjustment's reason (OPENING_STOCK, FOUND, STOCK_COUNT …) */
  reason: string;
  outletCode: string;
  variantId: string;
  quantity: number;
  /** The cost it came in with, and the cost it has now (after corrections) */
  lineCostCents: number;
  costCents: number;
};

/**
 * Product page: what stock-in adjustments (opening stock, found, stocktake extras …) brought in of these variants,
 * newest first — next to the goods receipts in the purchase history.
 */
export async function listStockInHistory(db: TenantTx, variantIds: string[], take = 100): Promise<StockInHistoryRow[]> {
  if (variantIds.length === 0) return [];
  const moves = await db.inventoryMovement.findMany({
    where: { variantId: { in: variantIds }, refType: "ADJUSTMENT", type: "ADJUSTMENT_IN", quantity: { gt: 0 } },
    select: { refId: true, refNo: true, variantId: true, unitCostCents: true, quantity: true, createdAt: true, outlet: { select: { code: true } } },
    orderBy: { createdAt: "desc" },
    take: 5000,
  });
  const rows = new Map<string, StockInHistoryRow>();
  for (const m of moves) {
    const key = `${m.refId}|${m.variantId}|${m.unitCostCents}`;
    const row = rows.get(key);
    if (row) {
      row.quantity += m.quantity;
      continue;
    }
    if (rows.size >= take) continue;
    rows.set(key, {
      key,
      at: m.createdAt.toISOString(),
      adjustmentId: m.refId,
      adjustmentNo: m.refNo,
      reason: "",
      outletCode: m.outlet.code,
      variantId: m.variantId,
      quantity: m.quantity,
      lineCostCents: m.unitCostCents,
      costCents: m.unitCostCents,
    });
  }
  if (rows.size === 0) return [];
  const ids = [...new Set([...rows.values()].map((r) => r.adjustmentId))];
  const [adjustments, corrections] = await Promise.all([
    db.stockAdjustment.findMany({ where: { id: { in: ids } }, select: { id: true, reason: true } }),
    db.costCorrection.findMany({
      where: { kind: "ADJUSTMENT_LINE", adjustmentId: { in: ids }, variantId: { in: variantIds } },
      orderBy: { createdAt: "asc" },
      select: { adjustmentId: true, variantId: true, lineCostCents: true, toCents: true },
    }),
  ]);
  const reasons = new Map(adjustments.map((a) => [a.id, a.reason as string]));
  const current = new Map<string, number>();
  for (const c of corrections) current.set(`${c.adjustmentId}|${c.variantId}|${c.lineCostCents}`, c.toCents);
  return [...rows.values()].map((r) => ({ ...r, reason: reasons.get(r.adjustmentId) ?? "", costCents: current.get(r.key) ?? r.lineCostCents }));
}

export type CostCorrectionItem = {
  id: string;
  kind: "UNIT" | "ADJUSTMENT_LINE";
  at: string;
  by: string;
  label: string;
  identifier: string | null;
  fromCents: number;
  toCents: number;
  unitsChanged: number;
  unitsSkipped: number;
  salesChanged: number;
  saleNumbers: string[];
  transfersChanged: number;
  quantityInStock: number | null;
  averageFromCents: number | null;
  averageToCents: number | null;
  reason: string;
  correctionNo: string | null;
};

/** History of cost corrections of an adjustment's lines, or of one phone (newest first). */
export async function listCostCorrections(db: TenantTx, filter: { adjustmentId?: string; stockUnitId?: string }): Promise<CostCorrectionItem[]> {
  const rows = await db.costCorrection.findMany({
    where: { ...(filter.adjustmentId ? { adjustmentId: filter.adjustmentId } : {}), ...(filter.stockUnitId ? { stockUnitId: filter.stockUnitId } : {}) },
    include: {
      user: { select: { name: true } },
      variant: { include: { product: true } },
      stockUnit: { select: { imei: true, serialNumber: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows.map((c) => ({
    id: c.id,
    kind: c.kind,
    at: c.createdAt.toISOString(),
    by: c.user.name,
    label: variantLabel(c.variant.product.name, c.variant),
    identifier: c.stockUnit ? (c.stockUnit.imei ?? c.stockUnit.serialNumber) : null,
    fromCents: c.fromCents,
    toCents: c.toCents,
    unitsChanged: c.unitsChanged,
    unitsSkipped: c.unitsSkipped,
    salesChanged: c.salesChanged,
    saleNumbers: c.saleNumbers,
    transfersChanged: c.transfersChanged,
    quantityInStock: c.quantityInStock,
    averageFromCents: c.averageFromCents,
    averageToCents: c.averageToCents,
    reason: c.reason,
    correctionNo: c.correctionNo,
  }));
}

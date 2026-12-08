/**
 * Cost corrections — "the cost was wrong from the start" (goods before the invoice, a typo on receiving, a trade-in,
 * opening stock …). One engine for a goods receipt's line (purchasing), a stock-in adjustment's line and a single phone
 * (IMEI page). Everything that still carries the old cost gets the new one:
 * - IMEI: the units (any status) via inventory, the sale lines of sold ones via sales (profit), transfer lines via
 *   transfers (inter-company invoices issued again use them; live ones are listed). Units whose cost was changed
 *   separately are left alone and listed.
 * - Quantity items: which pieces were sold is not known — the part of the delivery estimated still in stock (FIFO)
 *   re-values the average cost; sold pieces keep theirs.
 * Each owning module writes its own tables; this engine only calls their tx functions. See docs/04-business-flows.md §26–27.
 */
import type { TenantTx } from "@/lib/db/tenant";
import {
  correctDeliveryUnitCosts,
  deliveryInStock,
  revaluedAverage,
  setAverageCost,
  type DocumentRef,
} from "@/modules/inventory";
import { correctSoldUnitCosts, soldUnitCostLines } from "@/modules/sales";
import { correctTransferredUnitCosts, transferredUnitCostLines, type LiveIntercompanyInvoice } from "@/modules/transfers";

/** What a corrected line changes (check) / changed (saved). */
export type CostLinePlan = {
  /** The line: goods receipt item id, `${variantId}|${lineCostCents}` of an adjustment, or the unit id */
  key: string;
  description: string;
  sku: string;
  serialized: boolean;
  quantity: number;
  fromCents: number;
  toCents: number;
  /** IMEI: units of the line / that get the new cost / left alone (cost changed separately) */
  units: number;
  unitsToChange: number;
  unitsSkipped: { identifier: string; costCents: number }[];
  /** IMEI: sale lines whose profit is corrected (receipt numbers) / transfer lines corrected */
  saleNumbers: string[];
  salesToChange: number;
  transfersToChange: number;
  /** Quantity items: still in stock (estimate) and the average cost before → after */
  inStock: number | null;
  averageFromCents: number | null;
  averageToCents: number | null;
};

export type CostCorrectionResult = {
  saved: boolean;
  lines: CostLinePlan[];
  /** The ADJ document (reason COST_CHANGE) of the stock side, when saved */
  adjustmentNumber: string | null;
  /** Inter-company invoices issued with the old cost — void them and issue them again */
  intercompanyInvoices: LiveIntercompanyInvoice[];
};

export function emptyPlan(line: Pick<CostLinePlan, "key" | "description" | "sku" | "serialized" | "quantity" | "fromCents" | "toCents"> & { units?: number }): CostLinePlan {
  return {
    ...line,
    units: line.units ?? 0,
    unitsToChange: 0,
    unitsSkipped: [],
    saleNumbers: [],
    salesToChange: 0,
    transfersToChange: 0,
    inStock: null,
    averageFromCents: null,
    averageToCents: null,
  };
}

/** IMEI line: what still carries `fromCents` among these units, their sale lines and transfer lines. */
export async function planUnits(
  tx: TenantTx,
  plan: CostLinePlan,
  stockUnitIds: string[],
  invoices: Map<string, LiveIntercompanyInvoice>,
): Promise<void> {
  plan.units = stockUnitIds.length;
  if (plan.fromCents === plan.toCents || stockUnitIds.length === 0) return;
  const units = await tx.stockUnit.findMany({
    where: { id: { in: stockUnitIds } },
    select: { id: true, imei: true, serialNumber: true, costCents: true },
  });
  plan.unitsToChange = units.filter((u) => u.costCents === plan.fromCents).length;
  plan.unitsSkipped = units
    .filter((u) => u.costCents !== plan.fromCents)
    .map((u) => ({ identifier: u.imei ?? u.serialNumber ?? u.id, costCents: u.costCents }));
  const sold = await soldUnitCostLines(tx, { stockUnitIds, fromCents: plan.fromCents });
  plan.salesToChange = sold.length;
  plan.saleNumbers = [...new Set(sold.map((s) => s.saleNumber))];
  const moved = await transferredUnitCostLines(tx, { stockUnitIds, fromCents: plan.fromCents });
  plan.transfersToChange = moved.itemIds.length;
  for (const inv of moved.liveInvoices) invoices.set(inv.number, inv);
}

/** IMEI line: apply — units, sale lines, transfer lines that still carry `fromCents`. */
export async function applyUnits(
  tx: TenantTx,
  plan: CostLinePlan,
  stockUnitIds: string[],
  input: { ref: DocumentRef; userId: string; note: string },
): Promise<{ unitsChanged: number; unitsSkipped: number; salesChanged: number; saleNumbers: string[]; transfersChanged: number }> {
  if (plan.fromCents === plan.toCents || stockUnitIds.length === 0) {
    return { unitsChanged: 0, unitsSkipped: 0, salesChanged: 0, saleNumbers: [], transfersChanged: 0 };
  }
  const units = await correctDeliveryUnitCosts(tx, {
    stockUnitIds,
    fromCents: plan.fromCents,
    toCents: plan.toCents,
    ref: input.ref,
    userId: input.userId,
    note: input.note,
  });
  const sales = await correctSoldUnitCosts(tx, { stockUnitIds, fromCents: plan.fromCents, toCents: plan.toCents });
  const transfers = await correctTransferredUnitCosts(tx, { stockUnitIds, fromCents: plan.fromCents, toCents: plan.toCents });
  return {
    unitsChanged: units.changed.length,
    unitsSkipped: units.skipped.length,
    salesChanged: sales.count,
    saleNumbers: sales.saleNumbers,
    transfersChanged: transfers.count,
  };
}

/** Quantity line: the part of the delivery (estimated) still in stock and the average it gives. */
export async function planQuantity(
  tx: TenantTx,
  plan: CostLinePlan,
  delivery: { variantId: string; refType: DocumentRef["refType"]; refId: string },
): Promise<void> {
  if (plan.fromCents === plan.toCents) return;
  const stock = await deliveryInStock(tx, { ...delivery, received: plan.quantity });
  plan.inStock = stock.inStock;
  plan.averageFromCents = stock.averageCents;
  plan.averageToCents = revaluedAverage({
    averageCents: stock.averageCents,
    onHand: stock.onHand,
    quantity: stock.inStock,
    deltaCents: plan.toCents - plan.fromCents,
  });
}

/** Quantity line: apply the new average (one COST_CHANGE line in the ledger). */
export async function applyQuantity(
  tx: TenantTx,
  plan: CostLinePlan,
  input: { variantId: string; outletId: string; ref: DocumentRef; userId: string; note: string },
): Promise<void> {
  if (plan.averageFromCents === null || plan.averageToCents === null || plan.averageFromCents === plan.averageToCents) return;
  await setAverageCost(tx, {
    variantId: input.variantId,
    outletId: input.outletId,
    fromCents: plan.averageFromCents,
    toCents: plan.averageToCents,
    ref: input.ref,
    userId: input.userId,
    note: input.note,
  });
}

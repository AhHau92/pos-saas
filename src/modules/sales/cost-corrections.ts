/**
 * "Enter invoice costs" on a goods receipt (purchasing): the delivery's cost was wrong / not known yet. The sale lines of
 * its IMEI units that still carry the old cost get the corrected one, so their profit is right (reports read
 * SaleItem.unitCostCents; refunds and exchanges of those lines follow). Sales own SaleItem — purchasing calls these
 * inside its own transaction.
 */
import type { TenantTx } from "@/lib/db/tenant";

/** Sale lines of these units that still carry `fromCents` (with their receipt no.). */
export async function soldUnitCostLines(
  tx: TenantTx,
  input: { stockUnitIds: string[]; fromCents: number },
): Promise<{ id: string; saleNumber: string }[]> {
  if (input.stockUnitIds.length === 0) return [];
  const items = await tx.saleItem.findMany({
    where: { stockUnitId: { in: input.stockUnitIds }, unitCostCents: input.fromCents },
    select: { id: true, sale: { select: { number: true } } },
    orderBy: { sale: { createdAt: "asc" } },
  });
  return items.map((i) => ({ id: i.id, saleNumber: i.sale.number }));
}

export async function correctSoldUnitCosts(
  tx: TenantTx,
  input: { stockUnitIds: string[]; fromCents: number; toCents: number },
): Promise<{ count: number; saleNumbers: string[] }> {
  if (input.fromCents === input.toCents) return { count: 0, saleNumbers: [] };
  const lines = await soldUnitCostLines(tx, input);
  if (lines.length === 0) return { count: 0, saleNumbers: [] };
  const result = await tx.saleItem.updateMany({
    where: { id: { in: lines.map((l) => l.id) }, unitCostCents: input.fromCents },
    data: { unitCostCents: input.toCents },
  });
  return { count: result.count, saleNumbers: [...new Set(lines.map((l) => l.saleNumber))] };
}

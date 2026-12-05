/**
 * "Enter invoice costs" on a goods receipt (purchasing): transfer lines of the delivery's IMEI units that still carry
 * the old cost get the corrected one — an inter-company invoice issued again then uses it. Invoices already issued are
 * documents: they are listed so a manager can void and issue them again. Transfers own these tables.
 */
import type { TenantTx } from "@/lib/db/tenant";

export type LiveIntercompanyInvoice = { number: string; transferNumber: string };

/** Transfer lines of these units that still carry `fromCents`, and the live inter-company invoices of those transfers. */
export async function transferredUnitCostLines(
  tx: TenantTx,
  input: { stockUnitIds: string[]; fromCents: number },
): Promise<{ itemIds: string[]; liveInvoices: LiveIntercompanyInvoice[] }> {
  if (input.stockUnitIds.length === 0) return { itemIds: [], liveInvoices: [] };
  const items = await tx.stockTransferItem.findMany({
    where: { stockUnitId: { in: input.stockUnitIds }, unitCostCents: input.fromCents },
    select: { id: true, transferId: true },
  });
  const transferIds = [...new Set(items.map((i) => i.transferId))];
  const invoices =
    transferIds.length === 0
      ? []
      : await tx.intercompanyInvoice.findMany({
          where: { transferId: { in: transferIds }, voidedAt: null },
          select: { number: true, transfer: { select: { number: true } } },
          orderBy: { number: "asc" },
        });
  return { itemIds: items.map((i) => i.id), liveInvoices: invoices.map((i) => ({ number: i.number, transferNumber: i.transfer.number })) };
}

export async function correctTransferredUnitCosts(
  tx: TenantTx,
  input: { stockUnitIds: string[]; fromCents: number; toCents: number },
): Promise<{ count: number; liveInvoices: LiveIntercompanyInvoice[] }> {
  if (input.fromCents === input.toCents) return { count: 0, liveInvoices: [] };
  const { itemIds, liveInvoices } = await transferredUnitCostLines(tx, input);
  if (itemIds.length === 0) return { count: 0, liveInvoices };
  const result = await tx.stockTransferItem.updateMany({
    where: { id: { in: itemIds }, unitCostCents: input.fromCents },
    data: { unitCostCents: input.toCents },
  });
  return { count: result.count, liveInvoices };
}

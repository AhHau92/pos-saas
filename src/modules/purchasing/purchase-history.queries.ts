/**
 * Purchase history (product page): when each SKU was bought, from whom and at what cost — every goods receipt line,
 * newest first. Average cost hides the price of each delivery; this keeps it visible. See docs/04-business-flows.md §28.
 */
import type { TenantTx } from "@/lib/db/tenant";

export type PurchaseHistoryRow = {
  /** Goods receipt line */
  id: string;
  at: string;
  variantId: string;
  goodsReceiptNumber: string;
  purchaseOrderId: string;
  purchaseOrderNumber: string;
  supplierName: string;
  supplierInvoiceNo: string | null;
  outletCode: string;
  quantity: number;
  /** Cost each now (after "Enter invoice costs") */
  unitCostCents: number;
  /** The cost it was received at, when it was corrected later; null = never corrected */
  receivedCostCents: number | null;
};

export async function listPurchaseHistory(db: TenantTx, variantIds: string[], take = 100): Promise<PurchaseHistoryRow[]> {
  if (variantIds.length === 0) return [];
  const rows = await db.goodsReceiptItem.findMany({
    where: { variantId: { in: variantIds } },
    include: {
      goodsReceipt: {
        include: {
          purchaseOrder: { select: { id: true, number: true } },
          supplier: { select: { name: true } },
          outlet: { select: { code: true } },
        },
      },
      costChanges: { orderBy: { createdAt: "asc" }, take: 1, select: { fromCents: true } },
    },
    orderBy: [{ goodsReceipt: { receivedAt: "desc" } }, { id: "asc" }],
    take,
  });
  return rows.map((item) => {
    const firstChange = item.costChanges[0];
    return {
      id: item.id,
      at: item.goodsReceipt.receivedAt.toISOString(),
      variantId: item.variantId,
      goodsReceiptNumber: item.goodsReceipt.number,
      purchaseOrderId: item.goodsReceipt.purchaseOrder.id,
      purchaseOrderNumber: item.goodsReceipt.purchaseOrder.number,
      supplierName: item.goodsReceipt.supplier.name,
      supplierInvoiceNo: item.goodsReceipt.supplierInvoiceNo,
      outletCode: item.goodsReceipt.outlet.code,
      quantity: item.quantity,
      unitCostCents: item.unitCostCents,
      receivedCostCents: firstChange && firstChange.fromCents !== item.unitCostCents ? firstChange.fromCents : null,
    };
  });
}

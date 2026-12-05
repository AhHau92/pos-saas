import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { variantLabel, type ConditionValue, type ProductTypeValue } from "@/modules/products";
import { outletCondition, type OutletFilter } from "@/lib/outlet-filter";

export type PurchaseOrderStatusValue = "DRAFT" | "ORDERED" | "PARTIALLY_RECEIVED" | "RECEIVED" | "CANCELLED";

export type PurchaseOrderListItem = {
  id: string;
  number: string;
  status: PurchaseOrderStatusValue;
  supplierName: string;
  outletCode: string;
  totalCents: number;
  itemCount: number;
  orderedQuantity: number;
  receivedQuantity: number;
  expectedAt: string | null;
  createdAt: string;
  /** Something was received at cost 0 (no invoice yet?) — "Enter invoice costs" on the goods receipt */
  missingCost: boolean;
};

export async function listPurchaseOrders(
  db: TenantTx,
  options: OutletFilter & { status?: PurchaseOrderStatusValue; q?: string; take?: number } = {},
): Promise<PurchaseOrderListItem[]> {
  const q = options.q?.trim();
  const rows = await db.purchaseOrder.findMany({
    where: {
      outletId: outletCondition(options),
      status: options.status,
      ...(q
        ? {
            OR: [
              { number: { contains: q, mode: "insensitive" } },
              { supplier: { name: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    include: { supplier: true, outlet: true, items: true, receipts: { select: { items: { select: { unitCostCents: true } } } } },
    orderBy: { createdAt: "desc" },
    take: options.take ?? 200,
  });
  return rows.map((po) => ({
    id: po.id,
    number: po.number,
    status: po.status,
    supplierName: po.supplier.name,
    outletCode: po.outlet.code,
    totalCents: po.totalCents,
    itemCount: po.items.length,
    orderedQuantity: po.items.reduce((s, i) => s + i.quantity, 0),
    receivedQuantity: po.items.reduce((s, i) => s + i.receivedQuantity, 0),
    expectedAt: po.expectedAt ? po.expectedAt.toISOString() : null,
    createdAt: po.createdAt.toISOString(),
    missingCost: po.receipts.some((r) => r.items.some((i) => i.unitCostCents === 0)),
  }));
}

export type PurchaseOrderDetail = {
  id: string;
  number: string;
  status: PurchaseOrderStatusValue;
  supplierId: string;
  supplierName: string;
  outletId: string;
  outletName: string;
  expectedAt: string | null;
  orderedAt: string | null;
  notes: string | null;
  totalCents: number;
  createdBy: string;
  createdAt: string;
  items: {
    id: string;
    variantId: string;
    sku: string;
    label: string;
    productType: ProductTypeValue;
    condition: ConditionValue;
    quantity: number;
    receivedQuantity: number;
    unitCostCents: number;
  }[];
  receipts: {
    id: string;
    number: string;
    receivedAt: string;
    receivedBy: string;
    totalCents: number;
    notes: string | null;
    supplierInvoiceNo: string | null;
    lines: { id: string; sku: string; label: string; serialized: boolean; quantity: number; unitCostCents: number; identifiers: string[] }[];
    /** "Enter invoice costs" history, newest first */
    costChanges: {
      id: string;
      at: string;
      by: string;
      label: string;
      fromCents: number;
      toCents: number;
      unitsChanged: number;
      unitsSkipped: number;
      salesChanged: number;
      transfersChanged: number;
      quantityInStock: number | null;
      averageFromCents: number | null;
      averageToCents: number | null;
      invoiceNo: string | null;
      note: string | null;
      adjustmentNo: string | null;
    }[];
  }[];
};

export async function getPurchaseOrderDetail(db: TenantTx, id: string): Promise<PurchaseOrderDetail> {
  const po = await db.purchaseOrder.findUnique({
    where: { id },
    include: {
      supplier: true,
      outlet: true,
      createdBy: true,
      items: { include: { variant: { include: { product: true } } } },
      receipts: {
        orderBy: { receivedAt: "asc" },
        include: {
          receivedBy: true,
          items: { include: { variant: { include: { product: true } }, stockUnits: true } },
          costChanges: {
            include: { user: { select: { name: true } }, goodsReceiptItem: { include: { variant: { include: { product: true } } } } },
            orderBy: { createdAt: "desc" },
          },
        },
      },
    },
  });
  if (!po) throw new NotFoundError("Purchase order not found");
  return {
    id: po.id,
    number: po.number,
    status: po.status,
    supplierId: po.supplierId,
    supplierName: po.supplier.name,
    outletId: po.outletId,
    outletName: `${po.outlet.code} · ${po.outlet.name}`,
    expectedAt: po.expectedAt ? po.expectedAt.toISOString() : null,
    orderedAt: po.orderedAt ? po.orderedAt.toISOString() : null,
    notes: po.notes,
    totalCents: po.totalCents,
    createdBy: po.createdBy.name,
    createdAt: po.createdAt.toISOString(),
    items: po.items.map((i) => ({
      id: i.id,
      variantId: i.variantId,
      sku: i.variant.sku,
      label: variantLabel(i.variant.product.name, i.variant),
      productType: i.variant.product.type,
      condition: i.variant.condition,
      quantity: i.quantity,
      receivedQuantity: i.receivedQuantity,
      unitCostCents: i.unitCostCents,
    })),
    receipts: po.receipts.map((r) => ({
      id: r.id,
      number: r.number,
      receivedAt: r.receivedAt.toISOString(),
      receivedBy: r.receivedBy.name,
      totalCents: r.totalCents,
      notes: r.notes,
      supplierInvoiceNo: r.supplierInvoiceNo,
      lines: r.items.map((ri) => ({
        id: ri.id,
        sku: ri.variant.sku,
        label: variantLabel(ri.variant.product.name, ri.variant),
        serialized: ri.variant.product.type === "SERIALIZED",
        quantity: ri.quantity,
        unitCostCents: ri.unitCostCents,
        identifiers: ri.stockUnits.map((u) => u.imei ?? u.serialNumber ?? u.id),
      })),
      costChanges: r.costChanges.map((c) => ({
        id: c.id,
        at: c.createdAt.toISOString(),
        by: c.user.name,
        label: variantLabel(c.goodsReceiptItem.variant.product.name, c.goodsReceiptItem.variant),
        fromCents: c.fromCents,
        toCents: c.toCents,
        unitsChanged: c.unitsChanged,
        unitsSkipped: c.unitsSkipped,
        salesChanged: c.salesChanged,
        transfersChanged: c.transfersChanged,
        quantityInStock: c.quantityInStock,
        averageFromCents: c.averageFromCents,
        averageToCents: c.averageToCents,
        invoiceNo: c.invoiceNo,
        note: c.note,
        adjustmentNo: c.adjustmentNo,
      })),
    })),
  };
}

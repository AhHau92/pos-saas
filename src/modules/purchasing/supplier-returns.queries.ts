import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { outletCondition, type OutletFilter } from "@/lib/outlet-filter";
import { variantLabel } from "@/modules/products";
import type {
  SupplierReturnOutcomeValue,
  SupplierReturnReasonValue,
  SupplierReturnStatusValue,
} from "./supplier-returns";

export type SupplierReturnListItem = {
  id: string;
  number: string;
  status: SupplierReturnStatusValue;
  reason: SupplierReturnReasonValue;
  supplierName: string;
  outletCode: string;
  reference: string | null;
  quantity: number;
  costCents: number;
  expectedCreditCents: number;
  creditedCents: number | null;
  createdAt: string;
  settledAt: string | null;
};

export async function listSupplierReturns(
  db: TenantTx,
  options: OutletFilter & { status?: SupplierReturnStatusValue; supplierId?: string; q?: string; take?: number } = {},
): Promise<SupplierReturnListItem[]> {
  const q = options.q?.trim();
  const rows = await db.supplierReturn.findMany({
    where: {
      outletId: outletCondition(options),
      status: options.status,
      supplierId: options.supplierId,
      ...(q
        ? {
            OR: [
              { number: { contains: q, mode: "insensitive" } },
              { reference: { contains: q, mode: "insensitive" } },
              { creditNoteNo: { contains: q, mode: "insensitive" } },
              { supplier: { name: { contains: q, mode: "insensitive" } } },
              { items: { some: { imei: { contains: q, mode: "insensitive" } } } },
            ],
          }
        : {}),
    },
    include: { supplier: true, outlet: true, items: true },
    orderBy: { createdAt: "desc" },
    take: options.take ?? 200,
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    reason: r.reason,
    supplierName: r.supplier.name,
    outletCode: r.outlet.code,
    reference: r.reference,
    quantity: r.items.reduce((s, i) => s + i.quantity, 0),
    costCents: r.costCents,
    expectedCreditCents: r.expectedCreditCents,
    creditedCents: r.creditedCents,
    createdAt: r.createdAt.toISOString(),
    settledAt: r.settledAt ? r.settledAt.toISOString() : null,
  }));
}

/** How many returns are still waiting for the supplier's answer (menu badge). */
export async function countOpenSupplierReturns(db: TenantTx, options: OutletFilter = {}): Promise<number> {
  return db.supplierReturn.count({ where: { status: "SENT", outletId: outletCondition(options) } });
}

export type SupplierReturnDetail = {
  id: string;
  number: string;
  status: SupplierReturnStatusValue;
  reason: SupplierReturnReasonValue;
  supplierId: string;
  supplierName: string;
  supplierPhone: string | null;
  supplierEmail: string | null;
  supplierAddress: string | null;
  outletId: string;
  outletName: string;
  outletCode: string;
  outletAddress: string | null;
  outletPhone: string | null;
  reference: string | null;
  notes: string | null;
  costCents: number;
  expectedCreditCents: number;
  creditedCents: number | null;
  creditNoteNo: string | null;
  settleNote: string | null;
  cancelNote: string | null;
  createdBy: string;
  createdAt: string;
  settledBy: string | null;
  settledAt: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  items: {
    id: string;
    variantId: string;
    stockUnitId: string | null;
    description: string;
    sku: string;
    imei: string | null;
    quantity: number;
    unitCostCents: number;
    creditCents: number;
    fromStock: boolean;
    note: string | null;
    outcome: SupplierReturnOutcomeValue | null;
  }[];
  /** Replacement goods received when settling (IMEI / serial, or "× qty" for quantity products) */
  replacements: { variantId: string; label: string; identifier: string | null; quantity: number; stockUnitId: string | null }[];
};

export async function getSupplierReturnDetail(db: TenantTx, id: string): Promise<SupplierReturnDetail> {
  const r = await db.supplierReturn.findUnique({
    where: { id },
    include: {
      supplier: true,
      outlet: true,
      createdBy: true,
      settledBy: true,
      cancelledBy: true,
      items: { orderBy: { id: "asc" } },
    },
  });
  if (!r) throw new NotFoundError("Supplier return not found");

  const replacementMoves = await db.inventoryMovement.findMany({
    where: { refType: "SUPPLIER_RETURN", refId: r.id, type: "SUPPLIER_REPLACEMENT" },
    include: { stockUnit: true, variant: { include: { product: true } } },
    orderBy: { createdAt: "asc" },
  });

  return {
    id: r.id,
    number: r.number,
    status: r.status,
    reason: r.reason,
    supplierId: r.supplierId,
    supplierName: r.supplier.name,
    supplierPhone: r.supplier.phone,
    supplierEmail: r.supplier.email,
    supplierAddress: r.supplier.address,
    outletId: r.outletId,
    outletName: r.outlet.name,
    outletCode: r.outlet.code,
    outletAddress: r.outlet.address,
    outletPhone: r.outlet.phone,
    reference: r.reference,
    notes: r.notes,
    costCents: r.costCents,
    expectedCreditCents: r.expectedCreditCents,
    creditedCents: r.creditedCents,
    creditNoteNo: r.creditNoteNo,
    settleNote: r.settleNote,
    cancelNote: r.cancelNote,
    createdBy: r.createdBy.name,
    createdAt: r.createdAt.toISOString(),
    settledBy: r.settledBy?.name ?? null,
    settledAt: r.settledAt ? r.settledAt.toISOString() : null,
    cancelledBy: r.cancelledBy?.name ?? null,
    cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
    items: r.items.map((i) => ({
      id: i.id,
      variantId: i.variantId,
      stockUnitId: i.stockUnitId,
      description: i.description,
      sku: i.sku,
      imei: i.imei,
      quantity: i.quantity,
      unitCostCents: i.unitCostCents,
      creditCents: i.creditCents,
      fromStock: i.fromStock,
      note: i.note,
      outcome: i.outcome,
    })),
    replacements: replacementMoves.map((m) => ({
      variantId: m.variantId,
      label: variantLabel(m.variant.product.name, m.variant),
      identifier: m.stockUnit ? (m.stockUnit.imei ?? m.stockUnit.serialNumber) : null,
      quantity: m.quantity,
      stockUnitId: m.stockUnitId,
    })),
  };
}

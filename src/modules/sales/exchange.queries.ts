/** Exchange lookup at the POS and the warranty of a phone (IMEI page). */
import type { TenantTx } from "@/lib/db/tenant";
import { worksAt, type ServiceContext } from "@/lib/service-context";
import { addDays, startOfDay } from "@/lib/time";
import { normalizeIdentifier } from "@/modules/inventory";
import { warrantyState, type WarrantyState } from "./warranty";

export type ExchangeLine = {
  saleItemId: string;
  description: string;
  imei: string | null;
  stockUnitId: string | null;
  quantity: number;
  refundedQuantity: number;
  totalCents: number;
  refundedCents: number;
  warrantyUntil: string | null;
  warranty: WarrantyState;
};

export type ExchangeSaleView = {
  saleId: string;
  number: string;
  createdAt: string;
  outletCode: string;
  /** The buyer on the old sale (the replacement goes to them unless the cashier enters someone else) */
  customer: { id: string; name: string; phone: string | null; email: string | null } | null;
  /** Why it cannot be exchanged here (null = it can) */
  problem: string | null;
  /** Lines with something left to bring back */
  lines: ExchangeLine[];
  /** The line of the scanned IMEI */
  matchedSaleItemId: string | null;
};

/** Find a sale by its receipt number or by an IMEI / serial number that was sold on it. */
export async function findExchangeSale(
  db: TenantTx,
  ctx: Pick<ServiceContext, "outletIds">,
  query: string,
): Promise<ExchangeSaleView | null> {
  const q = query.trim();
  if (!q) return null;
  let saleId: string | null = null;
  let matchedSaleItemId: string | null = null;

  const byNumber = await db.sale.findFirst({ where: { number: { equals: q, mode: "insensitive" } }, select: { id: true } });
  if (byNumber) saleId = byNumber.id;
  else {
    const id = normalizeIdentifier(q);
    if (!/^[A-Z0-9]{5,40}$/.test(id)) return null;
    const items = await db.saleItem.findMany({
      where: { OR: [{ imei: id }, { stockUnit: { is: { OR: [{ imei: id }, { imei2: id }, { serialNumber: id }] } } }] },
      include: { sale: { select: { id: true, createdAt: true } } },
      orderBy: { sale: { createdAt: "desc" } },
      take: 10,
    });
    // the latest sale of it that still has it (not refunded)
    const item = items.find((i) => i.refundedQuantity < i.quantity) ?? items[0];
    if (!item) return null;
    saleId = item.saleId;
    matchedSaleItemId = item.id;
  }

  const sale = await db.sale.findUnique({
    where: { id: saleId },
    include: { outlet: true, customer: true, items: { orderBy: { id: "asc" } } },
  });
  if (!sale) return null;
  let problem: string | null = null;
  if (sale.kind !== "RETAIL") problem = "This is a company invoice — issue a credit note and a new invoice instead";
  else if (sale.status === "REFUNDED") problem = `${sale.number} is fully refunded already`;
  else if (!worksAt(ctx, sale.outletId)) problem = `Sold at ${sale.outlet.code} — the exchange is done by staff of ${sale.outlet.code}`;
  const now = new Date();
  return {
    saleId: sale.id,
    number: sale.number,
    createdAt: sale.createdAt.toISOString(),
    outletCode: sale.outlet.code,
    customer: sale.customer
      ? { id: sale.customer.id, name: sale.customer.name, phone: sale.customer.phone, email: sale.customer.email }
      : null,
    problem,
    matchedSaleItemId,
    lines: sale.items
      .filter((i) => i.refundedQuantity < i.quantity)
      .map((i) => ({
        saleItemId: i.id,
        description: i.description,
        imei: i.imei,
        stockUnitId: i.stockUnitId,
        quantity: i.quantity,
        refundedQuantity: i.refundedQuantity,
        totalCents: i.totalCents,
        refundedCents: i.refundedCents,
        warrantyUntil: i.warrantyUntil?.toISOString() ?? null,
        warranty: warrantyState(i.warrantyUntil, now),
      })),
  };
}

export type UnitWarranty = {
  sales: {
    saleId: string;
    number: string;
    soldAt: string;
    outletCode: string;
    customerName: string | null;
    description: string;
    warrantyDays: number | null;
    warrantyUntil: string | null;
    warranty: WarrantyState;
    /** Brought back (refund / exchange) */
    returned: boolean;
  }[];
  repairs: {
    repairId: string;
    number: string;
    collectedAt: string;
    warrantyDays: number;
    warrantyUntil: string;
    warranty: WarrantyState;
  }[];
};

/** Warranty of a phone: when we sold it (and until when), and repairs we did on it. */
export async function getUnitWarranty(db: TenantTx, unit: { id: string; imei: string | null; imei2?: string | null; serialNumber: string | null }): Promise<UnitWarranty> {
  const identifiers = [unit.imei, unit.imei2, unit.serialNumber].filter((x): x is string => Boolean(x));
  const [items, repairs] = await Promise.all([
    db.saleItem.findMany({
      where: { stockUnitId: unit.id },
      include: { sale: { include: { outlet: true, customer: true } } },
      orderBy: { sale: { createdAt: "desc" } },
      take: 10,
    }),
    identifiers.length > 0
      ? db.repairJob.findMany({
          where: { identifier: { in: identifiers }, collectedAt: { not: null }, outcome: "REPAIRED", warrantyDays: { gt: 0 } },
          orderBy: { collectedAt: "desc" },
          take: 10,
        })
      : Promise.resolve([]),
  ]);
  const now = new Date();
  return {
    sales: items.map((i) => ({
      saleId: i.saleId,
      number: i.sale.number,
      soldAt: i.sale.createdAt.toISOString(),
      outletCode: i.sale.outlet.code,
      customerName: i.sale.customer?.name ?? null,
      description: i.description,
      warrantyDays: i.warrantyDays,
      warrantyUntil: i.warrantyUntil?.toISOString() ?? null,
      warranty: warrantyState(i.warrantyUntil, now),
      returned: i.refundedQuantity >= i.quantity,
    })),
    repairs: repairs.map((r) => {
      const until = addDays(startOfDay(r.collectedAt!), r.warrantyDays!);
      return {
        repairId: r.id,
        number: r.number,
        collectedAt: r.collectedAt!.toISOString(),
        warrantyDays: r.warrantyDays!,
        warrantyUntil: until.toISOString(),
        warranty: warrantyState(until, now),
      };
    }),
  };
}

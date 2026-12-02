import type { Prisma } from "@/generated/tenant/client";
import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { normalizeIdentifier } from "@/modules/inventory";
import { outletCondition, type OutletFilter } from "@/lib/outlet-filter";

export type SaleStatusValue = "COMPLETED" | "PARTIALLY_REFUNDED" | "REFUNDED";

export type SaleListItem = {
  id: string;
  number: string;
  status: SaleStatusValue;
  outletCode: string;
  cashier: string;
  /** RETAIL receipt or B2B INVOICE */
  kind: "RETAIL" | "INVOICE";
  /** Salespeople of the lines other than the cashier (empty: the cashier sold it all) */
  soldBy: string[];
  customer: string | null;
  itemCount: number;
  totalCents: number;
  refundedCents: number;
  createdAt: string;
};

/**
 * Sales list. A search (receipt no., customer, phone, IMEI) looks through all dates — from / to are ignored —
 * so a warranty check ("when did we sell this IMEI?") works without changing the dates.
 */
export async function listSales(
  db: TenantTx,
  options: OutletFilter & { from?: Date; to?: Date; q?: string; take?: number } = {},
): Promise<SaleListItem[]> {
  const q = options.q?.trim();
  const where: Prisma.SaleWhereInput = {
    outletId: outletCondition(options),
    createdAt: !q && (options.from || options.to) ? { gte: options.from, lt: options.to } : undefined,
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: "insensitive" } },
            { customer: { name: { contains: q, mode: "insensitive" } } },
            { customer: { phone: { contains: q.replace(/[\s-]/g, "") } } },
            { items: { some: { imei: { contains: normalizeIdentifier(q) } } } },
          ],
        }
      : {}),
  };
  const rows = await db.sale.findMany({
    where,
    include: { outlet: true, cashier: true, customer: true, items: { include: { salesperson: { select: { name: true } } } } },
    orderBy: { createdAt: "desc" },
    take: options.take ?? 200,
  });
  return rows.map((s) => ({
    id: s.id,
    number: s.number,
    status: s.status,
    outletCode: s.outlet.code,
    cashier: s.cashier.name,
    kind: s.kind,
    soldBy: [...new Set(s.items.map((i) => i.salesperson?.name ?? s.cashier.name))].filter((name) => name !== s.cashier.name),
    customer: s.customer ? s.customer.name : null,
    itemCount: s.items.reduce((sum, i) => sum + i.quantity, 0),
    totalCents: s.totalCents,
    refundedCents: s.refundedCents,
    createdAt: s.createdAt.toISOString(),
  }));
}

export type SaleDetail = {
  id: string;
  number: string;
  /** RETAIL receipt or B2B INVOICE (see getInvoiceInfo) */
  kind: "RETAIL" | "INVOICE";
  status: SaleStatusValue;
  createdAt: string;
  outlet: { id: string; code: string; name: string; address: string | null; phone: string | null };
  cashier: string;
  customer: { id: string; name: string; phone: string | null; email: string | null } | null;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  paidCents: number;
  changeCents: number;
  refundedCents: number;
  taxRateBps: number;
  taxInclusive: boolean;
  /** Snapshots taken at checkout */
  currency: string;
  taxName: string;
  printCount: number;
  receiptEmail: string | null;
  notes: string | null;
  items: {
    id: string;
    variantId: string;
    stockUnitId: string | null;
    description: string;
    sku: string;
    imei: string | null;
    quantity: number;
    unitPriceCents: number;
    discountCents: number;
    taxCents: number;
    totalCents: number;
    unitCostCents: number;
    refundedQuantity: number;
    refundedCents: number;
    /** Who got the credit for the line (older sales: the cashier) */
    salesperson: string;
    /** Last day of the warranty given with this line (null = none / sold before warranties were recorded) */
    warrantyUntil: string | null;
  }[];
  payments: { id: string; methodName: string; amountCents: number; tenderedCents: number | null; reference: string | null }[];
  refunds: {
    id: string;
    number: string;
    createdAt: string;
    methodName: string;
    totalCents: number;
    /** Exchange: the part that paid for the replacement (no money moved for it), and that sale */
    exchangeCents: number;
    exchangeSale: { id: string; number: string } | null;
    reason: string | null;
    createdBy: string;
    items: { description: string; quantity: number; amountCents: number; disposition: string }[];
  }[];
  /** This sale is a replacement: the refund of what was brought back, and its sale */
  exchangeFrom: { refundNumber: string; saleId: string; saleNumber: string; creditCents: number; paidBackCents: number; paidBackMethod: string | null } | null;
  /** Trade-in taken as part payment (换购), if any */
  tradeIn: { id: string; number: string; creditCents: number } | null;
  /** E-receipt history, newest first */
  receiptEmails: { id: string; toEmail: string; status: "SENT" | "FAILED"; error: string | null; sentBy: string | null; createdAt: string }[];
};

export async function getSaleDetail(db: TenantTx, id: string): Promise<SaleDetail> {
  const s = await db.sale.findUnique({
    where: { id },
    include: {
      outlet: true,
      cashier: true,
      customer: true,
      items: { orderBy: { id: "asc" }, include: { salesperson: { select: { name: true } } } },
      payments: { orderBy: { createdAt: "asc" } },
      refunds: {
        orderBy: { createdAt: "asc" },
        include: { createdBy: true, items: { include: { saleItem: true } }, exchangeSale: { select: { id: true, number: true } } },
      },
      exchangeRefund: { include: { sale: { select: { id: true, number: true } }, paymentMethod: true } },
      receiptEmails: { orderBy: { createdAt: "desc" }, take: 20, include: { sentBy: true } },
      tradeIn: { select: { id: true, number: true, totalCents: true } },
    },
  });
  if (!s) throw new NotFoundError("Sale not found");
  return {
    id: s.id,
    number: s.number,
    kind: s.kind,
    status: s.status,
    createdAt: s.createdAt.toISOString(),
    outlet: { id: s.outlet.id, code: s.outlet.code, name: s.outlet.name, address: s.outlet.address, phone: s.outlet.phone },
    cashier: s.cashier.name,
    customer: s.customer ? { id: s.customer.id, name: s.customer.name, phone: s.customer.phone, email: s.customer.email } : null,
    subtotalCents: s.subtotalCents,
    discountCents: s.discountCents,
    taxCents: s.taxCents,
    totalCents: s.totalCents,
    paidCents: s.paidCents,
    changeCents: s.changeCents,
    refundedCents: s.refundedCents,
    taxRateBps: s.taxRateBps,
    taxInclusive: s.taxInclusive,
    currency: s.currency,
    taxName: s.taxName,
    printCount: s.printCount,
    receiptEmail: s.receiptEmail,
    notes: s.notes,
    items: s.items.map((i) => ({
      id: i.id,
      variantId: i.variantId,
      stockUnitId: i.stockUnitId,
      description: i.description,
      sku: i.sku,
      imei: i.imei,
      quantity: i.quantity,
      unitPriceCents: i.unitPriceCents,
      discountCents: i.discountCents,
      taxCents: i.taxCents,
      totalCents: i.totalCents,
      unitCostCents: i.unitCostCents,
      refundedQuantity: i.refundedQuantity,
      refundedCents: i.refundedCents,
      salesperson: i.salesperson?.name ?? s.cashier.name,
      warrantyUntil: i.warrantyUntil?.toISOString() ?? null,
    })),
    payments: s.payments.map((p) => ({
      id: p.id,
      methodName: p.methodName,
      amountCents: p.amountCents,
      tenderedCents: p.tenderedCents,
      reference: p.reference,
    })),
    refunds: s.refunds.map((r) => ({
      id: r.id,
      number: r.number,
      createdAt: r.createdAt.toISOString(),
      methodName: r.methodName,
      totalCents: r.totalCents,
      exchangeCents: r.exchangeCents,
      exchangeSale: r.exchangeSale ? { id: r.exchangeSale.id, number: r.exchangeSale.number } : null,
      reason: r.reason,
      createdBy: r.createdBy.name,
      items: r.items.map((ri) => ({
        description: ri.saleItem.description,
        quantity: ri.quantity,
        amountCents: ri.amountCents,
        disposition: ri.disposition,
      })),
    })),
    tradeIn: s.tradeIn ? { id: s.tradeIn.id, number: s.tradeIn.number, creditCents: s.tradeIn.totalCents } : null,
    exchangeFrom: s.exchangeRefund
      ? {
          refundNumber: s.exchangeRefund.number,
          saleId: s.exchangeRefund.sale.id,
          saleNumber: s.exchangeRefund.sale.number,
          creditCents: s.exchangeRefund.totalCents,
          paidBackCents: s.exchangeRefund.totalCents - s.exchangeRefund.exchangeCents,
          paidBackMethod: s.exchangeRefund.paymentMethod.isExchange ? null : s.exchangeRefund.methodName,
        }
      : null,
    receiptEmails: s.receiptEmails.map((e) => ({
      id: e.id,
      toEmail: e.toEmail,
      status: e.status,
      error: e.error,
      sentBy: e.sentBy?.name ?? null,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

/** The outlet a sale belongs to (null = no such sale) — for access checks on receipt pages. */
export async function getSaleOutletId(db: TenantTx, id: string): Promise<string | null> {
  const sale = await db.sale.findUnique({ where: { id }, select: { outletId: true } });
  return sale?.outletId ?? null;
}

export type LastSoldPrice = { unitPriceCents: number; soldAt: string; outletCode: string; number: string };

/** POS guide for products without a fixed price: what the latest one sold for (after discount). */
export async function lastSoldPrice(db: TenantTx, variantId: string): Promise<LastSoldPrice | null> {
  const item = await db.saleItem.findFirst({
    where: { variantId, quantity: { gt: 0 }, sale: { kind: "RETAIL" } },
    include: { sale: { include: { outlet: true } } },
    orderBy: { sale: { createdAt: "desc" } },
  });
  if (!item) return null;
  return {
    unitPriceCents: Math.round(item.totalCents / item.quantity),
    soldAt: item.sale.createdAt.toISOString(),
    outletCode: item.sale.outlet.code,
    number: item.sale.number,
  };
}

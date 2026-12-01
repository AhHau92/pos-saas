import type { Prisma } from "@/generated/tenant/client";
import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { netDeposit, type OrderStatusValue } from "./orders";

export type OrderListItem = {
  id: string;
  number: string;
  status: OrderStatusValue;
  createdAt: string;
  outletCode: string;
  customer: { id: string; name: string; phone: string | null };
  description: string;
  /** IMEI / serial of the reserved phone; null = pre-order not arrived yet (or accessory) */
  identifier: string | null;
  serialized: boolean;
  priceCents: number;
  depositCents: number;
  holdUntil: string | null;
};

export async function listOrders(
  db: TenantTx,
  options: { outletId?: string; status?: OrderStatusValue; q?: string; take?: number } = {},
): Promise<OrderListItem[]> {
  const q = options.q?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  const where: Prisma.CustomerOrderWhereInput = {
    outletId: options.outletId,
    status: options.status,
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
            { customer: { name: { contains: q, mode: "insensitive" } } },
            ...(digits.length >= 3 ? [{ customer: { phone: { contains: digits.length > 8 ? digits.slice(-8) : digits } } }] : []),
            ...(digits.length >= 5 ? [{ stockUnit: { imei: { contains: digits } } }] : []),
          ],
        }
      : {}),
  };
  const rows = await db.customerOrder.findMany({
    where,
    include: {
      outlet: true,
      customer: true,
      stockUnit: true,
      payments: { select: { kind: true, amountCents: true } },
      variant: { include: { product: true } },
    },
    orderBy: [{ createdAt: "desc" }],
    take: options.take ?? 300,
  });
  return rows.map((o) => ({
    id: o.id,
    number: o.number,
    status: o.status,
    createdAt: o.createdAt.toISOString(),
    outletCode: o.outlet.code,
    customer: { id: o.customer.id, name: o.customer.name, phone: o.customer.phone },
    description: o.description,
    identifier: o.stockUnit ? (o.stockUnit.imei ?? o.stockUnit.serialNumber) : null,
    serialized: o.variant.product.type === "SERIALIZED",
    priceCents: o.priceCents,
    depositCents: netDeposit(o.payments),
    holdUntil: o.holdUntil?.toISOString() ?? null,
  }));
}

export type OrderDetail = OrderListItem & {
  outletId: string;
  outletName: string;
  outletAddress: string | null;
  outletPhone: string | null;
  customerEmail: string | null;
  variantId: string;
  sku: string;
  stockUnitId: string | null;
  notes: string | null;
  createdBy: string;
  sale: { id: string; number: string } | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  forfeitedCents: number;
  payments: {
    id: string;
    kind: "DEPOSIT" | "REFUND";
    methodName: string;
    amountCents: number;
    taxCents: number;
    reference: string | null;
    createdAt: string;
    createdBy: string;
  }[];
  depositTaxCents: number;
  /** Changes made to the order (item, price, keep-until, notes), oldest first */
  changes: { id: string; summary: string; user: string; createdAt: string }[];
};

export async function getOrderDetail(db: TenantTx, id: string): Promise<OrderDetail> {
  const o = await db.customerOrder.findUnique({
    where: { id },
    include: {
      outlet: true,
      customer: true,
      stockUnit: true,
      variant: { include: { product: true } },
      sale: true,
      createdBy: true,
      cancelledBy: true,
      payments: { include: { createdBy: true }, orderBy: { createdAt: "asc" } },
      changes: { include: { user: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!o) throw new NotFoundError("Order not found");
  return {
    id: o.id,
    number: o.number,
    status: o.status,
    createdAt: o.createdAt.toISOString(),
    outletId: o.outletId,
    outletCode: o.outlet.code,
    outletName: o.outlet.name,
    outletAddress: o.outlet.address,
    outletPhone: o.outlet.phone,
    customerEmail: o.customer.email,
    customer: { id: o.customer.id, name: o.customer.name, phone: o.customer.phone },
    description: o.description,
    variantId: o.variantId,
    sku: o.variant.sku,
    stockUnitId: o.stockUnitId,
    identifier: o.stockUnit ? (o.stockUnit.imei ?? o.stockUnit.serialNumber) : null,
    serialized: o.variant.product.type === "SERIALIZED",
    priceCents: o.priceCents,
    depositCents: netDeposit(o.payments),
    depositTaxCents: o.payments.reduce((s, p) => s + (p.kind === "DEPOSIT" ? p.taxCents : -p.taxCents), 0),
    holdUntil: o.holdUntil?.toISOString() ?? null,
    notes: o.notes,
    createdBy: o.createdBy.name,
    sale: o.sale ? { id: o.sale.id, number: o.sale.number } : null,
    completedAt: o.completedAt?.toISOString() ?? null,
    cancelledAt: o.cancelledAt?.toISOString() ?? null,
    cancelledBy: o.cancelledBy?.name ?? null,
    cancelReason: o.cancelReason,
    forfeitedCents: o.forfeitedCents,
    payments: o.payments.map((p) => ({
      id: p.id,
      kind: p.kind,
      methodName: p.methodName,
      amountCents: p.amountCents,
      taxCents: p.taxCents,
      reference: p.reference,
      createdAt: p.createdAt.toISOString(),
      createdBy: p.createdBy.name,
    })),
    changes: o.changes.map((c) => ({ id: c.id, summary: c.summary, user: c.user.name, createdAt: c.createdAt.toISOString() })),
  };
}

/** What the POS needs to collect an order: the cart line, the customer and the deposit. */
export type PosOrder = {
  id: string;
  number: string;
  customer: { id: string; name: string; phone: string | null; email: string | null };
  depositCents: number;
  line: {
    variantId: string;
    stockUnitId: string | null;
    identifier: string | null;
    label: string;
    sku: string;
    productType: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE";
    priceCents: number;
  };
};

/** null when the order cannot be collected here (wrong outlet, not open, phone not assigned yet). */
export async function getOrderForPos(db: TenantTx, id: string, outletId: string): Promise<{ order: PosOrder | null; problem: string | null }> {
  const o = await db.customerOrder.findUnique({
    where: { id },
    include: { customer: true, stockUnit: true, payments: true, variant: { include: { product: true } }, outlet: true },
  });
  if (!o) return { order: null, problem: "Order not found" };
  if (o.status !== "OPEN") return { order: null, problem: `Order ${o.number} is ${o.status === "COMPLETED" ? "already collected" : "cancelled"}` };
  if (o.outletId !== outletId) return { order: null, problem: `Order ${o.number} is at ${o.outlet.code} — switch to that outlet to collect it` };
  if (o.variant.product.type === "SERIALIZED" && !o.stockUnit) {
    return { order: null, problem: `Order ${o.number}: assign the phone first (it has not arrived yet)` };
  }
  return {
    problem: null,
    order: {
      id: o.id,
      number: o.number,
      customer: { id: o.customer.id, name: o.customer.name, phone: o.customer.phone, email: o.customer.email },
      depositCents: netDeposit(o.payments),
      line: {
        variantId: o.variantId,
        stockUnitId: o.stockUnitId,
        identifier: o.stockUnit ? (o.stockUnit.imei ?? o.stockUnit.serialNumber) : null,
        label: o.description,
        sku: o.variant.sku,
        productType: o.variant.product.type,
        priceCents: o.priceCents,
      },
    },
  };
}

export type OpenOrderSummary = { open: number; overdue: number; waitingForStock: number; depositsCents: number };

/** Dashboard: open orders at these outlets. */
export async function getOpenOrderSummary(db: TenantTx, outletIds: string[], now: Date = new Date()): Promise<OpenOrderSummary> {
  const rows = await db.customerOrder.findMany({
    where: { status: "OPEN", outletId: { in: outletIds } },
    select: { holdUntil: true, stockUnitId: true, variant: { select: { product: { select: { type: true } } } }, payments: { select: { kind: true, amountCents: true } } },
  });
  return {
    open: rows.length,
    overdue: rows.filter((r) => r.holdUntil && r.holdUntil < now).length,
    waitingForStock: rows.filter((r) => !r.stockUnitId && r.variant.product.type === "SERIALIZED").length,
    depositsCents: rows.reduce((s, r) => s + netDeposit(r.payments), 0),
  };
}

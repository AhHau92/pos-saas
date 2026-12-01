import type { Prisma } from "@/generated/tenant/client";
import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { netDeposit, orderItemReady, type OrderKindValue, type OrderStatusValue } from "./orders";
import { outletCondition, type OutletFilter } from "@/lib/outlet-filter";

/** One item of an order, as the pages show it. */
export type OrderItemView = {
  id: string;
  variantId: string;
  sku: string;
  description: string;
  /** IMEI / serial product */
  serialized: boolean;
  /** The reserved phone (null = not assigned yet) */
  stockUnitId: string | null;
  identifier: string | null;
  quantity: number;
  /** Quantity products: how many are set aside from stock */
  reservedQuantity: number;
  unitPriceCents: number;
  /** Phone reserved / quantity set aside */
  ready: boolean;
};

export type OrderListItem = {
  id: string;
  number: string;
  kind: OrderKindValue;
  status: OrderStatusValue;
  createdAt: string;
  outletCode: string;
  customer: { id: string; name: string; phone: string | null };
  /** e.g. "iPhone 16 Pro 256GB Black Titanium + 1 more" */
  description: string;
  items: OrderItemView[];
  priceCents: number;
  depositCents: number;
  holdUntil: string | null;
};

type ItemRow = {
  id: string;
  variantId: string;
  stockUnitId: string | null;
  quantity: number;
  reservedQuantity: number;
  description: string;
  unitPriceCents: number;
  stockUnit: { imei: string | null; serialNumber: string | null } | null;
  variant: { sku: string; product: { type: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE" } };
};

function toItemView(i: ItemRow): OrderItemView {
  const serialized = i.variant.product.type === "SERIALIZED";
  return {
    id: i.id,
    variantId: i.variantId,
    sku: i.variant.sku,
    description: i.description,
    serialized,
    stockUnitId: i.stockUnitId,
    identifier: i.stockUnit ? (i.stockUnit.imei ?? i.stockUnit.serialNumber) : null,
    quantity: i.quantity,
    reservedQuantity: i.reservedQuantity,
    unitPriceCents: i.unitPriceCents,
    ready: orderItemReady({ serialized, stockUnitId: i.stockUnitId, quantity: i.quantity, reservedQuantity: i.reservedQuantity }),
  };
}

export async function listOrders(
  db: TenantTx,
  options: OutletFilter & { kind?: OrderKindValue; status?: OrderStatusValue; q?: string; take?: number } = {},
): Promise<OrderListItem[]> {
  const q = options.q?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  const where: Prisma.CustomerOrderWhereInput = {
    kind: options.kind,
    outletId: outletCondition(options),
    status: options.status,
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
            { items: { some: { description: { contains: q, mode: "insensitive" } } } },
            { customer: { name: { contains: q, mode: "insensitive" } } },
            ...(digits.length >= 3 ? [{ customer: { phone: { contains: digits.length > 8 ? digits.slice(-8) : digits } } }] : []),
            ...(digits.length >= 5 ? [{ items: { some: { stockUnit: { imei: { contains: digits } } } } }] : []),
            ...(q.length >= 4 ? [{ items: { some: { stockUnit: { serialNumber: { contains: q, mode: "insensitive" as const } } } } }] : []),
          ],
        }
      : {}),
  };
  const rows = await db.customerOrder.findMany({
    where,
    include: {
      outlet: true,
      customer: true,
      payments: { select: { kind: true, amountCents: true } },
      items: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: { stockUnit: { select: { imei: true, serialNumber: true } }, variant: { select: { sku: true, product: { select: { type: true } } } } },
      },
    },
    orderBy: [{ createdAt: "desc" }],
    take: options.take ?? 300,
  });
  return rows.map((o) => ({
    id: o.id,
    number: o.number,
    kind: o.kind,
    status: o.status,
    createdAt: o.createdAt.toISOString(),
    outletCode: o.outlet.code,
    customer: { id: o.customer.id, name: o.customer.name, phone: o.customer.phone },
    description: o.description,
    items: o.items.map(toItemView),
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
  /** Changes made to the order (items, prices, keep-until, notes, items arrived), oldest first */
  changes: { id: string; summary: string; user: string; createdAt: string }[];
};

export async function getOrderDetail(db: TenantTx, id: string): Promise<OrderDetail> {
  const o = await db.customerOrder.findUnique({
    where: { id },
    include: {
      outlet: true,
      customer: true,
      sale: true,
      createdBy: true,
      cancelledBy: true,
      items: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: { stockUnit: { select: { imei: true, serialNumber: true } }, variant: { select: { sku: true, product: { select: { type: true } } } } },
      },
      payments: { include: { createdBy: true }, orderBy: { createdAt: "asc" } },
      changes: { include: { user: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!o) throw new NotFoundError("Order not found");
  return {
    id: o.id,
    number: o.number,
    kind: o.kind,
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
    items: o.items.map(toItemView),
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

/** One cart line of an order collected at the POS (price agreed, locked). */
export type PosOrderLine = {
  itemId: string;
  variantId: string;
  stockUnitId: string | null;
  identifier: string | null;
  label: string;
  sku: string;
  productType: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE";
  quantity: number;
  priceCents: number;
};

/** What the POS needs to collect an order: its cart lines, the customer and the deposit. */
export type PosOrder = {
  id: string;
  number: string;
  kind: OrderKindValue;
  customer: { id: string; name: string; phone: string | null; email: string | null };
  depositCents: number;
  lines: PosOrderLine[];
};

/** null when the order cannot be collected here (wrong outlet, not open, a phone not assigned yet). */
export async function getOrderForPos(db: TenantTx, id: string, outletId: string): Promise<{ order: PosOrder | null; problem: string | null }> {
  const o = await db.customerOrder.findUnique({
    where: { id },
    include: { customer: true, payments: true, outlet: true, items: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        include: { stockUnit: { select: { imei: true, serialNumber: true } }, variant: { select: { sku: true, product: { select: { type: true } } } } },
      } },
  });
  if (!o) return { order: null, problem: "Reservation / pre-order not found" };
  if (o.status !== "OPEN") return { order: null, problem: `${o.number} is ${o.status === "COMPLETED" ? "already collected" : "cancelled"}` };
  if (o.outletId !== outletId) return { order: null, problem: `${o.number} is at ${o.outlet.code} — switch to that outlet to collect it` };
  if (o.items.length === 0) return { order: null, problem: `${o.number} has no items` };
  const waiting = o.items.filter((i) => i.variant.product.type === "SERIALIZED" && !i.stockUnitId);
  if (waiting.length > 0) {
    return { order: null, problem: `${o.number}: assign the phone for ${waiting.map((i) => i.description).join(", ")} first (not arrived yet)` };
  }
  return {
    problem: null,
    order: {
      id: o.id,
      number: o.number,
      kind: o.kind,
      customer: { id: o.customer.id, name: o.customer.name, phone: o.customer.phone, email: o.customer.email },
      depositCents: netDeposit(o.payments),
      lines: o.items.map((i) => ({
        itemId: i.id,
        variantId: i.variantId,
        stockUnitId: i.stockUnitId,
        identifier: i.stockUnit ? (i.stockUnit.imei ?? i.stockUnit.serialNumber) : null,
        label: i.description,
        sku: i.variant.sku,
        productType: i.variant.product.type,
        quantity: i.quantity,
        priceCents: i.unitPriceCents,
      })),
    },
  };
}

export type OpenOrderSummary = {
  reservations: { open: number; overdue: number; depositsCents: number };
  /** waiting = an item has not arrived yet; ready = everything arrived, can be collected */
  preorders: { open: number; waiting: number; ready: number; depositsCents: number };
};

/** Dashboard: open reservations and pre-orders at these outlets. */
export async function getOpenOrderSummary(db: TenantTx, outletIds: string[], now: Date = new Date()): Promise<OpenOrderSummary> {
  const rows = await db.customerOrder.findMany({
    where: { status: "OPEN", outletId: { in: outletIds } },
    select: {
      kind: true,
      holdUntil: true,
      payments: { select: { kind: true, amountCents: true } },
      items: { select: { stockUnitId: true, quantity: true, reservedQuantity: true, variant: { select: { product: { select: { type: true } } } } } },
    },
  });
  const reservations = rows.filter((r) => r.kind === "RESERVE");
  const preorders = rows.filter((r) => r.kind === "PREORDER");
  const waiting = (r: (typeof rows)[number]) =>
    r.items.some(
      (i) => !orderItemReady({ serialized: i.variant.product.type === "SERIALIZED", stockUnitId: i.stockUnitId, quantity: i.quantity, reservedQuantity: i.reservedQuantity }),
    );
  return {
    reservations: {
      open: reservations.length,
      overdue: reservations.filter((r) => r.holdUntil && r.holdUntil < now).length,
      depositsCents: reservations.reduce((s, r) => s + netDeposit(r.payments), 0),
    },
    preorders: {
      open: preorders.length,
      waiting: preorders.filter(waiting).length,
      ready: preorders.filter((r) => !waiting(r)).length,
      depositsCents: preorders.reduce((s, r) => s + netDeposit(r.payments), 0),
    },
  };
}

/** Sidebar: how many reservations / pre-orders are still open at this outlet. */
export async function getOpenOrderCounts(db: TenantTx, outletId: string): Promise<{ reservations: number; preorders: number }> {
  const rows = (await db.customerOrder.groupBy({
    by: ["kind"],
    where: { status: "OPEN", outletId },
    _count: { _all: true },
  })) as { kind: OrderKindValue; _count: { _all: number } }[];
  const count = (kind: OrderKindValue) => rows.find((r) => r.kind === kind)?._count._all ?? 0;
  return { reservations: count("RESERVE"), preorders: count("PREORDER") };
}

/** Which page an order lives on (old /orders/[id] links redirect there). */
export async function findOrderKind(db: TenantTx, id: string): Promise<OrderKindValue | null> {
  const row = await db.customerOrder.findUnique({ where: { id }, select: { kind: true } });
  return row?.kind ?? null;
}

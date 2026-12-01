import type { Prisma } from "@/generated/tenant/client";
import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { normalizePhone } from "./customers.service";
import { netDeposit } from "./orders";
import { repairTotals, type RepairStatusValue } from "./repairs";
import { outletWhere, type OutletFilter } from "@/lib/outlet-filter";

export type CustomerListItem = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  salesCount: number;
  /** Sales minus refunds, incl. GST */
  spentCents: number;
  lastPurchaseAt: string | null;
  createdAt: string;
};

/** Customers with their purchase totals. Search: name, phone (spaces ignored) or email. */
export async function listCustomers(db: TenantTx, options: { q?: string; take?: number } = {}): Promise<CustomerListItem[]> {
  const q = options.q?.trim();
  // "+65 9123 4567", "9123 4567" and "91234567" all find the same customer (last 8 digits)
  const digits = q ? (normalizePhone(q) ?? "").replace(/\D/g, "") : "";
  const phoneKey = digits.length > 8 ? digits.slice(-8) : digits;
  const where: Prisma.CustomerWhereInput = q
    ? {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          ...(phoneKey.length >= 3 ? [{ phone: { contains: phoneKey } }] : []),
          { email: { contains: q, mode: "insensitive" } },
        ],
      }
    : {};
  const rows = await db.customer.findMany({ where, orderBy: { updatedAt: "desc" }, take: options.take ?? 200 });
  const ids = rows.map((c) => c.id);
  const totals = ids.length
    ? ((await db.sale.groupBy({
        by: ["customerId"],
        where: { customerId: { in: ids } },
        _sum: { totalCents: true, refundedCents: true },
        _count: { _all: true },
        _max: { createdAt: true },
      })) as {
        customerId: string | null;
        _sum: { totalCents: number | null; refundedCents: number | null };
        _count: { _all: number };
        _max: { createdAt: Date | null };
      }[])
    : [];
  const byId = new Map(totals.map((t) => [t.customerId, t]));
  return rows.map((c) => {
    const t = byId.get(c.id);
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      salesCount: t?._count._all ?? 0,
      spentCents: (t?._sum.totalCents ?? 0) - (t?._sum.refundedCents ?? 0),
      lastPurchaseAt: t?._max.createdAt ? new Date(t._max.createdAt).toISOString() : null,
      createdAt: c.createdAt.toISOString(),
    };
  });
}

export type CustomerDetail = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  createdAt: string;
  salesCount: number;
  spentCents: number;
  sales: {
    id: string;
    number: string;
    createdAt: string;
    outletCode: string;
    status: string;
    totalCents: number;
    refundedCents: number;
    items: string[];
  }[];
  /** Phones / devices bought (for warranty checks) */
  devices: { saleId: string; saleNumber: string; soldAt: string; description: string; imei: string; refunded: boolean }[];
  tradeIns: { id: string; number: string; createdAt: string; totalCents: number; devices: number; settlement: "PAYOUT" | "SALE_CREDIT" }[];
  /** Reservations and pre-orders */
  orders: {
    id: string;
    number: string;
    kind: "RESERVE" | "PREORDER";
    createdAt: string;
    status: "OPEN" | "COMPLETED" | "CANCELLED";
    description: string;
    priceCents: number;
    depositCents: number;
  }[];
  repairs: { id: string; number: string; createdAt: string; status: RepairStatusValue; device: string; problem: string; chargeCents: number }[];
};

/** `outlets`: only history at these outlets (the outlets the user works at; default every outlet) */
export async function getCustomerDetail(db: TenantTx, id: string, outlets: OutletFilter = {}): Promise<CustomerDetail> {
  const at = outletWhere(outlets);
  const c = await db.customer.findUnique({
    where: { id },
    include: {
      sales: {
        where: at,
        orderBy: { createdAt: "desc" },
        take: 200,
        include: { outlet: true, items: true },
      },
      tradeIns: { where: at, orderBy: { createdAt: "desc" }, take: 100, include: { _count: { select: { items: true } } } },
      orders: { where: at, orderBy: { createdAt: "desc" }, take: 100, include: { payments: { select: { kind: true, amountCents: true } } } },
      repairJobs: { where: at, orderBy: { createdAt: "desc" }, take: 100, include: { lines: { select: { quantity: true, priceCents: true, costCents: true } } } },
    },
  });
  if (!c) throw new NotFoundError("Customer not found");
  const sales = c.sales.map((s) => ({
    id: s.id,
    number: s.number,
    createdAt: s.createdAt.toISOString(),
    outletCode: s.outlet.code,
    status: s.status,
    totalCents: s.totalCents,
    refundedCents: s.refundedCents,
    items: s.items.map((i) => (i.quantity > 1 ? `${i.description} × ${i.quantity}` : i.description)),
  }));
  const devices = c.sales.flatMap((s) =>
    s.items
      .filter((i) => i.imei)
      .map((i) => ({
        saleId: s.id,
        saleNumber: s.number,
        soldAt: s.createdAt.toISOString(),
        description: i.description,
        imei: i.imei ?? "",
        refunded: i.refundedQuantity >= i.quantity,
      })),
  );
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    email: c.email,
    notes: c.notes,
    createdAt: c.createdAt.toISOString(),
    salesCount: sales.length,
    spentCents: sales.reduce((s, x) => s + x.totalCents - x.refundedCents, 0),
    sales,
    devices,
    tradeIns: c.tradeIns.map((t) => ({
      id: t.id,
      number: t.number,
      createdAt: t.createdAt.toISOString(),
      totalCents: t.totalCents,
      devices: t._count.items,
      settlement: t.settlement,
    })),
    orders: c.orders.map((o) => ({
      id: o.id,
      number: o.number,
      kind: o.kind,
      createdAt: o.createdAt.toISOString(),
      status: o.status,
      description: o.description,
      priceCents: o.priceCents,
      depositCents: netDeposit(o.payments),
    })),
    repairs: c.repairJobs.map((r) => ({
      id: r.id,
      number: r.number,
      createdAt: r.createdAt.toISOString(),
      status: r.status,
      device: r.device,
      problem: r.problem,
      chargeCents: repairTotals(r.lines, 0).chargeCents,
    })),
  };
}

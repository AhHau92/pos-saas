import type { Prisma } from "@/generated/tenant/client";
import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { findUnitByIdentifier } from "@/modules/inventory";
import { getOutletTax } from "@/modules/outlets";
import { getBusinessProfile } from "@/modules/settings";
import {
  readRepairCondition,
  REPAIR_ACTIVE,
  repairTotals,
  type RepairCondition,
  type RepairLineKindValue,
  type RepairStatusValue,
} from "./repairs";
import { REPAIR_SERVICE_SKU } from "@/lib/system-skus";
import { outletCondition, type OutletFilter } from "@/lib/outlet-filter";

/** List filter: in the shop (default), ready for pickup, finished, or everything */
export type RepairListFilter = "active" | "ready" | "closed" | "all";

export type RepairListItem = {
  id: string;
  number: string;
  status: RepairStatusValue;
  createdAt: string;
  readyAt: string | null;
  expectedAt: string | null;
  outletCode: string;
  customer: { id: string; name: string; phone: string | null };
  device: string;
  identifier: string | null;
  problem: string;
  repairBy: "IN_HOUSE" | "OUTSIDE";
  vendorName: string | null;
  chargeCents: number;
};

export async function listRepairs(
  db: TenantTx,
  options: OutletFilter & { filter?: RepairListFilter; q?: string; take?: number } = {},
): Promise<RepairListItem[]> {
  const q = options.q?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  const filter = options.filter ?? "active";
  const status: Prisma.RepairJobWhereInput["status"] =
    filter === "active"
      ? { in: [...REPAIR_ACTIVE] }
      : filter === "ready"
        ? "READY"
        : filter === "closed"
          ? { in: ["COLLECTED", "CANCELLED"] }
          : undefined;
  const where: Prisma.RepairJobWhereInput = {
    outletId: outletCondition(options),
    status,
    ...(q
      ? {
          OR: [
            { number: { contains: q, mode: "insensitive" } },
            { device: { contains: q, mode: "insensitive" } },
            { problem: { contains: q, mode: "insensitive" } },
            { vendorName: { contains: q, mode: "insensitive" } },
            { customer: { name: { contains: q, mode: "insensitive" } } },
            ...(digits.length >= 3 ? [{ customer: { phone: { contains: digits.length > 8 ? digits.slice(-8) : digits } } }] : []),
            ...(q.length >= 4 ? [{ identifier: { contains: q.toUpperCase().replace(/[\s\-/.]+/g, "") } }] : []),
          ],
        }
      : {}),
  };
  const rows = await db.repairJob.findMany({
    where,
    include: { outlet: true, customer: true, lines: { select: { quantity: true, priceCents: true, costCents: true } } },
    // jobs in the shop: oldest first (they wait longest); finished: newest first
    orderBy: [{ createdAt: filter === "active" || filter === "ready" ? "asc" : "desc" }],
    take: options.take ?? 300,
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    createdAt: r.createdAt.toISOString(),
    readyAt: r.readyAt?.toISOString() ?? null,
    expectedAt: r.expectedAt?.toISOString() ?? null,
    outletCode: r.outlet.code,
    customer: { id: r.customer.id, name: r.customer.name, phone: r.customer.phone },
    device: r.device,
    identifier: r.identifier,
    problem: r.problem,
    repairBy: r.repairBy,
    vendorName: r.vendorName,
    chargeCents: repairTotals(r.lines, 0).chargeCents,
  }));
}

export type RepairLineView = {
  id: string;
  kind: RepairLineKindValue;
  description: string;
  sku: string | null;
  outletCode: string | null;
  quantity: number;
  priceCents: number;
  costCents: number;
};

export type RepairDetail = {
  id: string;
  number: string;
  status: RepairStatusValue;
  outletId: string;
  outlet: { code: string; name: string; address: string | null; phone: string | null };
  customer: { id: string; name: string; phone: string | null; email: string | null };
  device: string;
  identifier: string | null;
  problem: string;
  condition: RepairCondition;
  accessories: string | null;
  estimateCents: number | null;
  repairBy: "IN_HOUSE" | "OUTSIDE";
  vendorName: string | null;
  vendorCostCents: number;
  outcome: "REPAIRED" | "NOT_REPAIRED" | null;
  warrantyDays: number | null;
  notes: string | null;
  cancelReason: string | null;
  createdAt: string;
  createdBy: string;
  quotedAt: string | null;
  approvedAt: string | null;
  sentOutAt: string | null;
  backAt: string | null;
  expectedAt: string | null;
  readyAt: string | null;
  collectedAt: string | null;
  sale: { id: string; number: string } | null;
  lines: RepairLineView[];
  /** Sum of the charges = the price of the POS line */
  chargeCents: number;
  /** What the customer pays (incl. tax when the outlet charges GST) */
  payCents: number;
  /** Tax in what the customer pays (0 for an outlet without GST) */
  taxCents: number;
  costCents: number;
  /** Gross profit excl. tax */
  profitCents: number;
  updates: { id: string; status: RepairStatusValue; note: string | null; user: string; createdAt: string }[];
  /** The device was sold by this shop (warranty check) */
  soldByUs: { saleId: string; number: string; date: string; outletCode: string } | null;
};

export async function getRepairDetail(db: TenantTx, id: string): Promise<RepairDetail> {
  const r = await db.repairJob.findUnique({
    where: { id },
    include: {
      outlet: true,
      customer: true,
      createdBy: { select: { name: true } },
      sale: { select: { id: true, number: true } },
      lines: { include: { variant: { select: { sku: true } }, outlet: { select: { code: true } } }, orderBy: { createdAt: "asc" } },
      updates: { include: { user: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!r) throw new NotFoundError("Repair job not found");

  let soldByUs: RepairDetail["soldByUs"] = null;
  if (r.identifier) {
    const unit = await findUnitByIdentifier(db, r.identifier);
    if (unit && unit.status === "SOLD") {
      const item = await db.saleItem.findFirst({
        where: { stockUnitId: unit.id },
        include: { sale: { include: { outlet: { select: { code: true } } } } },
        orderBy: { sale: { createdAt: "desc" } },
      });
      if (item) soldByUs = { saleId: item.saleId, number: item.sale.number, date: item.sale.createdAt.toISOString(), outletCode: item.sale.outlet.code };
    }
  }

  // GST of the company this outlet trades as (none for an outlet without GST)
  const tax = await getOutletTax(db, r.outletId, await getBusinessProfile(db));
  const totals = repairTotals(r.lines, r.vendorCostCents, tax);
  const iso = (d: Date | null) => d?.toISOString() ?? null;
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    outletId: r.outletId,
    outlet: { code: r.outlet.code, name: r.outlet.name, address: r.outlet.address, phone: r.outlet.phone },
    customer: { id: r.customer.id, name: r.customer.name, phone: r.customer.phone, email: r.customer.email },
    device: r.device,
    identifier: r.identifier,
    problem: r.problem,
    condition: readRepairCondition(r.condition),
    accessories: r.accessories,
    estimateCents: r.estimateCents,
    repairBy: r.repairBy,
    vendorName: r.vendorName,
    vendorCostCents: r.vendorCostCents,
    outcome: r.outcome,
    warrantyDays: r.warrantyDays,
    notes: r.notes,
    cancelReason: r.cancelReason,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy.name,
    quotedAt: iso(r.quotedAt),
    approvedAt: iso(r.approvedAt),
    sentOutAt: iso(r.sentOutAt),
    backAt: iso(r.backAt),
    expectedAt: iso(r.expectedAt),
    readyAt: iso(r.readyAt),
    collectedAt: iso(r.collectedAt),
    sale: r.sale,
    lines: r.lines.map((l) => ({
      id: l.id,
      kind: l.kind,
      description: l.description,
      sku: l.variant?.sku ?? null,
      outletCode: l.outlet?.code ?? null,
      quantity: l.quantity,
      priceCents: l.priceCents,
      costCents: l.costCents,
    })),
    ...totals,
    updates: r.updates.map((u) => ({ id: u.id, status: u.status, note: u.note, user: u.user.name, createdAt: u.createdAt.toISOString() })),
    soldByUs,
  };
}

/** What the POS needs to collect a repair (one locked line at the job's charge). */
export type PosRepair = {
  id: string;
  number: string;
  customer: { id: string; name: string; phone: string | null; email: string | null };
  line: { variantId: string; label: string; sku: string; priceCents: number };
};

export async function getRepairForPos(db: TenantTx, id: string, outletId: string): Promise<{ repair: PosRepair | null; problem: string | null }> {
  const r = await db.repairJob.findUnique({ where: { id }, include: { customer: true, outlet: true, lines: true } });
  if (!r) return { repair: null, problem: "Repair job not found" };
  if (r.status !== "READY") {
    return { repair: null, problem: `Repair ${r.number} is not ready for pickup${r.status === "COLLECTED" ? " (already collected)" : ""}` };
  }
  if (r.outletId !== outletId) return { repair: null, problem: `Repair ${r.number} is at ${r.outlet.code} — switch to that outlet to collect it` };
  const chargeCents = repairTotals(r.lines, 0).chargeCents;
  if (chargeCents === 0) return { repair: null, problem: `Repair ${r.number} has no charge — hand it back from the repair page` };
  // the system "Repair service" product (created with the first repair job) is the sale line
  const variant = await db.productVariant.findUnique({ where: { sku: REPAIR_SERVICE_SKU }, select: { id: true } });
  if (!variant) return { repair: null, problem: `The "Repair service" product (SKU ${REPAIR_SERVICE_SKU}) is missing` };
  return {
    problem: null,
    repair: {
      id: r.id,
      number: r.number,
      customer: { id: r.customer.id, name: r.customer.name, phone: r.customer.phone, email: r.customer.email },
      line: {
        variantId: variant.id,
        label: `Repair ${r.number} · ${r.device}`,
        sku: REPAIR_SERVICE_SKU,
        priceCents: chargeCents,
      },
    },
  };
}

export type RepairSummary = { inShop: number; ready: number; waitingParts: number; sentOut: number; overdue: number };

/** Dashboard: repair jobs at these outlets. */
export async function getRepairSummary(db: TenantTx, outletIds: string[], now: Date = new Date()): Promise<RepairSummary> {
  const rows = await db.repairJob.findMany({
    where: { status: { in: [...REPAIR_ACTIVE] }, outletId: { in: outletIds } },
    select: { status: true, expectedAt: true },
  });
  return {
    inShop: rows.length,
    ready: rows.filter((r) => r.status === "READY").length,
    waitingParts: rows.filter((r) => r.status === "WAITING_PARTS").length,
    sentOut: rows.filter((r) => r.status === "SENT_OUT").length,
    overdue: rows.filter((r) => r.status !== "READY" && r.expectedAt && r.expectedAt < now).length,
  };
}

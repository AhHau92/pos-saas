/**
 * Stock value and aging (read-only): what the stock cost, what it sells for, and how long phones have been
 * waiting to be sold. Phones (IMEI / serial) use each unit's own cost; accessories use the SKU's average cost.
 */
import type { TenantTx } from "@/lib/db/tenant";
import { daysBetween } from "@/lib/time";
import { NOT_FOR_SALE, UNIT_STATUS_LABELS, type UnitStatus } from "@/modules/inventory";
import { variantLabel } from "@/modules/products";
import { outletWhere, type OutletFilter } from "@/lib/outlet-filter";

export type StockValueRow = {
  phones: number;
  phonesCostCents: number;
  phonesRetailCents: number;
  pieces: number;
  piecesCostCents: number;
  piecesRetailCents: number;
  costCents: number;
  retailCents: number;
};

export type AgingBucket = { label: string; minDays: number; maxDays: number | null; units: number; costCents: number };

export type StockReport = {
  total: StockValueRow;
  byOutlet: (StockValueRow & { outletCode: string; outletName: string })[];
  byProduct: { variantId: string; description: string; sku: string; quantity: number; costCents: number; retailCents: number }[];
  aging: AgingBucket[];
  /** Phones that are ours but not for sale (reserved, in repair, on hold, defective) */
  notForSale: { status: string; label: string; units: number; costCents: number }[];
  /** Quantity products set aside for open customer orders (not in the stock for sale above) */
  setAside: { pieces: number; costCents: number };
  /** Phones in stock the longest */
  oldest: {
    id: string;
    description: string;
    identifier: string;
    outletCode: string;
    grade: string | null;
    days: number;
    costCents: number;
    priceCents: number;
  }[];
};

const zero = (): StockValueRow => ({
  phones: 0,
  phonesCostCents: 0,
  phonesRetailCents: 0,
  pieces: 0,
  piecesCostCents: 0,
  piecesRetailCents: 0,
  costCents: 0,
  retailCents: 0,
});

/** Movements that put a unit (back) into our stock — its age counts from the latest one. */
const ACQUIRED = ["PURCHASE_RECEIPT", "TRADE_IN", "ADJUSTMENT_IN", "SALE_RETURN"] as const;

export const AGING_BUCKETS: { label: string; minDays: number; maxDays: number | null }[] = [
  { label: "0–30 days", minDays: 0, maxDays: 30 },
  { label: "31–60 days", minDays: 31, maxDays: 60 },
  { label: "61–90 days", minDays: 61, maxDays: 90 },
  { label: "91–180 days", minDays: 91, maxDays: 180 },
  { label: "Over 180 days", minDays: 181, maxDays: null },
];

export async function getStockReport(db: TenantTx, options: OutletFilter & { now?: Date } = {}): Promise<StockReport> {
  const now = options.now ?? new Date();
  const outletFilter = outletWhere(options);
  const [units, levels, outlets, offSale, heldForOrders] = await Promise.all([
    db.stockUnit.findMany({
      where: { ...outletFilter, status: "IN_STOCK" },
      select: {
        id: true,
        outletId: true,
        variantId: true,
        imei: true,
        serialNumber: true,
        grade: true,
        costCents: true,
        priceCents: true,
        createdAt: true,
        variant: {
          select: { sku: true, color: true, storage: true, ram: true, condition: true, priceCents: true, product: { select: { name: true } } },
        },
      },
    }),
    db.stockLevel.findMany({
      where: { ...outletFilter, quantity: { gt: 0 }, variant: { product: { type: "NON_SERIALIZED" } } },
      select: {
        outletId: true,
        variantId: true,
        quantity: true,
        variant: {
          select: { sku: true, color: true, storage: true, ram: true, condition: true, priceCents: true, costCents: true, product: { select: { name: true } } },
        },
      },
    }),
    db.outlet.findMany({ where: options.outletIds ? { id: { in: [...options.outletIds] } } : undefined, select: { id: true, code: true, name: true }, orderBy: { code: "asc" } }),
    db.stockUnit.groupBy({
      by: ["status"],
      where: { ...outletFilter, status: { in: [...NOT_FOR_SALE] } },
      _count: { _all: true },
      _sum: { costCents: true },
    }) as Promise<{ status: UnitStatus; _count: { _all: number }; _sum: { costCents: number | null } }[]>,
    db.customerOrderItem.findMany({
      where: { reservedQuantity: { gt: 0 }, order: { status: "OPEN", ...outletFilter } },
      select: { reservedQuantity: true, variant: { select: { costCents: true } } },
    }),
  ]);

  // When each phone came (back) into stock
  const acquired = new Map<string, Date>();
  const unitIds = units.map((u) => u.id);
  for (let i = 0; i < unitIds.length; i += 5000) {
    const rows = (await db.inventoryMovement.groupBy({
      by: ["stockUnitId"],
      where: { stockUnitId: { in: unitIds.slice(i, i + 5000) }, type: { in: [...ACQUIRED] } },
      _max: { createdAt: true },
    })) as { stockUnitId: string | null; _max: { createdAt: Date | null } }[];
    for (const r of rows) if (r.stockUnitId && r._max.createdAt) acquired.set(r.stockUnitId, new Date(r._max.createdAt));
  }

  const total = zero();
  const byOutlet = new Map<string, StockValueRow>();
  const byProduct = new Map<string, { description: string; sku: string; quantity: number; costCents: number; retailCents: number }>();
  const outletRow = (id: string) => {
    let row = byOutlet.get(id);
    if (!row) {
      row = zero();
      byOutlet.set(id, row);
    }
    return row;
  };
  const productRow = (variantId: string, description: string, sku: string) => {
    let row = byProduct.get(variantId);
    if (!row) {
      row = { description, sku, quantity: 0, costCents: 0, retailCents: 0 };
      byProduct.set(variantId, row);
    }
    return row;
  };

  const aging = AGING_BUCKETS.map((b) => ({ ...b, units: 0, costCents: 0 }));
  const outletCode = new Map(outlets.map((o) => [o.id, o.code]));
  const aged: StockReport["oldest"] = [];

  for (const u of units) {
    const retail = u.priceCents ?? u.variant.priceCents;
    for (const row of [total, outletRow(u.outletId)]) {
      row.phones += 1;
      row.phonesCostCents += u.costCents;
      row.phonesRetailCents += retail;
    }
    const description = variantLabel(u.variant.product.name, u.variant);
    const p = productRow(u.variantId, description, u.variant.sku);
    p.quantity += 1;
    p.costCents += u.costCents;
    p.retailCents += retail;

    const days = daysBetween(acquired.get(u.id) ?? u.createdAt, now);
    const b = aging.find((x) => days >= x.minDays && (x.maxDays === null || days <= x.maxDays)) ?? aging[aging.length - 1];
    b.units += 1;
    b.costCents += u.costCents;
    aged.push({
      id: u.id,
      description,
      identifier: u.imei ?? u.serialNumber ?? "",
      outletCode: outletCode.get(u.outletId) ?? "?",
      grade: u.grade,
      days,
      costCents: u.costCents,
      priceCents: retail,
    });
  }

  for (const l of levels) {
    const cost = l.quantity * l.variant.costCents;
    const retail = l.quantity * l.variant.priceCents;
    for (const row of [total, outletRow(l.outletId)]) {
      row.pieces += l.quantity;
      row.piecesCostCents += cost;
      row.piecesRetailCents += retail;
    }
    const p = productRow(l.variantId, variantLabel(l.variant.product.name, l.variant), l.variant.sku);
    p.quantity += l.quantity;
    p.costCents += cost;
    p.retailCents += retail;
  }

  const finish = (row: StockValueRow) => {
    row.costCents = row.phonesCostCents + row.piecesCostCents;
    row.retailCents = row.phonesRetailCents + row.piecesRetailCents;
    return row;
  };

  return {
    total: finish(total),
    byOutlet: outlets
      .filter((o) => byOutlet.has(o.id))
      .map((o) => ({ outletCode: o.code, outletName: o.name, ...finish(byOutlet.get(o.id) ?? zero()) })),
    byProduct: [...byProduct.entries()]
      .map(([variantId, p]) => ({ variantId, ...p }))
      .sort((a, b) => b.costCents - a.costCents),
    aging,
    notForSale: NOT_FOR_SALE.map((status) => {
      const row = offSale.find((r) => r.status === status);
      return { status, label: UNIT_STATUS_LABELS[status], units: row?._count._all ?? 0, costCents: Number(row?._sum.costCents ?? 0) };
    }),
    oldest: aged.sort((a, b) => b.days - a.days).slice(0, 100),
    setAside: heldForOrders.reduce(
      (s, i) => ({ pieces: s.pieces + i.reservedQuantity, costCents: s.costCents + i.reservedQuantity * i.variant.costCents }),
      { pieces: 0, costCents: 0 },
    ),
  };
}

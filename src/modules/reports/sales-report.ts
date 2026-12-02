/**
 * Sales report for a period (read-only).
 *
 * Revenue is counted without GST; cost is the unit cost saved on each sale line (snapshot).
 * Refunds count on the day / outlet they were made and reduce revenue (without their GST share);
 * goods put back in stock also take their cost back out, defective returns keep their cost (a loss).
 * Staff figures follow the sale's cashier (refunds reduce the cashier who made the sale).
 * See docs/04-business-flows.md §10.
 */
import type { TenantTx } from "@/lib/db/tenant";
import { REPAIR_SERVICE_SKU } from "@/lib/system-skus";
import { toDateInputValue } from "@/lib/time";
import { EXCHANGE_METHOD_NAME } from "@/modules/sales";
import { SALES_TYPE_LABELS, SALES_TYPES, salesTypeOf, type SalesType } from "./sales-types";
import { outletWhere, type OutletFilter } from "@/lib/outlet-filter";

export type ReportFilter = OutletFilter & { from: Date; to: Date };

export type Figures = {
  /** Number of sales */
  salesCount: number;
  /** Sales incl. GST, before refunds */
  salesCents: number;
  /** Refunds incl. GST */
  refundsCents: number;
  /** sales − refunds, incl. GST */
  netCents: number;
  /** GST on net sales */
  taxCents: number;
  /** Net sales without GST */
  revenueCents: number;
  costCents: number;
  /** revenue − cost */
  profitCents: number;
  /** Units / pieces sold minus returned */
  quantity: number;
};

const empty = (): Figures => ({
  salesCount: 0,
  salesCents: 0,
  refundsCents: 0,
  netCents: 0,
  taxCents: 0,
  revenueCents: 0,
  costCents: 0,
  profitCents: 0,
  quantity: 0,
});

export type SalesReport = {
  total: Figures & { discountCents: number; averageSaleCents: number; marginBps: number };
  byDay: (Figures & { date: string })[];
  byOutlet: (Figures & { outletCode: string; outletName: string })[];
  byStaff: (Figures & { name: string })[];
  byProduct: (Figures & { variantId: string; description: string; sku: string; category: string; brand: string })[];
  /** Top-level split from data products already have: devices new / used / refurbished, accessories, repairs, services */
  byType: (Figures & { type: SalesType; label: string })[];
  byCategory: (Figures & { category: string })[];
  byBrand: (Figures & { brand: string })[];
  payments: { methodName: string; receivedCents: number; refundedCents: number; netCents: number }[];
  /** Customer order deposits in the period (GST on a part-payment deposit is due when it is received) */
  deposits: {
    receivedCents: number;
    receivedTaxCents: number;
    refundedCents: number;
    refundedTaxCents: number;
    /** Deposits used as payment on sales in this period (their GST was reported when received) */
    appliedCents: number;
    appliedTaxCents: number;
    /** Kept by the shop on cancelled orders */
    forfeitedCents: number;
    byMethod: { methodName: string; receivedCents: number; refundedCents: number }[];
  };
  /** GST for the period: sales GST − refunds + GST on deposits received − refunded − already reported on collected deposits */
  gstToReportCents: number;
};

type Line = {
  quantity: number;
  totalCents: number;
  taxCents: number;
  unitCostCents: number;
};

function addSale(f: Figures, line: Line) {
  f.salesCents += line.totalCents;
  f.taxCents += line.taxCents;
  f.revenueCents += line.totalCents - line.taxCents;
  f.costCents += line.unitCostCents * line.quantity;
  f.quantity += line.quantity;
}

/** GST share of a refunded amount, in proportion to the sale line. */
export function refundTaxShare(amountCents: number, line: { totalCents: number; taxCents: number }): number {
  if (line.totalCents <= 0 || line.taxCents <= 0) return 0;
  return Math.round((amountCents * line.taxCents) / line.totalCents);
}

function addRefund(
  f: Figures,
  item: { quantity: number; amountCents: number; disposition: "RESTOCK" | "DEFECTIVE" },
  line: Line,
) {
  const tax = refundTaxShare(item.amountCents, line);
  f.refundsCents += item.amountCents;
  f.taxCents -= tax;
  f.revenueCents -= item.amountCents - tax;
  if (item.disposition === "RESTOCK") f.costCents -= line.unitCostCents * item.quantity;
  f.quantity -= item.quantity;
}

function finish<T extends Figures>(f: T): T {
  f.netCents = f.salesCents - f.refundsCents;
  f.profitCents = f.revenueCents - f.costCents;
  return f;
}

function bucket<K>(map: Map<K, Figures>, key: K): Figures {
  let f = map.get(key);
  if (!f) {
    f = empty();
    map.set(key, f);
  }
  return f;
}

export async function getSalesReport(db: TenantTx, filter: ReportFilter): Promise<SalesReport> {
  const outletFilter = outletWhere(filter);
  const period = { gte: filter.from, lt: filter.to };

  const orderOutlet = outletFilter.outletId ? { order: { outletId: outletFilter.outletId } } : {};
  const [sales, refunds, payments, outlets, depositPayments, collected, cancelled] = await Promise.all([
    db.sale.findMany({
      where: { ...outletFilter, createdAt: period },
      select: {
        id: true,
        outletId: true,
        createdAt: true,
        discountCents: true,
        cashier: { select: { name: true } },
        items: {
          select: {
            variantId: true,
            description: true,
            sku: true,
            quantity: true,
            totalCents: true,
            taxCents: true,
            unitCostCents: true,
            salesperson: { select: { name: true } },
            variant: {
              select: {
                condition: true,
                product: { select: { type: true, category: { select: { name: true } }, brand: { select: { name: true } } } },
              },
            },
          },
        },
      },
    }),
    db.refund.findMany({
      where: { ...outletFilter, createdAt: period },
      select: {
        outletId: true,
        createdAt: true,
        methodName: true,
        totalCents: true,
        exchangeCents: true,
        sale: { select: { cashier: { select: { name: true } } } },
        items: {
          select: {
            quantity: true,
            amountCents: true,
            disposition: true,
            saleItem: {
              select: {
                variantId: true,
                description: true,
                sku: true,
                quantity: true,
                totalCents: true,
                taxCents: true,
                unitCostCents: true,
                salesperson: { select: { name: true } },
                variant: {
              select: {
                condition: true,
                product: { select: { type: true, category: { select: { name: true } }, brand: { select: { name: true } } } },
              },
            },
              },
            },
          },
        },
      },
    }),
    db.payment.findMany({
      where: { sale: { ...outletFilter, createdAt: period } },
      select: { methodName: true, amountCents: true },
    }),
    db.outlet.findMany({ select: { id: true, code: true, name: true } }),
    db.orderPayment.findMany({
      where: { ...orderOutlet, createdAt: period },
      select: { kind: true, methodName: true, amountCents: true, taxCents: true },
    }),
    db.customerOrder.findMany({
      where: { ...outletFilter, status: "COMPLETED", completedAt: period },
      select: { payments: { select: { kind: true, amountCents: true, taxCents: true } } },
    }),
    db.customerOrder.findMany({
      where: { ...outletFilter, status: "CANCELLED", cancelledAt: period },
      select: { forfeitedCents: true },
    }),
  ]);

  const outletById = new Map(outlets.map((o) => [o.id, o]));
  const total = empty();
  let discountCents = 0;
  const byDay = new Map<string, Figures>();
  const byOutlet = new Map<string, Figures>();
  const byStaff = new Map<string, Figures>();
  const byProduct = new Map<string, Figures>();
  const productInfo = new Map<string, { description: string; sku: string; category: string; brand: string; type: SalesType }>();
  const byType = new Map<SalesType, Figures>();
  const byCategory = new Map<string, Figures>();
  const byBrand = new Map<string, Figures>();

  const remember = (line: {
    variantId: string;
    description: string;
    sku: string;
    variant: {
      condition: "NEW" | "USED" | "REFURBISHED";
      product: { type: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE"; category: { name: string } | null; brand: { name: string } | null };
    };
  }) => {
    const info = {
      description: line.description,
      sku: line.sku,
      category: line.variant.product.category?.name ?? "Uncategorised",
      brand: line.variant.product.brand?.name ?? "No brand",
      type: salesTypeOf({ productType: line.variant.product.type, condition: line.variant.condition, repair: line.sku === REPAIR_SERVICE_SKU }),
    };
    productInfo.set(line.variantId, info);
    return info;
  };

  for (const sale of sales) {
    const day = toDateInputValue(sale.createdAt);
    const counted = [total, bucket(byDay, day), bucket(byOutlet, sale.outletId)];
    for (const f of counted) f.salesCount += 1;
    // staff: each line counts for its salesperson (older sales: the cashier); a sale counts once per person in it
    const sellerOf = (line: { salesperson: { name: string } | null }) => line.salesperson?.name ?? sale.cashier.name;
    for (const name of new Set(sale.items.map(sellerOf))) bucket(byStaff, name).salesCount += 1;
    discountCents += sale.discountCents;
    for (const line of sale.items) {
      const info = remember(line);
      const groups = [
        bucket(byStaff, sellerOf(line)),
        bucket(byProduct, line.variantId),
        bucket(byType, info.type),
        bucket(byCategory, info.category),
        bucket(byBrand, info.brand),
      ];
      for (const f of [...counted, ...groups]) {
        addSale(f, line);
      }
    }
  }

  for (const refund of refunds) {
    const day = toDateInputValue(refund.createdAt);
    const targets = [total, bucket(byDay, day), bucket(byOutlet, refund.outletId)];
    for (const item of refund.items) {
      const line = item.saleItem;
      const info = productInfo.get(line.variantId) ?? remember(line);
      const groups = [
        // a refund comes off the salesperson who got the credit for the line
        bucket(byStaff, line.salesperson?.name ?? refund.sale.cashier.name),
        bucket(byProduct, line.variantId),
        bucket(byType, info.type),
        bucket(byCategory, info.category),
        bucket(byBrand, info.brand),
      ];
      for (const f of [...targets, ...groups]) {
        addRefund(f, item, line);
      }
    }
  }

  const methodMap = new Map<string, { receivedCents: number; refundedCents: number }>();
  for (const p of payments) {
    const m = methodMap.get(p.methodName) ?? { receivedCents: 0, refundedCents: 0 };
    m.receivedCents += p.amountCents;
    methodMap.set(p.methodName, m);
  }
  for (const r of refunds) {
    // an exchange: the part used for the replacement went back as "Exchange" (it was received as "Exchange" on the new sale)
    const parts: [string, number][] = [
      [r.methodName, r.totalCents - r.exchangeCents],
      [EXCHANGE_METHOD_NAME, r.exchangeCents],
    ];
    for (const [name, cents] of parts) {
      if (cents <= 0) continue;
      const m = methodMap.get(name) ?? { receivedCents: 0, refundedCents: 0 };
      m.refundedCents += cents;
      methodMap.set(name, m);
    }
  }

  const deposits = {
    receivedCents: 0,
    receivedTaxCents: 0,
    refundedCents: 0,
    refundedTaxCents: 0,
    appliedCents: 0,
    appliedTaxCents: 0,
    forfeitedCents: cancelled.reduce((s, o) => s + o.forfeitedCents, 0),
  };
  const depositMethods = new Map<string, { receivedCents: number; refundedCents: number }>();
  for (const p of depositPayments) {
    const m = depositMethods.get(p.methodName) ?? { receivedCents: 0, refundedCents: 0 };
    if (p.kind === "DEPOSIT") {
      deposits.receivedCents += p.amountCents;
      deposits.receivedTaxCents += p.taxCents;
      m.receivedCents += p.amountCents;
    } else {
      deposits.refundedCents += p.amountCents;
      deposits.refundedTaxCents += p.taxCents;
      m.refundedCents += p.amountCents;
    }
    depositMethods.set(p.methodName, m);
  }
  for (const o of collected) {
    for (const p of o.payments) {
      const sign = p.kind === "DEPOSIT" ? 1 : -1;
      deposits.appliedCents += sign * p.amountCents;
      deposits.appliedTaxCents += sign * p.taxCents;
    }
  }

  finish(total);
  const byNet = <T extends Figures>(a: T, b: T) => b.netCents - a.netCents;
  return {
    total: {
      ...total,
      discountCents,
      averageSaleCents: total.salesCount > 0 ? Math.round(total.salesCents / total.salesCount) : 0,
      marginBps: total.revenueCents > 0 ? Math.round((total.profitCents * 10000) / total.revenueCents) : 0,
    },
    byDay: [...byDay.entries()].map(([date, f]) => ({ date, ...finish(f) })).sort((a, b) => a.date.localeCompare(b.date)),
    byOutlet: [...byOutlet.entries()]
      .map(([id, f]) => ({ outletCode: outletById.get(id)?.code ?? "?", outletName: outletById.get(id)?.name ?? "", ...finish(f) }))
      .sort(byNet),
    byStaff: [...byStaff.entries()].map(([name, f]) => ({ name, ...finish(f) })).sort(byNet),
    byProduct: [...byProduct.entries()]
      .map(([variantId, f]) => {
        const info = productInfo.get(variantId);
        return { variantId, description: info?.description ?? "?", sku: info?.sku ?? "", category: info?.category ?? "", brand: info?.brand ?? "", ...finish(f) };
      })
      .sort(byNet),
    byType: SALES_TYPES.filter((type) => byType.has(type)).map((type) => ({ type, label: SALES_TYPE_LABELS[type], ...finish(byType.get(type)!) })),
    byCategory: [...byCategory.entries()].map(([category, f]) => ({ category, ...finish(f) })).sort(byNet),
    byBrand: [...byBrand.entries()].map(([brand, f]) => ({ brand, ...finish(f) })).sort(byNet),
    payments: [...methodMap.entries()]
      .map(([methodName, m]) => ({ methodName, ...m, netCents: m.receivedCents - m.refundedCents }))
      .sort((a, b) => b.netCents - a.netCents),
    deposits: {
      ...deposits,
      byMethod: [...depositMethods.entries()].map(([methodName, m]) => ({ methodName, ...m })).sort((a, b) => b.receivedCents - a.receivedCents),
    },
    gstToReportCents: total.taxCents + deposits.receivedTaxCents - deposits.refundedTaxCents - deposits.appliedTaxCents,
  };
}

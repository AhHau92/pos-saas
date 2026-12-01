/**
 * Trade-in report (read-only): devices bought from customers in a period, which have been sold since,
 * for how much, and the profit (sale price without GST − trade-in price).
 */
import type { TenantTx } from "@/lib/db/tenant";
import { daysBetween } from "@/lib/time";
import { UNIT_STATUS_LABELS } from "@/modules/inventory";
import type { ReportFilter } from "./sales-report";
import { outletWhere } from "@/lib/outlet-filter";

export type TradeInReportDevice = {
  tradeInId: string;
  tradeInNumber: string;
  boughtAt: string;
  outletCode: string;
  settlement: "PAYOUT" | "SALE_CREDIT";
  description: string;
  identifier: string;
  grade: string | null;
  priceCents: number;
  /** Sold after the trade-in (not refunded) */
  sale: { id: string; number: string; soldAt: string; revenueCents: number; profitCents: number; days: number } | null;
  /** Where the device is now, if not sold */
  status: string;
};

export type TradeInReport = {
  summary: {
    records: number;
    devices: number;
    boughtCents: number;
    creditCents: number;
    payoutCents: number;
    soldDevices: number;
    soldRevenueCents: number;
    soldCostCents: number;
    soldProfitCents: number;
    averageDaysToSell: number | null;
    inStockDevices: number;
    inStockCostCents: number;
  };
  devices: TradeInReportDevice[];
};

export async function getTradeInReport(db: TenantTx, filter: ReportFilter): Promise<TradeInReport> {
  const items = await db.tradeInItem.findMany({
    where: { tradeIn: { createdAt: { gte: filter.from, lt: filter.to }, ...outletWhere(filter) } },
    select: {
      description: true,
      identifier: true,
      grade: true,
      priceCents: true,
      stockUnitId: true,
      tradeIn: { select: { id: true, number: true, createdAt: true, settlement: true, totalCents: true, outlet: { select: { code: true } } } },
      stockUnit: { select: { status: true } },
    },
    orderBy: { tradeIn: { createdAt: "asc" } },
  });

  const unitIds = [...new Set(items.map((i) => i.stockUnitId))];
  const saleLines =
    unitIds.length === 0
      ? []
      : await db.saleItem.findMany({
          where: { stockUnitId: { in: unitIds }, sale: { createdAt: { gte: filter.from } } },
          select: {
            stockUnitId: true,
            quantity: true,
            refundedQuantity: true,
            totalCents: true,
            taxCents: true,
            sale: { select: { id: true, number: true, createdAt: true } },
          },
          orderBy: { sale: { createdAt: "asc" } },
        });

  const records = new Map<string, { settlement: "PAYOUT" | "SALE_CREDIT"; totalCents: number }>();
  const devices: TradeInReportDevice[] = items.map((item) => {
    records.set(item.tradeIn.id, { settlement: item.tradeIn.settlement, totalCents: item.tradeIn.totalCents });
    // first sale of this unit after it was bought in, not refunded
    const line = saleLines.find(
      (l) => l.stockUnitId === item.stockUnitId && l.sale.createdAt > item.tradeIn.createdAt && l.refundedQuantity < l.quantity,
    );
    const revenue = line ? line.totalCents - line.taxCents : 0;
    return {
      tradeInId: item.tradeIn.id,
      tradeInNumber: item.tradeIn.number,
      boughtAt: item.tradeIn.createdAt.toISOString(),
      outletCode: item.tradeIn.outlet.code,
      settlement: item.tradeIn.settlement,
      description: item.description,
      identifier: item.identifier,
      grade: item.grade,
      priceCents: item.priceCents,
      sale: line
        ? {
            id: line.sale.id,
            number: line.sale.number,
            soldAt: line.sale.createdAt.toISOString(),
            revenueCents: revenue,
            profitCents: revenue - item.priceCents,
            days: daysBetween(item.tradeIn.createdAt, line.sale.createdAt),
          }
        : null,
      status: line ? "Sold" : UNIT_STATUS_LABELS[item.stockUnit.status],
    };
  });

  const sold = devices.filter((d) => d.sale);
  const inStock = devices.filter((d) => !d.sale && d.status === UNIT_STATUS_LABELS.IN_STOCK);
  const recs = [...records.values()];
  return {
    summary: {
      records: recs.length,
      devices: devices.length,
      boughtCents: devices.reduce((s, d) => s + d.priceCents, 0),
      creditCents: recs.filter((r) => r.settlement === "SALE_CREDIT").reduce((s, r) => s + r.totalCents, 0),
      payoutCents: recs.filter((r) => r.settlement === "PAYOUT").reduce((s, r) => s + r.totalCents, 0),
      soldDevices: sold.length,
      soldRevenueCents: sold.reduce((s, d) => s + (d.sale?.revenueCents ?? 0), 0),
      soldCostCents: sold.reduce((s, d) => s + d.priceCents, 0),
      soldProfitCents: sold.reduce((s, d) => s + (d.sale?.profitCents ?? 0), 0),
      averageDaysToSell: sold.length > 0 ? Math.round(sold.reduce((s, d) => s + (d.sale?.days ?? 0), 0) / sold.length) : null,
      inStockDevices: inStock.length,
      inStockCostCents: inStock.reduce((s, d) => s + d.priceCents, 0),
    },
    devices,
  };
}

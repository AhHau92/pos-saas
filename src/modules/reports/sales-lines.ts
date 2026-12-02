/**
 * "Sales lines" Excel: every sale line and every refunded line of the period, one row each, with who sold it —
 * for the accountant (commission, checks). Refunds are negative rows on the day they were made.
 */
import type { TenantTx } from "@/lib/db/tenant";
import { outletWhere } from "@/lib/outlet-filter";
import { formatDateTime } from "@/lib/time";
import { buildXlsx } from "@/lib/xlsx";
import type { ReportFilter } from "./sales-report";
import { refundTaxShare } from "./sales-report";

export type SalesLineRow = {
  at: Date;
  kind: "Sale" | "Refund";
  /** POS receipt or company invoice */
  document: "Receipt" | "Invoice";
  /** Standard / Zero-rated (export) / No GST */
  gstType: string;
  number: string;
  saleNumber: string;
  outletCode: string;
  cashier: string;
  salesperson: string;
  customer: string;
  description: string;
  sku: string;
  imei: string;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  totalCents: number;
  taxCents: number;
  costCents: number;
};

const gstType = (s: { zeroRated: boolean; taxRateBps: number }) => (s.zeroRated ? "Zero-rated" : s.taxRateBps > 0 ? "Standard" : "No GST");

export async function getSalesLines(db: TenantTx, filter: ReportFilter): Promise<SalesLineRow[]> {
  const period = { gte: filter.from, lt: filter.to };
  const where = outletWhere(filter);
  const [sales, refunds] = await Promise.all([
    db.sale.findMany({
      where: { ...where, createdAt: period },
      include: {
        outlet: { select: { code: true } },
        cashier: { select: { name: true } },
        customer: { select: { name: true, phone: true } },
        items: { include: { salesperson: { select: { name: true } } }, orderBy: { id: "asc" } },
      },
      orderBy: { createdAt: "asc" },
    }),
    db.refund.findMany({
      where: { ...where, createdAt: period },
      include: {
        outlet: { select: { code: true } },
        sale: {
          select: {
            number: true,
            kind: true,
            zeroRated: true,
            taxRateBps: true,
            cashier: { select: { name: true } },
            customer: { select: { name: true, phone: true } },
          },
        },
        items: { include: { saleItem: { include: { salesperson: { select: { name: true } } } } } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const rows: SalesLineRow[] = [];
  for (const sale of sales) {
    for (const line of sale.items) {
      rows.push({
        at: sale.createdAt,
        kind: "Sale",
        document: sale.kind === "INVOICE" ? "Invoice" : "Receipt",
        gstType: gstType(sale),
        number: sale.number,
        saleNumber: sale.number,
        outletCode: sale.outlet.code,
        cashier: sale.cashier.name,
        salesperson: line.salesperson?.name ?? sale.cashier.name,
        customer: sale.customer ? (sale.customer.name ?? sale.customer.phone ?? "") : "",
        description: line.description,
        sku: line.sku,
        imei: line.imei ?? "",
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
        discountCents: line.discountCents,
        totalCents: line.totalCents,
        taxCents: line.taxCents,
        costCents: line.unitCostCents * line.quantity,
      });
    }
  }
  for (const refund of refunds) {
    for (const item of refund.items) {
      const line = item.saleItem;
      rows.push({
        at: refund.createdAt,
        kind: "Refund",
        document: refund.sale.kind === "INVOICE" ? "Invoice" : "Receipt",
        gstType: gstType(refund.sale),
        number: refund.number,
        saleNumber: refund.sale.number,
        outletCode: refund.outlet.code,
        cashier: refund.sale.cashier.name,
        salesperson: line.salesperson?.name ?? refund.sale.cashier.name,
        customer: refund.sale.customer ? (refund.sale.customer.name ?? refund.sale.customer.phone ?? "") : "",
        description: line.description,
        sku: line.sku,
        imei: line.imei ?? "",
        quantity: -item.quantity,
        unitPriceCents: line.unitPriceCents,
        discountCents: 0,
        totalCents: -item.amountCents,
        taxCents: -refundTaxShare(item.amountCents, line),
        // goods back in stock: their cost comes back too (same rule as the sales report)
        costCents: item.disposition === "RESTOCK" ? -line.unitCostCents * item.quantity : 0,
      });
    }
  }
  return rows.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const $ = (cents: number) => Math.round(cents) / 100;

export function salesLinesWorkbook(rows: SalesLineRow[], title: string): Uint8Array<ArrayBuffer> {
  return buildXlsx([
    {
      name: "Sales lines",
      columns: [
        { header: "Date", width: 18 },
        { header: "Type", width: 8 },
        { header: "Document", width: 9 },
        { header: "GST", width: 11 },
        { header: "No.", width: 18, type: "text" },
        { header: "Sale no.", width: 18, type: "text" },
        { header: "Outlet", width: 8, type: "text" },
        { header: "Sold by", width: 16 },
        { header: "Cashier", width: 16 },
        { header: "Customer", width: 18 },
        { header: "Item", width: 36 },
        { header: "SKU", width: 18, type: "text" },
        { header: "IMEI / serial", width: 18, type: "text" },
        { header: "Qty", type: "number" },
        { header: "Unit price", type: "money" },
        { header: "Discount", type: "money" },
        { header: "Total (incl. GST)", type: "money", width: 16 },
        { header: "GST amount", type: "money" },
        { header: "Revenue (excl. GST)", type: "money", width: 18 },
        { header: "Cost", type: "money" },
        { header: "Gross profit", type: "money", width: 13 },
      ],
      rows: rows.map((r) => [
        formatDateTime(r.at),
        r.kind,
        r.document,
        r.gstType,
        r.number,
        r.saleNumber,
        r.outletCode,
        r.salesperson,
        r.cashier,
        r.customer,
        r.description,
        r.sku,
        r.imei,
        r.quantity,
        $(r.unitPriceCents),
        $(r.discountCents),
        $(r.totalCents),
        $(r.taxCents),
        $(r.totalCents - r.taxCents),
        $(r.costCents),
        $(r.totalCents - r.taxCents - r.costCents),
      ]),
      note: [
        title,
        "One row per sale line; refunds are negative rows on the day of the refund.",
        "Sold by = the salesperson chosen at the POS (older sales: the cashier). Totals match Reports → Sales & profit.",
      ],
    },
  ]);
}

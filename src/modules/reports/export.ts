/**
 * Reports as Excel workbooks (one sheet per table). Money columns are numbers in dollars (2 decimals),
 * so totals and charts work in Excel.
 */
import { toDateInputValue } from "@/lib/time";
import { buildXlsx, type SheetSpec } from "@/lib/xlsx";
import type { Figures, SalesReport } from "./sales-report";
import type { StockReport } from "./stock-report";
import type { TradeInReport } from "./tradein-report";

const $ = (cents: number) => Math.round(cents) / 100;
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part * 1000) / whole) / 10 : 0);

const FIGURE_COLUMNS = [
  { header: "Sales", type: "number" as const },
  { header: "Gross sales (incl. GST)", type: "money" as const, width: 22 },
  { header: "Refunds", type: "money" as const },
  { header: "Net sales (incl. GST)", type: "money" as const, width: 20 },
  { header: "GST", type: "money" as const },
  { header: "Revenue (excl. GST)", type: "money" as const, width: 20 },
  { header: "Cost", type: "money" as const },
  { header: "Gross profit", type: "money" as const, width: 14 },
  { header: "Margin %", type: "number" as const },
  { header: "Qty", type: "number" as const },
];

const figureCells = (f: Figures) => [
  f.salesCount,
  $(f.salesCents),
  $(f.refundsCents),
  $(f.netCents),
  $(f.taxCents),
  $(f.revenueCents),
  $(f.costCents),
  $(f.profitCents),
  pct(f.profitCents, f.revenueCents),
  f.quantity,
];

export function salesReportWorkbook(report: SalesReport, title: string): Uint8Array<ArrayBuffer> {
  const t = report.total;
  const sheets: SheetSpec[] = [
    {
      name: "Summary",
      columns: [{ header: title, width: 34 }, { header: "Value", type: "money", width: 18 }],
      rows: [
        ["Number of sales", t.salesCount],
        ["Gross sales (incl. GST)", $(t.salesCents)],
        ["Refunds", $(t.refundsCents)],
        ["Net sales (incl. GST)", $(t.netCents)],
        ["GST on sales", $(t.taxCents)],
        ["GST for the period (incl. deposits)", $(report.gstToReportCents)],
        ["Revenue (excl. GST)", $(t.revenueCents)],
        ["Cost of goods", $(t.costCents)],
        ["Gross profit", $(t.profitCents)],
        ["Margin %", t.marginBps / 100],
        ["Discounts given", $(t.discountCents)],
        ["Average sale", $(t.averageSaleCents)],
        ["Items sold", t.quantity],
      ],
    },
    { name: "By day", columns: [{ header: "Date", width: 12 }, ...FIGURE_COLUMNS], rows: report.byDay.map((d) => [d.date, ...figureCells(d)]) },
    {
      name: "By outlet",
      columns: [{ header: "Outlet", width: 8 }, { header: "Name", width: 20 }, ...FIGURE_COLUMNS],
      rows: report.byOutlet.map((o) => [o.outletCode, o.outletName, ...figureCells(o)]),
    },
    { name: "By staff", columns: [{ header: "Salesperson", width: 20 }, ...FIGURE_COLUMNS], rows: report.byStaff.map((s) => [s.name, ...figureCells(s)]) },
    {
      name: "By product",
      columns: [
        { header: "Product", width: 40 },
        { header: "SKU", width: 18 },
        { header: "Brand", width: 14 },
        { header: "Category", width: 16 },
        ...FIGURE_COLUMNS.slice(1),
      ],
      rows: report.byProduct.map((p) => [p.description, p.sku, p.brand, p.category, ...figureCells(p).slice(1)]),
    },
    {
      name: "By type",
      columns: [{ header: "Type", width: 34 }, ...FIGURE_COLUMNS.slice(1)],
      rows: report.byType.map((t) => [t.label, ...figureCells(t).slice(1)]),
    },
    {
      name: "By category",
      columns: [{ header: "Category", width: 20 }, ...FIGURE_COLUMNS.slice(1)],
      rows: report.byCategory.map((c) => [c.category, ...figureCells(c).slice(1)]),
    },
    {
      name: "By brand",
      columns: [{ header: "Brand", width: 20 }, ...FIGURE_COLUMNS.slice(1)],
      rows: report.byBrand.map((b) => [b.brand, ...figureCells(b).slice(1)]),
    },
    {
      name: "Deposits",
      columns: [{ header: "Customer deposits", width: 40 }, { header: "Amount", type: "money" }, { header: "GST", type: "money" }],
      rows: [
        ["Received", $(report.deposits.receivedCents), $(report.deposits.receivedTaxCents)],
        ["Refunded", $(report.deposits.refundedCents), $(report.deposits.refundedTaxCents)],
        ["Used on sales (GST reported when received)", $(report.deposits.appliedCents), $(report.deposits.appliedTaxCents)],
        ["Kept on cancelled orders", $(report.deposits.forfeitedCents), null],
        ...report.deposits.byMethod.map((m) => [`Received by ${m.methodName}`, $(m.receivedCents - m.refundedCents), null] as (string | number | null)[]),
      ],
    },
    {
      name: "Payments",
      columns: [
        { header: "Method", width: 22 },
        { header: "Received", type: "money" },
        { header: "Refunded", type: "money" },
        { header: "Net", type: "money" },
      ],
      rows: report.payments.map((p) => [p.methodName, $(p.receivedCents), $(p.refundedCents), $(p.netCents)]),
    },
  ];
  return buildXlsx(sheets);
}

export function stockReportWorkbook(report: StockReport): Uint8Array<ArrayBuffer> {
  const valueColumns = [
    { header: "Phones", type: "number" as const },
    { header: "Phones cost", type: "money" as const, width: 14 },
    { header: "Phones retail", type: "money" as const, width: 14 },
    { header: "Accessories (pcs)", type: "number" as const, width: 16 },
    { header: "Accessories cost", type: "money" as const, width: 16 },
    { header: "Accessories retail", type: "money" as const, width: 17 },
    { header: "Total cost", type: "money" as const, width: 14 },
    { header: "Total retail", type: "money" as const, width: 14 },
  ];
  const valueCells = (r: StockReport["total"]) => [
    r.phones,
    $(r.phonesCostCents),
    $(r.phonesRetailCents),
    r.pieces,
    $(r.piecesCostCents),
    $(r.piecesRetailCents),
    $(r.costCents),
    $(r.retailCents),
  ];
  return buildXlsx([
    {
      name: "By outlet",
      columns: [{ header: "Outlet", width: 8 }, { header: "Name", width: 20 }, ...valueColumns],
      rows: [...report.byOutlet.map((o) => [o.outletCode, o.outletName, ...valueCells(o)]), ["Total", "", ...valueCells(report.total)]],
    },
    {
      name: "By product",
      columns: [
        { header: "Product", width: 40 },
        { header: "SKU", width: 18 },
        { header: "Qty", type: "number" },
        { header: "Cost", type: "money" },
        { header: "Retail", type: "money" },
      ],
      rows: report.byProduct.map((p) => [p.description, p.sku, p.quantity, $(p.costCents), $(p.retailCents)]),
    },
    {
      name: "Aging",
      columns: [{ header: "Days in stock", width: 16 }, { header: "Phones", type: "number" }, { header: "Cost", type: "money" }],
      rows: report.aging.map((a) => [a.label, a.units, $(a.costCents)]),
    },
    {
      name: "Not for sale",
      columns: [{ header: "Status", width: 16 }, { header: "Phones", type: "number" }, { header: "Cost", type: "money" }],
      rows: [
        ...report.notForSale.map((n) => [n.label, n.units, $(n.costCents)]),
        ["Accessories set aside for orders (pieces)", report.setAside.pieces, $(report.setAside.costCents)],
      ],
    },
    {
      name: "Oldest phones",
      columns: [
        { header: "Product", width: 40 },
        { header: "IMEI / serial", width: 18 },
        { header: "Outlet", width: 8 },
        { header: "Grade", width: 8 },
        { header: "Days", type: "number" },
        { header: "Cost", type: "money" },
        { header: "Price", type: "money" },
      ],
      rows: report.oldest.map((u) => [u.description, u.identifier, u.outletCode, u.grade ?? "", u.days, $(u.costCents), $(u.priceCents)]),
    },
  ]);
}

export function tradeInReportWorkbook(report: TradeInReport): Uint8Array<ArrayBuffer> {
  const s = report.summary;
  return buildXlsx([
    {
      name: "Summary",
      columns: [{ header: "Trade-ins", width: 34 }, { header: "Value", type: "money", width: 16 }],
      rows: [
        ["Records", s.records],
        ["Devices bought", s.devices],
        ["Total paid / credited", $(s.boughtCents)],
        ["Credited to sales", $(s.creditCents)],
        ["Paid out (buy-backs)", $(s.payoutCents)],
        ["Devices sold since", s.soldDevices],
        ["Sold for (excl. GST)", $(s.soldRevenueCents)],
        ["Bought for", $(s.soldCostCents)],
        ["Profit on sold devices", $(s.soldProfitCents)],
        ["Average days to sell", s.averageDaysToSell ?? ""],
        ["Still in stock", s.inStockDevices],
        ["Still in stock (cost)", $(s.inStockCostCents)],
      ],
    },
    {
      name: "Devices",
      columns: [
        { header: "Trade-in", width: 16 },
        { header: "Date", width: 12 },
        { header: "Outlet", width: 8 },
        { header: "Type", width: 12 },
        { header: "Device", width: 36 },
        { header: "IMEI / serial", width: 18 },
        { header: "Grade", width: 7 },
        { header: "Bought for", type: "money" },
        { header: "Status", width: 12 },
        { header: "Sale", width: 18 },
        { header: "Sold on", width: 12 },
        { header: "Sold for (excl. GST)", type: "money", width: 18 },
        { header: "Profit", type: "money" },
        { header: "Days to sell", type: "number" },
      ],
      rows: report.devices.map((d) => [
        d.tradeInNumber,
        toDateInputValue(new Date(d.boughtAt)),
        d.outletCode,
        d.settlement === "SALE_CREDIT" ? "Trade-in" : "Buy-back",
        d.description,
        d.identifier,
        d.grade ?? "",
        $(d.priceCents),
        d.status,
        d.sale?.number ?? "",
        d.sale ? toDateInputValue(new Date(d.sale.soldAt)) : "",
        d.sale ? $(d.sale.revenueCents) : null,
        d.sale ? $(d.sale.profitCents) : null,
        d.sale ? d.sale.days : null,
      ]),
    },
  ]);
}

import { tenantRoute } from "@/lib/api/handler";
import { rangeFromUrl } from "@/lib/date-range";
import { parseDateInput } from "@/lib/time";
import { assertCan } from "@/lib/service-context";
import { XLSX_CONTENT_TYPE } from "@/lib/xlsx";
import {
  getSalesLines,
  getSalesReport,
  getStockReport,
  getTradeInReport,
  salesLinesWorkbook,
  salesReportWorkbook,
  stockReportWorkbook,
  tradeInReportWorkbook,
} from "@/modules/reports";
import { outletScope } from "@/lib/outlet-filter";

/** GET /api/reports/export?tab=sales|lines|stock|tradeins&from=YYYY-MM-DD&to=YYYY-MM-DD&outlet=<id> → .xlsx */
export const GET = tenantRoute(async ({ req, ctx }) => {
  assertCan(ctx, "reports.view");
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") ?? "sales";
  const range = rangeFromUrl(url, 1);
  const fromValue = url.searchParams.has("from") ? range.fromValue : `${range.today.slice(0, 8)}01`;
  const from = fromValue ? (parseDateInput(fromValue) ?? new Date(0)) : new Date(0);
  const to = range.to ?? new Date(Date.now() + 86400000);
  const scope = outletScope(ctx, url.searchParams.get("outlet"), "all");
  const outletCode = scope.value === "all" ? "all" : scope.label || "outlet";
  const period = `${fromValue || "start"}_${range.toValue || range.today}`;

  let bytes: Uint8Array<ArrayBuffer>;
  let name: string;
  if (tab === "stock") {
    bytes = stockReportWorkbook(await getStockReport(ctx.db, scope.filter));
    name = `stock-value-${outletCode}-${range.today}`;
  } else if (tab === "lines") {
    bytes = salesLinesWorkbook(await getSalesLines(ctx.db, { from, to, ...scope.filter }), `Sales lines ${period.replace("_", " to ")} · ${outletCode}`);
    name = `sales-lines-${outletCode}-${period}`;
  } else if (tab === "tradeins") {
    bytes = tradeInReportWorkbook(await getTradeInReport(ctx.db, { from, to, ...scope.filter }));
    name = `trade-ins-${outletCode}-${period}`;
  } else {
    bytes = salesReportWorkbook(await getSalesReport(ctx.db, { from, to, ...scope.filter }), `Sales ${period.replace("_", " to ")} · ${outletCode}`);
    name = `sales-${outletCode}-${period}`;
  }
  return new Response(bytes, {
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${name.replace(/[^\w.-]/g, "_")}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

import { tenantRoute } from "@/lib/api/handler";
import { can } from "@/lib/auth/permissions";
import { rangeFromUrl } from "@/lib/date-range";
import { parseDateInput } from "@/lib/time";
import { assertCan } from "@/lib/service-context";
import { XLSX_CONTENT_TYPE } from "@/lib/xlsx";
import {
  getSalesReport,
  getStockReport,
  getTradeInReport,
  salesReportWorkbook,
  stockReportWorkbook,
  tradeInReportWorkbook,
} from "@/modules/reports";

/** GET /api/reports/export?tab=sales|stock|tradeins&from=YYYY-MM-DD&to=YYYY-MM-DD&outlet=<id> → .xlsx */
export const GET = tenantRoute(async ({ req, ctx }) => {
  assertCan(ctx, "reports.view");
  const url = new URL(req.url);
  const tab = url.searchParams.get("tab") ?? "sales";
  const range = rangeFromUrl(url, 1);
  const fromValue = url.searchParams.has("from") ? range.fromValue : `${range.today.slice(0, 8)}01`;
  const from = fromValue ? (parseDateInput(fromValue) ?? new Date(0)) : new Date(0);
  const to = range.to ?? new Date(Date.now() + 86400000);
  const outletParam = url.searchParams.get("outlet");
  const outletId = can(ctx.role, "outlets.switch") ? outletParam || undefined : ctx.outletId;
  const outletCode = outletId ? (ctx.outlets.find((o) => o.id === outletId)?.code ?? "outlet") : "all";
  const period = `${fromValue || "start"}_${range.toValue || range.today}`;

  let bytes: Uint8Array<ArrayBuffer>;
  let name: string;
  if (tab === "stock") {
    bytes = stockReportWorkbook(await getStockReport(ctx.db, { outletId }));
    name = `stock-value-${outletCode}-${range.today}`;
  } else if (tab === "tradeins") {
    bytes = tradeInReportWorkbook(await getTradeInReport(ctx.db, { from, to, outletId }));
    name = `trade-ins-${outletCode}-${period}`;
  } else {
    bytes = salesReportWorkbook(await getSalesReport(ctx.db, { from, to, outletId }), `Sales ${period.replace("_", " to ")} · ${outletCode}`);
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

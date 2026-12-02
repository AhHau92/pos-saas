import { tenantRoute } from "@/lib/api/handler";
import { rangeFromUrl } from "@/lib/date-range";
import { outletScope } from "@/lib/outlet-filter";
import { assertCan } from "@/lib/service-context";
import { XLSX_CONTENT_TYPE } from "@/lib/xlsx";
import { intercompanyWorkbook, listIntercompanyInvoices } from "@/modules/transfers";

/** GET /api/intercompany-invoices/export?from&to&outlet → .xlsx for the accountant */
export const GET = tenantRoute(async ({ req, ctx }) => {
  assertCan(ctx, "transfers.view");
  const url = new URL(req.url);
  const range = rangeFromUrl(url, 30);
  const scope = outletScope(ctx, url.searchParams.get("outlet"), "all");
  const rows = await listIntercompanyInvoices(ctx.db, { ...scope.filter, from: range.from, to: range.to, includeVoided: true });
  const period = `${range.fromValue || "start"}_${range.toValue || range.today}`;
  const bytes = intercompanyWorkbook(rows, `Inter-company invoices ${period.replace("_", " to ")}`);
  return new Response(bytes, {
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="intercompany-${period.replace(/[^\w.-]/g, "_")}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

import { tenantRoute } from "@/lib/api/handler";
import { can } from "@/lib/auth/permissions";
import { rangeFromUrl } from "@/lib/date-range";
import { ForbiddenError } from "@/lib/errors";
import { outletScope } from "@/lib/outlet-filter";
import { XLSX_CONTENT_TYPE } from "@/lib/xlsx";
import { expensesWorkbook, listExpenses } from "@/modules/expenses";

/** GET /api/expenses/export?from&to&outlet&category&method&q&voided=1 → .xlsx (same filters as the Expenses page) */
export const GET = tenantRoute(async ({ req, ctx }) => {
  if (!can(ctx.access, "expenses.record") && !can(ctx.access, "expenses.manage")) throw new ForbiddenError("You cannot see expenses");
  const url = new URL(req.url);
  const range = rangeFromUrl(url, 30);
  const scope = outletScope(ctx, url.searchParams.get("outlet"), "all");
  const list = await listExpenses(ctx.db, {
    ...scope.filter,
    from: range.from,
    to: range.to,
    categoryId: url.searchParams.get("category") || undefined,
    paymentMethodId: url.searchParams.get("method") || undefined,
    q: url.searchParams.get("q") || undefined,
    includeVoided: url.searchParams.get("voided") === "1",
    take: 20000,
  });
  const period = `${range.fromValue || "start"}_${range.toValue || range.today}`;
  const outletCode = scope.value === "all" ? "all" : scope.label || "outlet";
  const bytes = expensesWorkbook(list, `Expenses ${period.replace("_", " to ")} · ${outletCode}`);
  return new Response(bytes, {
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${`expenses-${outletCode}-${period}`.replace(/[^\w.-]/g, "_")}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
});

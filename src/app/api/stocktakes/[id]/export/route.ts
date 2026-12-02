import { tenantRoute } from "@/lib/api/handler";
import { ForbiddenError } from "@/lib/errors";
import { assertCan, worksAt } from "@/lib/service-context";
import { buildXlsx, XLSX_CONTENT_TYPE } from "@/lib/xlsx";
import { getStocktakeDetail, stocktakeWorkbook } from "@/modules/inventory";

/** GET /api/stocktakes/<id>/export → .xlsx (summary, results, every scan) */
export const GET = tenantRoute<{ id: string }>(async ({ ctx, params }) => {
  assertCan(ctx, "inventory.adjust");
  const st = await getStocktakeDetail(ctx.db, params.id, { showExpected: false });
  if (!worksAt(ctx, st.outletId)) throw new ForbiddenError("You do not work at this outlet");
  const book = await stocktakeWorkbook(ctx.db, params.id);
  return new Response(buildXlsx(book.sheets), {
    headers: {
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${book.filename}"`,
      "Cache-Control": "no-store",
    },
  });
});

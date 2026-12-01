import { searchParam, tenantRoute } from "@/lib/api/handler";
import { assertCan } from "@/lib/service-context";
import { posLookup } from "@/modules/sales";

/** Order items search box: IMEI / serial (that phone) or product name / SKU / barcode at the current outlet. */
export const GET = tenantRoute(async ({ req, ctx }) => {
  assertCan(ctx, "orders.create");
  return posLookup(ctx.db, ctx.outletId, searchParam(req, "q") ?? "");
});

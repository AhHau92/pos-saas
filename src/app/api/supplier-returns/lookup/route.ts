import { tenantRoute } from "@/lib/api/handler";
import { lookupReturnUnit } from "@/modules/purchasing";

/** GET ?q=<IMEI>&supplierId=…&outletId=… — what is this unit, can it go back to this supplier? */
export const GET = tenantRoute(async ({ req, ctx }) => {
  const url = new URL(req.url);
  return lookupReturnUnit(ctx, {
    identifier: url.searchParams.get("q") ?? "",
    supplierId: url.searchParams.get("supplierId"),
    outletId: url.searchParams.get("outletId"),
  });
});

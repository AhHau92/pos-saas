import { tenantRoute } from "@/lib/api/handler";
import { NotFoundError } from "@/lib/errors";
import { assertCan } from "@/lib/service-context";
import { findExchangeSale } from "@/modules/sales";

/** GET /api/exchange/lookup?q=<IMEI or receipt no.> → the sale and what can still be brought back */
export const GET = tenantRoute(async ({ req, ctx }) => {
  assertCan(ctx, "sales.refund");
  const q = new URL(req.url).searchParams.get("q") ?? "";
  const sale = await findExchangeSale(ctx.db, ctx, q);
  if (!sale) throw new NotFoundError(`No sale found for "${q.trim()}" — scan the IMEI or type the receipt number`);
  return sale;
});

import { tenantRoute } from "@/lib/api/handler";
import { assertCan } from "@/lib/service-context";
import { lastSoldPrice } from "@/modules/sales";

/** GET /api/pos/last-price?variantId= → what the latest one sold for (guide for products without a fixed price) */
export const GET = tenantRoute(async ({ req, ctx }) => {
  assertCan(ctx, "pos.sell");
  const variantId = new URL(req.url).searchParams.get("variantId") ?? "";
  return { last: variantId ? await lastSoldPrice(ctx.db, variantId) : null };
});

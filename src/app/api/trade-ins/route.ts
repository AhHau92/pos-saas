import { readJson, searchParam, tenantRoute } from "@/lib/api/handler";
import { can } from "@/lib/auth/permissions";
import { assertCan } from "@/lib/service-context";
import { createBuyBack, listTradeIns } from "@/modules/sales";

export const GET = tenantRoute(async ({ req, ctx }) => {
  assertCan(ctx, "tradeins.view");
  // Cashiers only see their own outlet (same as the Trade-ins page)
  const outletId = can(ctx.role, "outlets.switch") ? undefined : ctx.outletId;
  return listTradeIns(ctx.db, { outletId, q: searchParam(req, "q"), take: 100 });
});

/** Buy-back (customer is paid). Trade-ins towards a sale go through POST /api/sales. */
export const POST = tenantRoute(async ({ req, ctx }) => createBuyBack(ctx, await readJson(req)));

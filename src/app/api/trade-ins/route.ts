import { readJson, searchParam, tenantRoute } from "@/lib/api/handler";
import { assertCan } from "@/lib/service-context";
import { createBuyBack, listTradeIns } from "@/modules/sales";
import { outletScope } from "@/lib/outlet-filter";

export const GET = tenantRoute(async ({ req, ctx }) => {
  assertCan(ctx, "tradeins.view");
  // the outlets the user works at (same as the Trade-ins page)
  return listTradeIns(ctx.db, { ...outletScope(ctx, "all").filter, q: searchParam(req, "q"), take: 100 });
});

/** Buy-back (customer is paid). Trade-ins towards a sale go through POST /api/sales. */
export const POST = tenantRoute(async ({ req, ctx }) => createBuyBack(ctx, await readJson(req)));

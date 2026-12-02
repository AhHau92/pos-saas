import { readJson, tenantRoute } from "@/lib/api/handler";
import { startStocktake } from "@/modules/inventory";

export const POST = tenantRoute(async ({ req, ctx }) => startStocktake(ctx, await readJson(req)));

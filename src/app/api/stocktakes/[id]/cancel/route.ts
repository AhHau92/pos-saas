import { readJson, tenantRoute } from "@/lib/api/handler";
import { cancelStocktake } from "@/modules/inventory";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => cancelStocktake(ctx, params.id, await readJson(req)));

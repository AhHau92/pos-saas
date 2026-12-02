import { readJson, tenantRoute } from "@/lib/api/handler";
import { scanStocktake } from "@/modules/inventory";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => scanStocktake(ctx, params.id, await readJson(req)));

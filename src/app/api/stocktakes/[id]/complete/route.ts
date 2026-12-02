import { readJson, tenantRoute } from "@/lib/api/handler";
import { completeStocktake } from "@/modules/inventory";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => completeStocktake(ctx, params.id, await readJson(req)));

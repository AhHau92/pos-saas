import { readJson, tenantRoute } from "@/lib/api/handler";
import { removeStocktakeScan } from "@/modules/inventory";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => removeStocktakeScan(ctx, params.id, await readJson(req)));

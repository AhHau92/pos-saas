import { readJson, tenantRoute } from "@/lib/api/handler";
import { cancelOrder } from "@/modules/sales";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => cancelOrder(ctx, params.id, await readJson(req)));

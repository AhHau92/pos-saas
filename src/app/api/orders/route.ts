import { readJson, tenantRoute } from "@/lib/api/handler";
import { createOrder } from "@/modules/sales";

export const POST = tenantRoute(async ({ req, ctx }) => createOrder(ctx, await readJson(req)));

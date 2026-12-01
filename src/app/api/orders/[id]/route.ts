import { readJson, tenantRoute } from "@/lib/api/handler";
import { changeOrder } from "@/modules/sales";

export const PUT = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => changeOrder(ctx, params.id, await readJson(req)));

import { readJson, tenantRoute } from "@/lib/api/handler";
import { assignOrderItem } from "@/modules/sales";

/** An ordered item arrived: reserve its phone (IMEI) or set its quantity aside from stock. */
export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => assignOrderItem(ctx, params.id, await readJson(req)));

import { readJson, tenantRoute } from "@/lib/api/handler";
import { addOrderDeposit } from "@/modules/sales";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => addOrderDeposit(ctx, params.id, await readJson(req)));

import { readJson, tenantRoute } from "@/lib/api/handler";
import { assignOrderUnit } from "@/modules/sales";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => assignOrderUnit(ctx, params.id, await readJson(req)));

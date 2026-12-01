import { readJson, tenantRoute } from "@/lib/api/handler";
import { handBackRepair } from "@/modules/sales";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => handBackRepair(ctx, params.id, await readJson(req)));

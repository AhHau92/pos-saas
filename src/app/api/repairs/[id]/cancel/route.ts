import { readJson, tenantRoute } from "@/lib/api/handler";
import { cancelRepair } from "@/modules/sales";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => cancelRepair(ctx, params.id, await readJson(req)));

import { readJson, tenantRoute } from "@/lib/api/handler";
import { updateRepairDetails } from "@/modules/sales";

export const PUT = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => updateRepairDetails(ctx, params.id, await readJson(req)));

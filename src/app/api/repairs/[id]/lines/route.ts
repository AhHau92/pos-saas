import { readJson, tenantRoute } from "@/lib/api/handler";
import { addRepairLine } from "@/modules/sales";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => addRepairLine(ctx, params.id, await readJson(req)));

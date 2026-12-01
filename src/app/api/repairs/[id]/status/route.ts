import { readJson, tenantRoute } from "@/lib/api/handler";
import { changeRepairStatus } from "@/modules/sales";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => changeRepairStatus(ctx, params.id, await readJson(req)));

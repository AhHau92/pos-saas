import { readJson, tenantRoute } from "@/lib/api/handler";
import { createRepairJob } from "@/modules/sales";

export const POST = tenantRoute(async ({ req, ctx }) => createRepairJob(ctx, await readJson(req)));

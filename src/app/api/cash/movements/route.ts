import { readJson, tenantRoute } from "@/lib/api/handler";
import { recordCashMovement } from "@/modules/sales";

export const POST = tenantRoute(async ({ req, ctx }) => recordCashMovement(ctx, await readJson(req)));

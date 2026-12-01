import { readJson, tenantRoute } from "@/lib/api/handler";
import { openCashDrawer } from "@/modules/sales";

export const POST = tenantRoute(async ({ req, ctx }) => openCashDrawer(ctx, await readJson(req)));

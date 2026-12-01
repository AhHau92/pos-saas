import { readJson, tenantRoute } from "@/lib/api/handler";
import { closeCashDrawer } from "@/modules/sales";

export const POST = tenantRoute(async ({ req, ctx }) => closeCashDrawer(ctx, await readJson(req)));

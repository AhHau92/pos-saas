import { readJson, tenantRoute } from "@/lib/api/handler";
import { createSupplierReturn } from "@/modules/purchasing";

export const POST = tenantRoute(async ({ req, ctx }) => createSupplierReturn(ctx, await readJson(req)));

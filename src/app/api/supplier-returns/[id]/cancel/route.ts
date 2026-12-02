import { readJson, tenantRoute } from "@/lib/api/handler";
import { cancelSupplierReturn } from "@/modules/purchasing";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) =>
  cancelSupplierReturn(ctx, params.id, await readJson(req)),
);

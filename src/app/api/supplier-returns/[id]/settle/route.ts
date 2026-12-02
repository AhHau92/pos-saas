import { readJson, tenantRoute } from "@/lib/api/handler";
import { settleSupplierReturn } from "@/modules/purchasing";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) =>
  settleSupplierReturn(ctx, params.id, await readJson(req)),
);

import { readJson, tenantRoute } from "@/lib/api/handler";
import { updateCustomer } from "@/modules/sales";

export const PUT = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => updateCustomer(ctx, params.id, await readJson(req)));

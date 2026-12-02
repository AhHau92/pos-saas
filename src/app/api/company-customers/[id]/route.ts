import { readJson, tenantRoute } from "@/lib/api/handler";
import { saveCompanyCustomer } from "@/modules/sales";

export const PUT = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => saveCompanyCustomer(ctx, params.id, await readJson(req)));

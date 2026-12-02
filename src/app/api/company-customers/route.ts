import { readJson, tenantRoute } from "@/lib/api/handler";
import { saveCompanyCustomer } from "@/modules/sales";

export const POST = tenantRoute(async ({ req, ctx }) => saveCompanyCustomer(ctx, null, await readJson(req)));

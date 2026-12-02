import { readJson, tenantRoute } from "@/lib/api/handler";
import { createInvoice } from "@/modules/sales";

export const POST = tenantRoute(async ({ req, ctx }) => createInvoice(ctx, await readJson(req)));

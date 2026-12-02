import { readJson, tenantRoute } from "@/lib/api/handler";
import { issueIntercompanyInvoice } from "@/modules/transfers";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => issueIntercompanyInvoice(ctx, params.id, await readJson(req)));

import { readJson, tenantRoute } from "@/lib/api/handler";
import { voidIntercompanyInvoice } from "@/modules/transfers";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => voidIntercompanyInvoice(ctx, params.id, await readJson(req)));

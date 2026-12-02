import { readJson, tenantRoute } from "@/lib/api/handler";
import { voidCustomerPayment } from "@/modules/sales";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => voidCustomerPayment(ctx, params.id, await readJson(req)));

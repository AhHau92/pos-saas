import { readJson, tenantRoute } from "@/lib/api/handler";
import { receiveCustomerPayment } from "@/modules/sales";

export const POST = tenantRoute(async ({ req, ctx }) => receiveCustomerPayment(ctx, await readJson(req)));

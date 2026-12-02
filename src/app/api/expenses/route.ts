import { readJson, tenantRoute } from "@/lib/api/handler";
import { createExpense } from "@/modules/expenses";

export const POST = tenantRoute(async ({ req, ctx }) => createExpense(ctx, await readJson(req)));

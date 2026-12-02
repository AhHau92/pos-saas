import { readJson, tenantRoute } from "@/lib/api/handler";
import { createExpenseCategory } from "@/modules/expenses";

export const POST = tenantRoute(async ({ req, ctx }) => createExpenseCategory(ctx, await readJson(req)));

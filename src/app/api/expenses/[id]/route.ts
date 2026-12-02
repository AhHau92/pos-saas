import { readJson, tenantRoute } from "@/lib/api/handler";
import { updateExpense } from "@/modules/expenses";

export const PATCH = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => updateExpense(ctx, params.id, await readJson(req)));

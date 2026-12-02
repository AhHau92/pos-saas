import { readJson, tenantRoute } from "@/lib/api/handler";
import { deleteExpenseCategory, updateExpenseCategory } from "@/modules/expenses";

export const PATCH = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => updateExpenseCategory(ctx, params.id, await readJson(req)));
export const DELETE = tenantRoute<{ id: string }>(async ({ ctx, params }) => deleteExpenseCategory(ctx, params.id));

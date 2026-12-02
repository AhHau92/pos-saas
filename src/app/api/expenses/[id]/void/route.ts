import { readJson, tenantRoute } from "@/lib/api/handler";
import { voidExpense } from "@/modules/expenses";

export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => voidExpense(ctx, params.id, await readJson(req)));

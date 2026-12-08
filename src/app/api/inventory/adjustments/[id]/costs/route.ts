import { readJson, tenantRoute } from "@/lib/api/handler";
import { correctAdjustmentCosts } from "@/modules/costs";

/** POST { lines: [{ key, unitCostCents }], reason, check? } → correct the costs of a stock-in adjustment's lines */
export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => correctAdjustmentCosts(ctx, params.id, await readJson(req)));

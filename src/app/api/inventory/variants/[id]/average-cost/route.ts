import { readJson, tenantRoute } from "@/lib/api/handler";
import { changeAverageCost } from "@/modules/costs";

/** POST { costCents, reason, check? } → change a quantity item's average cost (with a reason, recorded in the stock ledger) */
export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => changeAverageCost(ctx, params.id, await readJson(req)));

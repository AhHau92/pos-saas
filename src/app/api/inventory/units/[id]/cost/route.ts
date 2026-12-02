import { readJson, tenantRoute } from "@/lib/api/handler";
import { changeUnitCost } from "@/modules/inventory";

/** POST { costCents, reason } → change the cost of this IMEI unit (stock we still have) — ADJ- document */
export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => {
  const body = (await readJson(req)) as Record<string, unknown> | null;
  return changeUnitCost(ctx, { ...(body ?? {}), stockUnitId: params.id });
});

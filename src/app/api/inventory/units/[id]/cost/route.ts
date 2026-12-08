import { readJson, tenantRoute } from "@/lib/api/handler";
import { changePhoneCost } from "@/modules/costs";

/**
 * POST { costCents, reason, mode: "FROM_START" | "FROM_NOW", check? } → change the cost of this phone:
 * wrong from the start (also the sale / transfer lines that used the old cost) or from now on (only the phone).
 */
export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => changePhoneCost(ctx, params.id, await readJson(req)));

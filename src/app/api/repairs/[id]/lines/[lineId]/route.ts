import { tenantRoute } from "@/lib/api/handler";
import { removeRepairLine } from "@/modules/sales";

export const DELETE = tenantRoute<{ id: string; lineId: string }>(async ({ ctx, params }) => removeRepairLine(ctx, params.id, params.lineId));

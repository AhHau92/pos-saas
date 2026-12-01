import { tenantRoute } from "@/lib/api/handler";
import { can } from "@/lib/auth/permissions";
import { getOpenOrderCounts } from "@/modules/sales";

/** Sidebar numbers for the current outlet: open reservations / pre-orders. */
export const GET = tenantRoute(async ({ ctx }) => (can(ctx.access, "orders.create") ? getOpenOrderCounts(ctx.db, ctx.outletId) : {}));

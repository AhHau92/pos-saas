import { tenantRoute } from "@/lib/api/handler";
import { assertCan } from "@/lib/service-context";
import { listCompanyCustomers } from "@/modules/sales";

/** GET → company customers with what they owe (for the invoice form) */
export const GET = tenantRoute(async ({ ctx }) => {
  assertCan(ctx, "invoices.manage");
  return listCompanyCustomers(ctx.db);
});

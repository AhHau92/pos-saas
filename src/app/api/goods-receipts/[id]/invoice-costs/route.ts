import { readJson, tenantRoute } from "@/lib/api/handler";
import { enterInvoiceCosts } from "@/modules/purchasing";

/** POST { lines: [{ goodsReceiptItemId, unitCostCents }], supplierInvoiceNo?, note?, check? } → what changes (check) or save */
export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) => enterInvoiceCosts(ctx, params.id, await readJson(req)));

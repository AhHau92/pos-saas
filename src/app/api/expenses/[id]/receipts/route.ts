import { readFileBody, tenantRoute } from "@/lib/api/handler";
import { addExpenseReceipt, MAX_RECEIPT_BYTES } from "@/modules/expenses";

/** POST the photo as the raw body (application/octet-stream), already resized by the browser. */
export const POST = tenantRoute<{ id: string }>(async ({ req, ctx, params }) =>
  addExpenseReceipt(ctx, params.id, await readFileBody(req, MAX_RECEIPT_BYTES)),
);

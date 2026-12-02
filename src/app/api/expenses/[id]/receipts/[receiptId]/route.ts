import { tenantRoute } from "@/lib/api/handler";
import { can } from "@/lib/auth/permissions";
import { ForbiddenError } from "@/lib/errors";
import { assertWorksAt } from "@/lib/service-context";
import { deleteExpenseReceipt, getExpenseReceipt } from "@/modules/expenses";

/** The receipt photo (only for staff of the expense's outlet). */
export const GET = tenantRoute<{ id: string; receiptId: string }>(async ({ ctx, params }) => {
  if (!can(ctx.access, "expenses.record") && !can(ctx.access, "expenses.manage")) throw new ForbiddenError("You cannot see expenses");
  const photo = await getExpenseReceipt(ctx.db, params.id, params.receiptId);
  assertWorksAt(ctx, photo.outletId);
  return new Response(new Uint8Array(photo.data), {
    headers: {
      "Content-Type": photo.mimeType,
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

export const DELETE = tenantRoute<{ id: string; receiptId: string }>(async ({ ctx, params }) =>
  deleteExpenseReceipt(ctx, params.id, params.receiptId),
);

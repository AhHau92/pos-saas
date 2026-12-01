import { notFound, redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/auth/context";
import { findOrderKind, orderHref } from "@/modules/sales";

/** Old link /orders/[id] (stock ledger, IMEI history): open the reservation / pre-order on its own page. */
export default async function OrderRedirect({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  const { id } = await params;
  const kind = await findOrderKind(ctx.db, id);
  if (!kind) notFound();
  redirect(orderHref(kind, id));
}

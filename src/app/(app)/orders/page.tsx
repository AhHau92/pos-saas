import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/auth/context";

/** Reservations and pre-orders have their own pages now. */
export default async function OrdersPage() {
  await requireTenantContext();
  redirect("/reservations");
}

import { redirect } from "next/navigation";
import { requireTenantContext } from "@/lib/auth/context";
import { firstParam, type SearchParams } from "@/lib/page";

/** Old link: /orders/new?type=preorder → /pre-orders/new, otherwise /reservations/new */
export default async function NewOrderRedirect({ searchParams }: { searchParams: SearchParams }) {
  await requireTenantContext();
  redirect(firstParam((await searchParams).type) === "preorder" ? "/pre-orders/new" : "/reservations/new");
}

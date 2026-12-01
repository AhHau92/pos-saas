import type { Metadata } from "next";
import Link from "next/link";
import { OrderForm } from "@/components/orders/order-form";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { firstParam, type SearchParams } from "@/lib/page";
import { addDays, toDateInputValue } from "@/lib/time";
import { listPaymentMethods } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "New order" };

/** /orders/new — reserve from stock; /orders/new?type=preorder — pre-order (search starts in pre-order mode). */
export default async function NewOrderPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.role, "orders.create")) return <NoAccess />;
  const preorder = firstParam((await searchParams).type) === "preorder";
  const [profile, methods] = await Promise.all([getBusinessProfile(ctx.db), listPaymentMethods(ctx.db)]);
  // a pre-order waits for stock: no keep-until date unless the staff sets one
  const defaultHoldUntil = preorder ? "" : toDateInputValue(addDays(new Date(), 7));
  return (
    <div>
      <PageHeader
        back={
          <Link href="/orders" className="text-indigo-600 hover:underline">
            ← Orders & deposits
          </Link>
        }
        title={preorder ? "New pre-order · deposit" : "New order · deposit"}
        description={`${ctx.outlet.code} · ${ctx.outlet.name}`}
      />
      <OrderForm
        key={preorder ? "preorder" : "reserve"}
        currency={profile.currency}
        paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
        defaultHoldUntil={defaultHoldUntil}
        initialMode={preorder ? "preorder" : "reserve"}
      />
    </div>
  );
}

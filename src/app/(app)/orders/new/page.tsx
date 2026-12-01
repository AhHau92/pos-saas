import type { Metadata } from "next";
import Link from "next/link";
import { OrderForm } from "@/components/orders/order-form";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { addDays, toDateInputValue } from "@/lib/time";
import { listPaymentMethods } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "New order" };

export default async function NewOrderPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.role, "orders.create")) return <NoAccess />;
  const [profile, methods] = await Promise.all([getBusinessProfile(ctx.db), listPaymentMethods(ctx.db)]);
  return (
    <div>
      <PageHeader
        back={
          <Link href="/orders" className="text-indigo-600 hover:underline">
            ← Orders & deposits
          </Link>
        }
        title="New order · deposit"
        description={`${ctx.outlet.code} · ${ctx.outlet.name}`}
      />
      <OrderForm
        currency={profile.currency}
        outletId={ctx.outletId}
        paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
        defaultHoldUntil={toDateInputValue(addDays(new Date(), 7))}
      />
    </div>
  );
}

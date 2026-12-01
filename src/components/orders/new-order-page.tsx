import Link from "next/link";
import { OrderForm } from "@/components/orders/order-form";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { addDays, toDateInputValue } from "@/lib/time";
import { listPaymentMethods, ORDER_KIND_PATHS, ORDER_KIND_PLURAL, type OrderKindValue } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

/** New reservation (/reservations/new) or new pre-order (/pre-orders/new). */
export async function NewOrderPage({ kind }: { kind: OrderKindValue }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "orders.create")) return <NoAccess />;
  const [profile, methods] = await Promise.all([getBusinessProfile(ctx.db), listPaymentMethods(ctx.db)]);
  // a reservation is kept 7 days by default; a pre-order waits for stock (no date unless the staff sets one)
  const defaultHoldUntil = kind === "RESERVE" ? toDateInputValue(addDays(new Date(), 7)) : "";
  return (
    <div>
      <PageHeader
        back={
          <Link href={ORDER_KIND_PATHS[kind]} className="text-indigo-600 hover:underline">
            ← {ORDER_KIND_PLURAL[kind]}
          </Link>
        }
        title={kind === "RESERVE" ? "New reservation · deposit" : "New pre-order · deposit"}
        description={`${ctx.outlet.code} · ${ctx.outlet.name}`}
      />
      <OrderForm
        kind={kind}
        currency={profile.currency}
        paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
        defaultHoldUntil={defaultHoldUntil}
      />
    </div>
  );
}

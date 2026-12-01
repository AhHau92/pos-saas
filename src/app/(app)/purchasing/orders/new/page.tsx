import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { PurchaseOrderForm } from "@/components/purchasing/purchase-order-form";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { listSuppliers } from "@/modules/purchasing";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "New purchase order" };

export default async function NewPurchaseOrderPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "purchasing.manage")) return <NoAccess />;
  // each outlet orders its own stock: only the outlets the user works at
  const [profile, suppliers] = await Promise.all([
    getBusinessProfile(ctx.db),
    listSuppliers(ctx.db),
  ]);
  return (
    <div>
      <PageHeader
        back={
          <Link href="/purchasing/orders" className="text-indigo-600 hover:underline">
            ← Purchase orders
          </Link>
        }
        title="New purchase order"
      />
      <PurchaseOrderForm
        suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))}
        outlets={ctx.outlets.map((o) => ({ id: o.id, code: o.code, name: o.name }))}
        defaultOutletId={ctx.outletId}
        currency={profile.currency}
      />
    </div>
  );
}

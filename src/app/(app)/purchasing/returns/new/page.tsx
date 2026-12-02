import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { SupplierReturnForm } from "@/components/purchasing/supplier-return-form";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { listSuppliers } from "@/modules/purchasing";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "New supplier return" };

export default async function NewSupplierReturnPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "purchasing.manage")) return <NoAccess />;
  const [profile, suppliers] = await Promise.all([getBusinessProfile(ctx.db), listSuppliers(ctx.db)]);
  return (
    <div>
      <PageHeader
        back={
          <Link href="/purchasing/returns" className="text-indigo-600 hover:underline">
            ← Supplier returns
          </Link>
        }
        title="New supplier return"
      />
      {/* goods are sent back from an outlet the user works at */}
      <SupplierReturnForm
        suppliers={suppliers.filter((s) => s.isActive).map((s) => ({ id: s.id, name: s.name }))}
        outlets={ctx.outlets.map((o) => ({ id: o.id, code: o.code, name: o.name }))}
        defaultOutletId={ctx.outletId}
        currency={profile.currency}
      />
    </div>
  );
}

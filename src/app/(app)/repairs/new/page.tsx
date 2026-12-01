import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { RepairForm } from "@/components/repairs/repair-form";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";

export const metadata: Metadata = { title: "New repair" };

export default async function NewRepairPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "repairs.manage")) return <NoAccess />;
  return (
    <div className="max-w-4xl">
      <PageHeader
        back={
          <Link href="/repairs" className="text-indigo-600 hover:underline">
            ← Repairs
          </Link>
        }
        title="New repair"
        description={`Receiving at ${ctx.outlet.code} · ${ctx.outlet.name}`}
      />
      <RepairForm />
    </div>
  );
}

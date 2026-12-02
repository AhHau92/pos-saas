import type { Metadata } from "next";
import Link from "next/link";
import { InvoiceForm } from "@/components/invoices/invoice-form";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { getOutletTax } from "@/modules/outlets";
import { lastInvoiceOutletId, listCompanyCustomers, listPaymentMethods } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { listSalespeople } from "@/modules/users";

export const metadata: Metadata = { title: "New invoice" };

export default async function NewInvoicePage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.manage")) return <NoAccess />;
  const [profile, customers, methods, lastOutlet] = await Promise.all([
    getBusinessProfile(ctx.db),
    listCompanyCustomers(ctx.db),
    listPaymentMethods(ctx.db),
    lastInvoiceOutletId(ctx.db, ctx.userId),
  ]);
  const outlets = await Promise.all(
    ctx.outlets.map(async (o) => {
      const tax = await getOutletTax(ctx.db, o.id, profile);
      return { id: o.id, code: o.code, name: o.name, gstRegistered: tax.gstRegistered, taxRateBps: tax.taxRateBps };
    }),
  );
  const salespeople = Object.fromEntries(
    await Promise.all(
      ctx.outlets.map(async (o) => {
        const staff = await listSalespeople(ctx.db, o.id);
        // the signed-in user first (the default)
        const people: { id: string; name: string }[] = [{ id: ctx.userId, name: ctx.user.name }, ...staff.filter((p) => p.id !== ctx.userId)];
        return [o.id, people] as [string, { id: string; name: string }[]];
      }),
    ),
  );
  return (
    <div>
      <PageHeader
        back={
          <Link href="/invoices" className="text-indigo-600 hover:underline">
            ← Company invoices
          </Link>
        }
        title="New invoice"
        description="Tax invoice to a company — paid now and / or on account"
      />
      <InvoiceForm
        outlets={outlets}
        // "issued from" remembers the outlet of your last invoice
        defaultOutletId={lastOutlet && ctx.outlets.some((o) => o.id === lastOutlet) ? lastOutlet : ctx.outletId}
        customers={customers}
        methods={methods.map((m) => ({ id: m.id, name: m.name, isCash: m.isCash }))}
        salespeople={salespeople}
        currentUserId={ctx.userId}
        currency={profile.currency}
        showCost={can(ctx.access, "reports.view")}
      />
    </div>
  );
}

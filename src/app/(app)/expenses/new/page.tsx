import type { Metadata } from "next";
import Link from "next/link";
import { ExpenseForm } from "@/components/expenses/expense-form";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { firstParam, type SearchParams } from "@/lib/page";
import { toDateInputValue } from "@/lib/time";
import { listExpenseCategories } from "@/modules/expenses";
import { listDrawerStatus, listPaymentMethods } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Record expense" };

export default async function NewExpensePage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "expenses.record")) return <NoAccess />;
  const sp = await searchParams;
  const fromDrawer = firstParam(sp.cash) === "1";
  const [profile, categories, methods, drawers] = await Promise.all([
    getBusinessProfile(ctx.db),
    listExpenseCategories(ctx.db),
    listPaymentMethods(ctx.db),
    listDrawerStatus(ctx.db, ctx.outlets.map((o) => o.id)),
  ]);
  return (
    <div>
      <PageHeader
        back={
          <Link href={fromDrawer ? "/cash" : "/expenses"} className="text-indigo-600 hover:underline">
            ← {fromDrawer ? "Cash drawer" : "Expenses"}
          </Link>
        }
        title="Record expense"
        description="Lalamove, stationery, food … with a photo of the receipt"
      />
      <ExpenseForm
        outlets={ctx.outlets.map((o) => ({ id: o.id, code: o.code, name: o.name }))}
        defaultOutletId={ctx.outletId}
        categories={categories.map((c) => ({ id: c.id, name: c.name }))}
        methods={methods.map((m) => ({ id: m.id, name: m.name, isCash: m.isCash }))}
        openDrawerOutletIds={drawers.filter((d) => d.open).map((d) => d.outletId)}
        currency={profile.currency}
        today={toDateInputValue(new Date())}
        startWithCash={fromDrawer}
        returnTo={fromDrawer ? "/cash" : null}
      />
    </div>
  );
}

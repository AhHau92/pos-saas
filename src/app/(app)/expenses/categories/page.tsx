import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { listExpenseCategories } from "@/modules/expenses";
import { ExpenseCategoryManager } from "./category-manager";

export const metadata: Metadata = { title: "Expense categories" };

export default async function ExpenseCategoriesPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "expenses.manage")) return <NoAccess />;
  const categories = await listExpenseCategories(ctx.db, { includeInactive: true });
  return (
    <div>
      <PageHeader
        back={
          <Link href="/expenses" className="text-indigo-600 hover:underline">
            ← Expenses
          </Link>
        }
        title="Expense categories"
      />
      <ExpenseCategoryManager categories={categories} />
    </div>
  );
}

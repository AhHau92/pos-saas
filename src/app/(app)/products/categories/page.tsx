import type { Metadata } from "next";
import { NoAccess } from "@/components/no-access";
import { CatalogManager } from "@/components/products/catalog-manager";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { listCategories } from "@/modules/products";

export const metadata: Metadata = { title: "Categories" };

export default async function CategoriesPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "products.view")) return <NoAccess />;
  const entries = await listCategories(ctx.db);
  return (
    <div>
      <PageHeader
        title="Categories"
        description="One list for every product (used by reports and filters). Rename here and every product shows the new name; merge duplicates."
      />
      <CatalogManager kind="category" entries={entries} canManage={can(ctx.access, "products.manage")} />
    </div>
  );
}

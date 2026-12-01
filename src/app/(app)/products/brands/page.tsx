import type { Metadata } from "next";
import { NoAccess } from "@/components/no-access";
import { CatalogManager } from "@/components/products/catalog-manager";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { listBrands } from "@/modules/products";

export const metadata: Metadata = { title: "Brands" };

export default async function BrandsPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "products.view")) return <NoAccess />;
  const entries = await listBrands(ctx.db);
  return (
    <div>
      <PageHeader
        title="Brands"
        description="One list for every product. Rename here and every product shows the new name; merge duplicates (e.g. Apple / apple)."
      />
      <CatalogManager kind="brand" entries={entries} canManage={can(ctx.access, "products.manage")} />
    </div>
  );
}

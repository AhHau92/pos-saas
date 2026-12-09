import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { ProductForm } from "@/components/products/product-form";
import { PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { listBrands, listCategories } from "@/modules/products";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "New product" };

export default async function NewProductPage() {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "products.manage")) return <NoAccess />;
  const [brands, categories, profile] = await Promise.all([listBrands(ctx.db), listCategories(ctx.db), getBusinessProfile(ctx.db)]);
  return (
    <div>
      <PageHeader
        back={
          <Link href="/products" className="text-indigo-600 hover:underline">
            ← Products
          </Link>
        }
        title="New product"
      />
      <ProductForm
        brands={brands}
        categories={categories}
        costs={{ show: can(ctx.access, "reports.view"), currency: profile.currency, lockedVariantIds: [] }}
      />
    </div>
  );
}

import { readJson, tenantRoute } from "@/lib/api/handler";
import { can } from "@/lib/auth/permissions";
import { assertCan } from "@/lib/service-context";
import { getProductDetail, updateProduct } from "@/modules/products";

export const GET = tenantRoute<{ id: string }>(async ({ ctx, params }) => {
  assertCan(ctx, "products.view");
  const product = await getProductDetail(ctx.db, params.id);
  // costs only for people who may see them
  return can(ctx.access, "reports.view") ? product : { ...product, variants: product.variants.map((v) => ({ ...v, costCents: 0 })) };
});

export const PUT = tenantRoute<{ id: string }>(async ({ req, ctx, params }) =>
  updateProduct(ctx, params.id, await readJson(req)),
);

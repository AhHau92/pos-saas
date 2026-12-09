import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { ProductCosts } from "@/components/products/product-costs";
import { ProductForm } from "@/components/products/product-form";
import { buttonClass } from "@/components/ui/button";
import { Badge, Card, CardHeader, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { listStockInHistory } from "@/modules/costs";
import { listAverageCostChanges, variantStockSummary } from "@/modules/inventory";
import { CONDITION_LABELS, getProductDetail, listBrands, listCategories, PRODUCT_TYPE_LABELS } from "@/modules/products";
import { listPurchaseHistory } from "@/modules/purchasing";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Product" };

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "products.view")) return <NoAccess />;
  const { id } = await params;
  const [product, profile] = await Promise.all([getProductDetail(ctx.db, id), getBusinessProfile(ctx.db)]);
  const back = (
    <Link href="/products" className="text-indigo-600 hover:underline">
      ← Products
    </Link>
  );

  // costs: only for people who see them (reports.view)
  const showCost = can(ctx.access, "reports.view");
  const variantIds = product.variants.map((v) => v.id);
  const costData =
    showCost && product.type !== "SERVICE"
      ? await Promise.all([
          variantStockSummary(ctx.db, variantIds),
          listPurchaseHistory(ctx.db, variantIds),
          listStockInHistory(ctx.db, variantIds),
          product.type === "NON_SERIALIZED" ? listAverageCostChanges(ctx.db, variantIds) : Promise.resolve([]),
        ])
      : null;
  const costs = costData ? (
    <ProductCosts
      currency={profile.currency}
      productType={product.type}
      variants={product.variants}
      stock={costData[0]}
      purchases={costData[1]}
      stockIns={costData[2]}
      averageChanges={costData[3]}
      canChangeAverage={can(ctx.access, "inventory.adjust")}
      links={{ purchaseOrders: can(ctx.access, "purchasing.view"), adjustments: can(ctx.access, "inventory.adjust") }}
    />
  ) : null;

  if (can(ctx.access, "products.manage")) {
    const [brands, categories] = await Promise.all([listBrands(ctx.db), listCategories(ctx.db)]);
    // an accessory that has had stock: its cost is the average cost — changed only with Change average cost (a reason)
    const lockedVariantIds =
      product.type === "NON_SERIALIZED" && costData ? costData[0].filter((s) => s.hasHistory).map((s) => s.variantId) : [];
    return (
      <div>
        <PageHeader
          back={back}
          title={product.name}
          description={PRODUCT_TYPE_LABELS[product.type]}
          actions={
            product.type === "SERIALIZED" ? (
              <Link href={`/inventory/units?q=${encodeURIComponent(product.name)}`} className={buttonClass("secondary")}>
                View IMEI units
              </Link>
            ) : null
          }
        />
        <ProductForm
          // costs never reach the browser of someone who may not see them
          product={showCost ? product : { ...product, variants: product.variants.map((v) => ({ ...v, costCents: 0 })) }}
          brands={brands}
          categories={categories}
          costs={{ show: showCost, currency: profile.currency, lockedVariantIds }}
        />
        {costs}
      </div>
    );
  }

  // read-only view for cashiers
  return (
    <div>
      <PageHeader back={back} title={product.name} description={PRODUCT_TYPE_LABELS[product.type]} />
      <Card>
        <CardHeader title="Variants" />
        <Table>
          <thead>
            <tr>
              <Th>SKU</Th>
              <Th>Variant</Th>
              <Th>Condition</Th>
              <Th className="text-right">Price</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {product.variants
              .filter((v) => v.isActive)
              .map((v) => (
                <tr key={v.id}>
                  <Td className="font-mono text-xs">{v.sku}</Td>
                  <Td>{v.label}</Td>
                  <Td>
                    <Badge>{CONDITION_LABELS[v.condition]}</Badge>
                  </Td>
                  <Td className="text-right tabular-nums">{formatMoney(v.priceCents, profile.currency)}</Td>
                </tr>
              ))}
          </tbody>
        </Table>
      </Card>
      {costs}
    </div>
  );
}

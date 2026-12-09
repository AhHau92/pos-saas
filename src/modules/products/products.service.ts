import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput, requiredText } from "@/lib/validation";
import { findOrCreateCatalogEntry, loadCatalogEntry } from "./catalog.service";
import { suggestSku } from "./sku";

const CONDITIONS = ["NEW", "USED", "REFURBISHED"] as const;
const TYPES = ["SERIALIZED", "NON_SERIALIZED", "SERVICE"] as const;

const variantSchema = z.object({
  /** Present when updating an existing variant */
  id: idSchema.optional(),
  /** Blank = generate automatically */
  sku: z.string().trim().max(64).optional().nullable(),
  barcode: optionalText(64),
  color: optionalText(40),
  storage: optionalText(20),
  ram: optionalText(20),
  condition: z.enum(CONDITIONS),
  priceCents: centsSchema,
  /**
   * Leave out to keep the cost. Only for people who see costs (reports.view). A quantity item that has had stock has an
   * average cost: it changes only with "Change average cost" (costs module, with a reason), never here.
   */
  costCents: centsSchema.optional(),
  minStock: z.number().int().min(0).max(100000).optional(),
  isActive: z.boolean().optional(),
});

const productSchema = z.object({
  name: requiredText(120),
  type: z.enum(TYPES),
  /** Product form: chosen from Products → Brands / Categories (null = none) */
  brandId: idSchema.optional().nullable(),
  categoryId: idSchema.optional().nullable(),
  /** Older callers: by name (an existing one is used, any capitals; otherwise it is created) */
  brandName: optionalText(60),
  categoryName: optionalText(60),
  description: optionalText(1000),
  isActive: z.boolean().optional(),
  /** Warranty days for this product (null = the shop's default for the condition; 0 = none) */
  warrantyDays: z.number().int().min(0).max(3650).optional().nullable(),
  /** No fixed price: typed at the POS when it is sold */
  priceAtSale: z.boolean().optional(),
  variants: z.array(variantSchema).min(1, "Add at least one variant (SKU)").max(200),
});

export type VariantInput = z.infer<typeof variantSchema>;
export type NewProductInput = {
  name: string;
  type: (typeof TYPES)[number];
  brandName: string | null;
  categoryName: string | null;
  description?: string | null;
  warrantyDays?: number | null;
  priceAtSale?: boolean;
  variants: VariantInput[];
};

const findOrCreateBrand = (tx: TenantTx, name: string | null) => findOrCreateCatalogEntry(tx, "brand", name);
const findOrCreateCategory = (tx: TenantTx, name: string | null) => findOrCreateCatalogEntry(tx, "category", name);

/** The brand / category names the form chose (by id), or the names it typed (older callers). */
async function resolveCatalogNames(
  tx: TenantTx,
  data: { brandId?: string | null; categoryId?: string | null; brandName?: string | null; categoryName?: string | null },
): Promise<{ brandName: string | null; categoryName: string | null }> {
  const brandName = data.brandId !== undefined ? ((await loadCatalogEntry(tx, "brand", data.brandId))?.name ?? null) : emptyToNull(data.brandName);
  const categoryName =
    data.categoryId !== undefined ? ((await loadCatalogEntry(tx, "category", data.categoryId))?.name ?? null) : emptyToNull(data.categoryName);
  return { brandName, categoryName };
}

/** Ensures SKUs / barcodes in the submission are unique among themselves. */
function assertNoDuplicatesInInput(variants: VariantInput[]): void {
  const skus = new Set<string>();
  const barcodes = new Set<string>();
  for (const v of variants) {
    const sku = v.sku?.trim().toUpperCase();
    if (sku) {
      if (skus.has(sku)) throw new ValidationError(`SKU ${sku} is used twice`);
      skus.add(sku);
    }
    const barcode = v.barcode?.trim();
    if (barcode) {
      if (barcodes.has(barcode)) throw new ValidationError(`Barcode ${barcode} is used twice`);
      barcodes.add(barcode);
    }
  }
}

async function resolveSku(
  tx: TenantTx,
  variant: VariantInput,
  context: { productName: string; brandName: string | null; excludeVariantId?: string },
): Promise<string> {
  const requested = variant.sku?.trim().toUpperCase();
  if (requested) {
    const clash = await tx.productVariant.findUnique({ where: { sku: requested } });
    if (clash && clash.id !== context.excludeVariantId) throw new ConflictError(`SKU ${requested} already exists`);
    return requested;
  }
  const base = suggestSku({
    brand: context.brandName,
    name: context.productName,
    storage: variant.storage,
    color: variant.color,
    condition: variant.condition,
  });
  for (let attempt = 1; attempt < 1000; attempt++) {
    const candidate = attempt === 1 ? base : `${base}-${attempt}`;
    const clash = await tx.productVariant.findUnique({ where: { sku: candidate } });
    if (!clash || clash.id === context.excludeVariantId) return candidate;
  }
  throw new ConflictError("Could not generate a unique SKU; please enter one");
}

async function assertBarcodeFree(tx: TenantTx, barcode: string | null, excludeVariantId?: string): Promise<void> {
  if (!barcode) return;
  const clash = await tx.productVariant.findUnique({ where: { barcode } });
  if (clash && clash.id !== excludeVariantId) throw new ConflictError(`Barcode ${barcode} already exists`);
}

function variantValues(v: VariantInput) {
  return {
    barcode: emptyToNull(v.barcode),
    color: emptyToNull(v.color),
    storage: emptyToNull(v.storage),
    ram: emptyToNull(v.ram),
    condition: v.condition,
    priceCents: v.priceCents,
    minStock: v.minStock ?? 0,
    isActive: v.isActive ?? true,
  };
}

export async function createProduct(ctx: ServiceContext, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "products.manage");
  const data = parseInput(productSchema, input);
  assertNoDuplicatesInInput(data.variants);
  if (data.variants.some((v) => (v.costCents ?? 0) !== 0)) assertCan(ctx, "reports.view");

  return ctx.db.$transaction(async (tx) => {
    const { brandName, categoryName } = await resolveCatalogNames(tx, data);
    const created = await createProductTx(tx, {
      name: data.name,
      type: data.type,
      brandName,
      categoryName,
      description: emptyToNull(data.description),
      warrantyDays: data.warrantyDays ?? null,
      priceAtSale: data.priceAtSale ?? false,
      variants: data.variants,
      isActive: data.isActive,
    });
    return { id: created.id };
  });
}

/** Creates a product and its variants inside the caller's transaction (product form, Excel import). */
export async function createProductTx(
  tx: TenantTx,
  data: NewProductInput & { isActive?: boolean },
): Promise<{ id: string; variantIds: string[] }> {
  const product = await tx.product.create({
    data: {
      name: data.name,
      type: data.type,
      brandId: await findOrCreateBrand(tx, data.brandName),
      categoryId: await findOrCreateCategory(tx, data.categoryName),
      description: data.description ?? null,
      isActive: data.isActive ?? true,
      warrantyDays: data.warrantyDays ?? null,
      priceAtSale: data.priceAtSale ?? false,
    },
  });
  const variantIds = await addVariantsTx(tx, product.id, data.variants, { productName: data.name, brandName: data.brandName });
  return { id: product.id, variantIds };
}

/** Adds variants (SKUs) to a product inside the caller's transaction. Blank SKU = generated. */
export async function addVariantsTx(
  tx: TenantTx,
  productId: string,
  variants: VariantInput[],
  context: { productName: string; brandName: string | null },
): Promise<string[]> {
  assertNoDuplicatesInInput(variants);
  const ids: string[] = [];
  for (const v of variants) {
    const values = variantValues(v);
    await assertBarcodeFree(tx, values.barcode);
    const created = await tx.productVariant.create({
      data: {
        ...values,
        productId,
        sku: await resolveSku(tx, v, context),
        costCents: v.costCents ?? 0,
      },
    });
    ids.push(created.id);
  }
  return ids;
}

/**
 * Updates a product and its variants. Variants missing from the input are deactivated
 * (never deleted — they may be referenced by stock and sales history).
 */
export async function updateProduct(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "products.manage");
  const data = parseInput(productSchema, input);
  assertNoDuplicatesInInput(data.variants);

  return ctx.db.$transaction(async (tx) => {
    const { brandName, categoryName } = await resolveCatalogNames(tx, data);
    const product = await tx.product.findUnique({ where: { id }, include: { variants: true } });
    if (!product) throw new NotFoundError("Product not found");
    if (product.isSystem) throw new ValidationError(`${product.name} is created by the system and cannot be edited`);

    if (product.type !== data.type) {
      const variantIds = product.variants.map((v) => v.id);
      const [movements, saleItems] = await Promise.all([
        tx.inventoryMovement.count({ where: { variantId: { in: variantIds } } }),
        tx.saleItem.count({ where: { variantId: { in: variantIds } } }),
      ]);
      if (movements > 0 || saleItems > 0) {
        throw new ValidationError("The product type cannot change after stock or sales exist");
      }
    }

    await tx.product.update({
      where: { id },
      data: {
        name: data.name,
        type: data.type,
        brandId: await findOrCreateBrand(tx, brandName),
        categoryId: await findOrCreateCategory(tx, categoryName),
        description: emptyToNull(data.description),
        isActive: data.isActive ?? true,
        ...(data.warrantyDays === undefined ? {} : { warrantyDays: data.warrantyDays }),
        ...(data.priceAtSale === undefined ? {} : { priceAtSale: data.priceAtSale }),
      },
    });

    const existing = new Map(product.variants.map((v) => [v.id, v]));
    const keptIds = new Set<string>();
    for (const v of data.variants) {
      const values = variantValues(v);
      if (v.id) {
        const before = existing.get(v.id);
        if (!before) throw new ValidationError("Variant does not belong to this product");
        keptIds.add(v.id);
        if (v.costCents !== undefined && v.costCents !== before.costCents) await assertCostEditable(tx, ctx, product.type, before);
        await assertBarcodeFree(tx, values.barcode, v.id);
        await tx.productVariant.update({
          where: { id: v.id },
          data: {
            ...values,
            sku: await resolveSku(tx, v, { productName: data.name, brandName, excludeVariantId: v.id }),
            costCents: v.costCents,
          },
        });
      } else {
        if ((v.costCents ?? 0) !== 0) assertCan(ctx, "reports.view");
        await assertBarcodeFree(tx, values.barcode);
        await tx.productVariant.create({
          data: {
            ...values,
            productId: id,
            sku: await resolveSku(tx, v, { productName: data.name, brandName }),
            costCents: v.costCents ?? 0,
          },
        });
      }
    }
    const removed = [...existing.keys()].filter((variantId) => !keptIds.has(variantId));
    if (removed.length > 0) {
      await tx.productVariant.updateMany({ where: { id: { in: removed } }, data: { isActive: false } });
    }
    return { id };
  });
}

/**
 * The product form may change a variant's cost only for people who see costs, and not the average cost of a quantity
 * item that has had stock (that goes through "Change average cost": a reason and a stock ledger line).
 * Phones: the variant's cost is only the usual cost (each IMEI has its own); services have none.
 */
async function assertCostEditable(
  tx: TenantTx,
  ctx: ServiceContext,
  type: (typeof TYPES)[number],
  variant: { id: string; sku: string },
): Promise<void> {
  assertCan(ctx, "reports.view");
  if (type !== "NON_SERIALIZED") return;
  const moved = await tx.inventoryMovement.count({ where: { variantId: variant.id } });
  if (moved > 0) {
    throw new ValidationError(
      `${variant.sku}: this is the average cost of its stock — change it with Change average cost (Stock & costs, below the form), with a reason`,
    );
  }
}

/**
 * Moving-average cost for quantity items, maintained by the inventory module on goods receipt.
 * (ProductVariant belongs to this module, so the write happens here.)
 */
export async function setVariantCost(tx: TenantTx, variantId: string, costCents: number): Promise<void> {
  await tx.productVariant.update({ where: { id: variantId }, data: { costCents: Math.max(0, Math.round(costCents)) } });
}

/**
 * A system service product (e.g. "Repair service", SKU SVC-REPAIR) used for lines the system builds itself.
 * Created the first time it is needed, inside the caller's transaction.
 */
export async function ensureSystemServiceVariant(
  tx: TenantTx,
  input: { sku: string; name: string; categoryName: string },
): Promise<{ id: string }> {
  const existing = await tx.productVariant.findUnique({ where: { sku: input.sku }, include: { product: true } });
  if (existing) {
    if (existing.product.type !== "SERVICE") throw new ValidationError(`SKU ${input.sku} is used by another product — rename that SKU first`);
    if (!existing.product.isSystem) await tx.product.update({ where: { id: existing.productId }, data: { isSystem: true } });
    return { id: existing.id };
  }
  const product = await tx.product.create({
    data: {
      name: input.name,
      type: "SERVICE",
      isSystem: true,
      categoryId: await findOrCreateCategory(tx, input.categoryName),
      description: "Created by the system",
    },
  });
  const variant = await tx.productVariant.create({
    data: { productId: product.id, sku: input.sku, condition: "NEW", priceCents: 0, costCents: 0 },
  });
  return { id: variant.id };
}


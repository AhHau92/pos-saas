/**
 * Brands and categories (catalog lists). Pure module — safe in client components.
 * Products point to a brand / category by id, so renaming one changes it on every product at once.
 */

export type CatalogKind = "brand" | "category";

export const CATALOG_LABELS: Record<CatalogKind, { one: string; many: string; path: string; api: string }> = {
  brand: { one: "Brand", many: "Brands", path: "/products/brands", api: "/api/brands" },
  category: { one: "Category", many: "Categories", path: "/products/categories", api: "/api/categories" },
};

/** "  Apple   Inc " → "Apple Inc". Names are compared without case and extra spaces ("apple" = "Apple"). */
export function normalizeCatalogName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function sameCatalogName(a: string | null | undefined, b: string | null | undefined): boolean {
  return normalizeCatalogName(a ?? "").toLowerCase() === normalizeCatalogName(b ?? "").toLowerCase();
}

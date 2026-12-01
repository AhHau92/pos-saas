export {
  createProduct,
  updateProduct,
  setVariantCost,
  // Write side for other modules — call ONLY inside the caller's transaction (tx)
  createProductTx,
  addVariantsTx,
  ensureSystemServiceVariant,
  type VariantInput,
  type NewProductInput,
} from "./products.service";
// Brands and categories (Products → Brands / Categories)
export { createCatalogEntry, renameCatalogEntry, mergeCatalogEntry, deleteCatalogEntry } from "./catalog.service";
export { CATALOG_LABELS, normalizeCatalogName, sameCatalogName, type CatalogKind } from "./catalog";
export {
  listProducts,
  getProductDetail,
  searchVariants,
  listBrands,
  listCategories,
  type CatalogEntry,
  type ProductListItem,
  type ProductDetail,
  type VariantDTO,
  type VariantSearchResult,
} from "./products.queries";
export {
  suggestSku,
  variantLabel,
  CONDITION_LABELS,
  PRODUCT_TYPE_LABELS,
  type ConditionValue,
  type ProductTypeValue,
} from "./sku";

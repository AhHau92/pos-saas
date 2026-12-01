import assert from "node:assert/strict";
import { test } from "node:test";
import { buildXlsx } from "../src/lib/xlsx";
import { checkImport, runImport } from "../src/modules/imports/import.service";
import { OWNER_ACCESS } from "../src/lib/auth/permissions";

// A tiny in-memory shop: iPhone 16 Pro 256GB Black Titanium (APL-IP16P-256-BLK) and a Galaxy S25 Ultra.
const brands = [{ id: "b-apple", name: "Apple" }, { id: "b-sam", name: "Samsung" }];
const products = [
  { id: "p1", name: "iPhone 16 Pro", type: "SERIALIZED", brandId: "b-apple" },
  { id: "p2", name: "Galaxy S25 Ultra", type: "SERIALIZED", brandId: "b-sam" },
];
const variants = [
  { id: "v1", productId: "p1", sku: "APL-IP16P-256-BLK", barcode: null, color: "Black Titanium", storage: "256GB", ram: null, condition: "NEW", priceCents: 174900 },
  { id: "v2", productId: "p2", sku: "SAM-S25U-256-BLK", barcode: null, color: "Titanium Black", storage: "256GB", ram: "12GB", condition: "NEW", priceCents: 179800 },
];
const brandOf = (id: string | null) => brands.find((b) => b.id === id) ?? null;
const productOf = (id: string) => {
  const p = products.find((x) => x.id === id)!;
  return { ...p, brand: brandOf(p.brandId) };
};
const db = {
  outlet: { findMany: async () => [] },
  brand: { findMany: async () => brands },
  category: { findMany: async () => [] },
  product: {
    findMany: async ({ where }: { where: { OR: { name: { equals: string } }[] } }) => {
      const names = where.OR.map((o) => o.name.equals.toLowerCase());
      return products
        .filter((p) => names.includes(p.name.toLowerCase()))
        .map((p) => ({ ...productOf(p.id), variants: variants.filter((v) => v.productId === p.id) }));
    },
  },
  productVariant: {
    findMany: async ({ where }: { where: { sku?: { in: string[] }; barcode?: { in: string[] } } }) =>
      where.sku ? variants.filter((v) => where.sku!.in.includes(v.sku)).map((v) => ({ ...v, product: productOf(v.productId) })) : [],
  },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
};
const ctx = { db, userId: "u1", access: OWNER_ACCESS, outletId: "o1", outletIds: null } as never;

const HEADER = ["Product name", "Type", "Brand", "Storage", "RAM", "Colour", "Condition", "SKU", "Selling price"];
const file = (rows: (string | number)[][]) =>
  buildXlsx([{ name: "Products", columns: HEADER.map((h) => ({ header: h })), rows }]);

test("import check: an existing SKU with other product details is an error, not a silent skip", async () => {
  const r = await checkImport(
    ctx,
    "PRODUCTS",
    file([
      ["Galaxy S25 Ultra", "Phone", "Samsung", "256GB", "12GB", "Titanium Black", "New", "APL-IP16P-256-BLK", 1798], // wrong SKU
      ["iPhone 16 Pro", "Phone", "Apple", "512GB", "", "Black Titanium", "New", "APL-IP16P-256-BLK", 2069], // wrong storage
      ["iphone 16 PRO", "Phone", "apple", "256gb", "", "black titanium", "New", "APL-IP16P-256-BLK", 1699], // same → skip
      ["iPhone 16 Pro", "Phone", "Apple", "256GB", "", "Black Titanium", "New", "MY-OWN-SKU", 1749], // model exists under another SKU
      ["Galaxy S25 Ultra", "Phone", "Samsung", "256GB", "12GB", "Titanium Black", "New", "", 1798], // same model, blank SKU → skip
      ["Pixel 9 Pro", "Phone", "Google", "256GB", "16GB", "Hazel", "New", "GGL-PX9P-256-HZL", 1499], // new
      ["Pixel 9 Pro Fold", "Phone", "Google", "256GB", "16GB", "Obsidian", "New", "GGL-PX9P-256-HZL", 2399], // SKU twice in file
    ]),
    "t.xlsx",
  );
  const byRow = new Map(r.rows.map((x) => [x.row, x]));
  assert.equal(byRow.get(2)?.status, "error");
  assert.match(byRow.get(2)!.message, /already "iPhone 16 Pro 256GB Black Titanium · Apple".*product name, brand, RAM, colour/);
  assert.equal(byRow.get(3)?.status, "error");
  assert.match(byRow.get(3)!.message, /the storage in this row is different/);
  assert.equal(byRow.get(4)?.status, "skip");
  assert.match(byRow.get(4)!.message, /not changed \(price stays 1749\.00\)/);
  assert.equal(byRow.get(5)?.status, "error");
  assert.match(byRow.get(5)!.message, /already in the system as SKU APL-IP16P-256-BLK/);
  assert.equal(byRow.get(6)?.status, "skip");
  assert.equal(byRow.get(7)?.status, "ok");
  assert.equal(byRow.get(8)?.status, "error");
  assert.match(byRow.get(8)!.message, /also on row 7/);
  assert.deepEqual([r.ok, r.skipped, r.errors], [1, 2, 4]);

  await assert.rejects(() => runImport(ctx, "PRODUCTS", file([["iPhone 16 Pro", "Phone", "Apple", "512GB", "", "Black Titanium", "New", "APL-IP16P-256-BLK", 2069]]), "t.xlsx"), /nothing was imported/);
});

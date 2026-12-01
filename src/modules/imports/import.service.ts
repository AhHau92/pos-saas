/**
 * Excel / CSV import: check (nothing is saved) → import (one transaction, all or nothing).
 *
 * The file is checked again inside the import transaction — the earlier check is never trusted. Rows that
 * already exist are skipped and never changed. Writes go through the owning modules: products
 * (createProductTx / addVariantsTx), inventory (createAdjustmentDocument + receiveStock, reason OPENING_STOCK)
 * and sales (insertCustomerTx). This module reads other tables only to check the file.
 * See docs/04-business-flows.md §11.
 */
import type { TenantTx } from "@/lib/db/tenant";
import { isValidEmail, normalizeEmail } from "@/lib/contact";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ValidationError } from "@/lib/errors";
import { assertCan, type ServiceContext, worksAt } from "@/lib/service-context";
import { readSpreadsheet, SpreadsheetError } from "@/lib/xlsx";
import {
  createAdjustmentDocument,
  normalizeGrade,
  parseIdentifierToken,
  receiveStock,
  UNIT_STATUS_LABELS,
  type IncomingUnit,
} from "@/modules/inventory";
import { addVariantsTx, createProductTx, PRODUCT_TYPE_LABELS, variantLabel, type VariantInput } from "@/modules/products";
import { insertCustomerTx, normalizePhone } from "@/modules/sales";
import {
  CellError,
  IMPORT_TEMPLATES,
  mapSheet,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  parseCondition,
  parseIntCell,
  parseMoneyCell,
  parseProductType,
  plural,
  textCell,
  type ImportCheckResult,
  type ImportRecord,
  type ImportRowResult,
  type ImportRunResult,
  type ImportTypeKey,
} from "./templates";

type Check<P> = { rows: ImportRowResult[]; summary: string[]; plan: P; created: number };

/** Collects the messages of one row; parsers throw CellError, which is recorded and the row continues. */
class RowErrors {
  messages: string[] = [];
  take<T>(fn: () => T): T | null {
    try {
      return fn();
    } catch (error) {
      if (error instanceof CellError) {
        this.messages.push(error.message);
        return null;
      }
      throw error;
    }
  }
  add(message: string) {
    this.messages.push(message);
  }
  get any() {
    return this.messages.length > 0;
  }
}

const lower = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** "iPhone 16 Pro 256GB Black Titanium (Apple)" */
function describeVariant(
  name: string,
  brand: string | null,
  v: { storage?: string | null; ram?: string | null; color?: string | null; condition?: string | null },
): string {
  const memory = v.ram && v.storage ? `${v.ram}/${v.storage}` : (v.storage ?? v.ram ?? null);
  const condition = v.condition && v.condition !== "NEW" ? (v.condition === "USED" ? "Used" : "Refurbished") : null;
  return [name, memory, v.color, condition ? `(${condition})` : null, brand ? `· ${brand}` : null].filter(Boolean).join(" ");
}

// ───────────────────────── products ─────────────────────────

type ProductPlan = {
  products: {
    productId: string | null;
    name: string;
    type: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE";
    brandName: string | null;
    categoryName: string | null;
    variants: VariantInput[];
  }[];
};

async function checkProducts(db: TenantTx, records: ImportRecord[]): Promise<Check<ProductPlan>> {
  type Parsed = {
    record: ImportRecord;
    errors: RowErrors;
    name: string | null;
    type: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE" | null;
    brand: string | null;
    category: string | null;
    variant: VariantInput | null;
  };
  const parsed: Parsed[] = records.map((record) => {
    const v = record.values;
    const errors = new RowErrors();
    const name = errors.take(() => textCell(v.name ?? "", "Product name", 120, true));
    const type = errors.take(() => parseProductType(v.type ?? ""));
    const brand = errors.take(() => textCell(v.brand ?? "", "Brand", 60));
    const category = errors.take(() => textCell(v.category ?? "", "Category", 60));
    const storage = errors.take(() => textCell(v.storage ?? "", "Storage", 20));
    const ram = errors.take(() => textCell(v.ram ?? "", "RAM", 20));
    const color = errors.take(() => textCell(v.color ?? "", "Colour", 40));
    const condition = errors.take(() => parseCondition(v.condition ?? ""));
    const sku = errors.take(() => textCell(v.sku ?? "", "SKU", 64))?.toUpperCase() ?? null;
    if (sku && !/^[A-Z0-9][A-Z0-9._\-/]*$/.test(sku)) errors.add(`SKU "${sku}" may only use letters, numbers and - _ . /`);
    const barcode = errors.take(() => textCell(v.barcode ?? "", "Barcode", 64));
    const price = errors.take(() => parseMoneyCell(v.price ?? "", "Selling price"));
    if (price === null && !errors.messages.some((m) => m.startsWith("Selling price"))) errors.add("Selling price is required");
    const cost = errors.take(() => parseMoneyCell(v.cost ?? "", "Cost price"));
    const minStock = errors.take(() => parseIntCell(v.minStock ?? "", "Min stock", 0, 100000));
    const variant: VariantInput | null =
      condition && price !== null
        ? { sku, barcode, color, storage, ram, condition, priceCents: price, costCents: cost ?? 0, minStock: minStock ?? 0 }
        : null;
    return { record, errors, name, type, brand, category, variant };
  });

  // existing data
  const skus = parsed.map((p) => p.variant?.sku).filter((s): s is string => Boolean(s));
  const barcodes = parsed.map((p) => p.variant?.barcode).filter((s): s is string => Boolean(s));
  const names = [...new Set(parsed.map((p) => p.name).filter((n): n is string => Boolean(n)))];
  const [skuRows, barcodeRows, products, brands, categories] = await Promise.all([
    skus.length
      ? db.productVariant.findMany({
          where: { sku: { in: skus } },
          select: {
            sku: true,
            color: true,
            storage: true,
            ram: true,
            condition: true,
            priceCents: true,
            product: { select: { name: true, type: true, brand: { select: { name: true } } } },
          },
        })
      : [],
    barcodes.length ? db.productVariant.findMany({ where: { barcode: { in: barcodes } }, select: { sku: true, barcode: true } }) : [],
    names.length
      ? db.product.findMany({
          where: { OR: names.map((n) => ({ name: { equals: n, mode: "insensitive" as const } })) },
          select: {
            id: true,
            name: true,
            type: true,
            brand: { select: { name: true } },
            variants: { select: { sku: true, color: true, storage: true, ram: true, condition: true } },
          },
        })
      : [],
    db.brand.findMany({ select: { name: true } }),
    db.category.findMany({ select: { name: true } }),
  ]);
  const existingBySku = new Map(skuRows.map((r) => [r.sku.toUpperCase(), r]));
  const barcodeOwner = new Map(barcodeRows.map((r) => [r.barcode ?? "", r.sku]));
  const brandNames = new Set(brands.map((b) => lower(b.name)));
  const categoryNames = new Set(categories.map((c) => lower(c.name)));
  const productKey = (name: string, brand: string | null) => `${lower(name)}|${lower(brand)}`;
  const existingProduct = new Map(products.map((p) => [productKey(p.name, p.brand?.name ?? null), p]));
  const specKey = (v: { color?: string | null; storage?: string | null; ram?: string | null; condition?: string | null }) =>
    [lower(v.storage), lower(v.ram), lower(v.color), v.condition ?? "NEW"].join("|");

  const rows: ImportRowResult[] = [];
  const seenSku = new Map<string, number>();
  const seenBarcode = new Map<string, number>();
  const seenSpec = new Map<string, number>();
  const groupType = new Map<string, { type: string; row: number }>();
  const plan = new Map<string, ProductPlan["products"][number]>();
  const newBrands = new Set<string>();
  const newCategories = new Set<string>();
  let newProducts = 0;

  for (const p of parsed) {
    const { record, errors } = p;
    const label = p.name ? `${p.name}${p.variant ? ` ${[p.variant.storage, p.variant.color].filter(Boolean).join(" ")}` : ""}`.trim() : "";
    if (p.name && p.type && p.variant) {
      const key = productKey(p.name, p.brand);
      const v = p.variant;
      const spec = `${key}#${specKey(v)}`;
      const existing = existingProduct.get(key);
      // rows that pass (new or skipped) are what later rows are compared with
      const remember = () => {
        if (v.sku) seenSku.set(v.sku, record.row);
        if (v.barcode) seenBarcode.set(v.barcode, record.row);
        seenSpec.set(spec, record.row);
      };

      // 1. product type must match the product in the system / earlier rows of the same product
      const firstType = groupType.get(key);
      if (existing && existing.type !== p.type) {
        errors.add(`"${existing.name}" already exists as ${PRODUCT_TYPE_LABELS[existing.type]}`);
      } else if (firstType && firstType.type !== p.type) {
        errors.add(`Same product as row ${firstType.row} but a different type`);
      } else if (!firstType) groupType.set(key, { type: p.type, row: record.row });

      // 2. SKU already in the system: skip only when it is the same product and variant — otherwise the SKU
      //    or the product details are wrong, and skipping would hide the mistake.
      const bySku = !errors.any && v.sku ? existingBySku.get(v.sku) : undefined;
      if (bySku && v.sku) {
        const systemLabel = describeVariant(bySku.product.name, bySku.product.brand?.name ?? null, bySku);
        const differences = [
          lower(bySku.product.name) !== lower(p.name) ? "product name" : null,
          p.brand && lower(bySku.product.brand?.name) !== lower(p.brand) ? "brand" : null,
          bySku.product.type !== p.type ? "type" : null,
          lower(bySku.storage) !== lower(v.storage) ? "storage" : null,
          lower(bySku.ram) !== lower(v.ram) ? "RAM" : null,
          lower(bySku.color) !== lower(v.color) ? "colour" : null,
          bySku.condition !== v.condition ? "condition" : null,
        ].filter(Boolean);
        if (differences.length > 0) {
          errors.add(
            `SKU ${v.sku} is already "${systemLabel}" in the system — the ${differences.join(", ")} in this row ${
              differences.length === 1 ? "is" : "are"
            } different. Check the SKU (or leave it blank for a new one) or the product details`,
          );
        } else {
          const priceNote = bySku.priceCents !== v.priceCents ? ` (price stays ${(bySku.priceCents / 100).toFixed(2)})` : "";
          remember();
          rows.push({ row: record.row, status: "skip", label, message: `SKU ${v.sku} already exists — not changed${priceNote}` });
          continue;
        }
      }

      // 3. the same model / storage / colour / condition already in the system under another SKU
      const sameVariant = !errors.any ? existing?.variants.find((ev) => specKey(ev) === specKey(v)) : undefined;
      if (sameVariant && v.sku && sameVariant.sku.toUpperCase() !== v.sku) {
        errors.add(`This model is already in the system as SKU ${sameVariant.sku} — use that SKU, or leave SKU blank`);
      } else if (sameVariant) {
        remember();
        rows.push({ row: record.row, status: "skip", label, message: `Already exists as SKU ${sameVariant.sku} — not changed` });
        continue;
      }

      // 4. duplicates inside the file (compared with rows that passed)
      if (!errors.any) {
        const dupSku = v.sku ? seenSku.get(v.sku) : undefined;
        const dupSpec = seenSpec.get(spec);
        const dupBarcode = v.barcode ? seenBarcode.get(v.barcode) : undefined;
        if (dupSku) errors.add(`SKU ${v.sku} is also on row ${dupSku}`);
        else if (dupSpec) errors.add(`Same product, storage, colour and condition as row ${dupSpec}`);
        if (dupBarcode) errors.add(`Barcode ${v.barcode} is also on row ${dupBarcode}`);
      }

      // 5. barcode used by another SKU in the system
      if (!errors.any && v.barcode && barcodeOwner.has(v.barcode)) {
        errors.add(`Barcode ${v.barcode} is already used by SKU ${barcodeOwner.get(v.barcode)}`);
      }

      if (!errors.any) {
        remember();
        let item = plan.get(key);
        if (!item) {
          item = { productId: existing?.id ?? null, name: existing?.name ?? p.name, type: p.type, brandName: p.brand, categoryName: p.category, variants: [] };
          plan.set(key, item);
          if (!existing) newProducts += 1;
        }
        item.variants.push(v);
        if (p.brand && !brandNames.has(lower(p.brand))) newBrands.add(p.brand);
        if (p.category && !categoryNames.has(lower(p.category))) newCategories.add(p.category);
        rows.push({
          row: record.row,
          status: "ok",
          label,
          message: `${existing ? `New SKU for ${existing.name}` : "New product"}${v.sku ? ` · ${v.sku}` : " · SKU created automatically"}`,
        });
        continue;
      }
    }
    rows.push({ row: record.row, status: "error", label, message: errors.messages.join("; ") || "Check this row" });
  }

  const variants = [...plan.values()].reduce((s, p) => s + p.variants.length, 0);
  const summary = [
    plural(newProducts, "new product"),
    plural(variants, "new SKU"),
    ...(newBrands.size ? [`${plural(newBrands.size, "new brand")} will be added to Products → Brands: ${[...newBrands].join(", ")} — check the spelling`] : []),
    ...(newCategories.size
      ? [`${plural(newCategories.size, "new category", "new categories")} will be added to Products → Categories: ${[...newCategories].join(", ")} — check the spelling`]
      : []),
  ];
  return { rows, summary, plan: { products: [...plan.values()] }, created: variants };
}

async function importProducts(tx: TenantTx, plan: ProductPlan): Promise<Record<string, unknown>> {
  // SKUs typed in the file first, then generated ones (a generated SKU never takes a typed one)
  const ids = new Map<number, string>();
  let products = 0;
  for (const [i, p] of plan.products.entries()) {
    const typed = p.variants.filter((v) => v.sku);
    if (p.productId) {
      await addVariantsTx(tx, p.productId, typed, { productName: p.name, brandName: p.brandName });
      ids.set(i, p.productId);
    } else {
      const created = await createProductTx(tx, { name: p.name, type: p.type, brandName: p.brandName, categoryName: p.categoryName, variants: typed });
      ids.set(i, created.id);
      products += 1;
    }
  }
  for (const [i, p] of plan.products.entries()) {
    const generated = p.variants.filter((v) => !v.sku);
    if (generated.length) await addVariantsTx(tx, ids.get(i)!, generated, { productName: p.name, brandName: p.brandName });
  }
  return { products, variants: plan.products.reduce((s, p) => s + p.variants.length, 0) };
}

// ───────────────────────── opening stock ─────────────────────────

type StockGroup = { variantId: string; costCents: number; serialized: boolean; quantity: number; units: IncomingUnit[] };
type StockPlan = { outlets: { outletId: string; code: string; groups: StockGroup[] }[] };

async function checkStock(db: TenantTx, records: ImportRecord[], ctx: Pick<ServiceContext, "outletIds">): Promise<Check<StockPlan>> {
  const skus = [...new Set(records.map((r) => (r.values.sku ?? "").trim().toUpperCase()).filter(Boolean))];
  const [outlets, variants] = await Promise.all([
    db.outlet.findMany({ select: { id: true, code: true, isActive: true } }),
    skus.length
      ? db.productVariant.findMany({
          where: { sku: { in: skus } },
          select: {
            id: true,
            sku: true,
            isActive: true,
            costCents: true,
            color: true,
            storage: true,
            ram: true,
            condition: true,
            product: { select: { name: true, type: true, isActive: true } },
          },
        })
      : [],
  ]);
  const outletByCode = new Map(outlets.map((o) => [o.code.toUpperCase(), o]));
  const variantBySku = new Map(variants.map((v) => [v.sku.toUpperCase(), v]));

  type Parsed = {
    record: ImportRecord;
    errors: RowErrors;
    outlet: (typeof outlets)[number] | null;
    variant: (typeof variants)[number] | null;
    imei: string | null;
    serial: string | null;
    quantity: number | null;
    cost: number | null;
    grade: string | null;
    battery: number | null;
    notes: string | null;
  };
  const parsed: Parsed[] = records.map((record) => {
    const v = record.values;
    const errors = new RowErrors();
    const code = (v.outlet ?? "").trim().toUpperCase();
    const outlet = code ? (outletByCode.get(code) ?? null) : null;
    if (!code) errors.add("Outlet code is required");
    else if (!outlet) errors.add(`Outlet "${code}" not found (use ${outlets.filter((o) => o.isActive).map((o) => o.code).join(", ")})`);
    else if (!outlet.isActive) errors.add(`Outlet ${code} is not active`);
    else if (!worksAt(ctx, outlet.id)) errors.add(`You do not work at outlet ${code}`);

    const sku = (v.sku ?? "").trim().toUpperCase();
    const variant = sku ? (variantBySku.get(sku) ?? null) : null;
    if (!sku) errors.add("SKU is required");
    else if (!variant) errors.add(`SKU ${sku} not found — import it under Products first`);
    else if (!variant.isActive || !variant.product.isActive) errors.add(`SKU ${sku} is not active`);
    else if (variant.product.type === "SERVICE") errors.add(`${sku} is a service and has no stock`);

    let imei: string | null = null;
    let serial: string | null = null;
    const identifier = (v.identifier ?? "").trim();
    if (identifier) {
      try {
        const ids = parseIdentifierToken(identifier);
        if (ids.length !== 1) errors.add("Put one IMEI / serial number per row");
        else {
          imei = ids[0].imei;
          serial = ids[0].serialNumber;
        }
      } catch (error) {
        errors.add(error instanceof Error ? error.message : String(error));
      }
    }
    const quantity = errors.take(() => parseIntCell(v.quantity ?? "", "Quantity", 1, 100000));
    const cost = errors.take(() => parseMoneyCell(v.cost ?? "", "Cost price"));
    const gradeText = (v.grade ?? "").trim();
    const grade = gradeText ? normalizeGrade(gradeText) : null;
    if (gradeText && !grade) errors.add(`Grade "${gradeText}" — use A+, A, B, C or D`);
    const battery = errors.take(() => parseIntCell(v.battery ?? "", "Battery %", 0, 100));
    const notes = errors.take(() => textCell(v.notes ?? "", "Notes", 200));

    if (variant && variant.product.type === "SERIALIZED") {
      if (!identifier) errors.add("IMEI / serial no. is required for phones (one row per device)");
      if (quantity !== null && quantity !== 1) errors.add("Phones: one row per device (quantity 1 or blank)");
    } else if (variant && variant.product.type === "NON_SERIALIZED") {
      if (identifier) errors.add(`${sku} is counted by quantity — leave IMEI blank`);
      if (quantity === null && !errors.messages.some((m) => m.startsWith("Quantity"))) errors.add("Quantity is required for accessories");
      if (grade || battery !== null) errors.add("Grade and battery are only for phones");
    }
    return { record, errors, outlet, variant, imei, serial, quantity, cost, grade, battery, notes };
  });

  // devices already in the system
  const imeis = parsed.map((p) => p.imei).filter((s): s is string => Boolean(s));
  const serials = parsed.map((p) => p.serial).filter((s): s is string => Boolean(s));
  const known =
    imeis.length || serials.length
      ? await db.stockUnit.findMany({
          where: { OR: [...(imeis.length ? [{ imei: { in: imeis } }] : []), ...(serials.length ? [{ serialNumber: { in: serials } }] : [])] },
          select: { imei: true, serialNumber: true, status: true, outlet: { select: { code: true } } },
        })
      : [];
  const knownById = new Map<string, (typeof known)[number]>();
  for (const k of known) {
    if (k.imei) knownById.set(k.imei, k);
    if (k.serialNumber) knownById.set(k.serialNumber, k);
  }

  const rows: ImportRowResult[] = [];
  const seen = new Map<string, number>();
  const plan = new Map<string, { outletId: string; code: string; groups: Map<string, StockGroup> }>();
  let phones = 0;
  let pieces = 0;
  for (const p of parsed) {
    const { record, errors } = p;
    const id = p.imei ?? p.serial;
    const label = `${p.outlet?.code ?? (p.record.values.outlet ?? "").toUpperCase()} · ${
      p.variant ? variantLabel(p.variant.product.name, p.variant) : (p.record.values.sku ?? "")
    }${id ? ` · ${id}` : p.quantity ? ` × ${p.quantity}` : ""}`;
    let note = "";
    if (id) {
      const dup = seen.get(id);
      if (dup) errors.add(`${id} is also on row ${dup}`);
      else seen.set(id, record.row);
      const k = knownById.get(id);
      if (k && k.status !== "SOLD" && k.status !== "WRITTEN_OFF") {
        errors.add(`${id} is already in the system (${UNIT_STATUS_LABELS[k.status]} at ${k.outlet.code})`);
      } else if (k) note = ` · ${UNIT_STATUS_LABELS[k.status]} before — received again`;
    }
    if (errors.any || !p.outlet || !p.variant) {
      rows.push({ row: record.row, status: "error", label, message: errors.messages.join("; ") || "Check this row" });
      continue;
    }
    const serialized = p.variant.product.type === "SERIALIZED";
    const costCents = p.cost ?? p.variant.costCents;
    let outletPlan = plan.get(p.outlet.id);
    if (!outletPlan) {
      outletPlan = { outletId: p.outlet.id, code: p.outlet.code, groups: new Map() };
      plan.set(p.outlet.id, outletPlan);
    }
    const groupKey = `${p.variant.id}|${costCents}`;
    let group = outletPlan.groups.get(groupKey);
    if (!group) {
      group = { variantId: p.variant.id, costCents, serialized, quantity: 0, units: [] };
      outletPlan.groups.set(groupKey, group);
    }
    if (serialized) {
      group.quantity += 1;
      group.units.push({ imei: p.imei, serialNumber: p.serial, grade: p.grade, batteryHealth: p.battery, notes: p.notes });
      phones += 1;
    } else {
      group.quantity += p.quantity ?? 0;
      pieces += p.quantity ?? 0;
    }
    rows.push({ row: record.row, status: "ok", label, message: `Opening stock${note}` });
  }

  const outletsPlan = [...plan.values()].map((o) => ({ outletId: o.outletId, code: o.code, groups: [...o.groups.values()] }));
  const summary = [
    `${plural(phones, "phone")} and ${plural(pieces, "accessory piece", "accessory pieces")} as opening stock`,
    ...outletsPlan.map((o) => {
      const ph = o.groups.filter((g) => g.serialized).reduce((s, g) => s + g.quantity, 0);
      const pc = o.groups.filter((g) => !g.serialized).reduce((s, g) => s + g.quantity, 0);
      return `${o.code}: ${plural(ph, "phone")}, ${plural(pc, "piece")}`;
    }),
  ];
  return { rows, summary, plan: { outlets: outletsPlan }, created: rows.filter((r) => r.status === "ok").length };
}

async function importStock(tx: TenantTx, plan: StockPlan, ctx: ServiceContext, batchNumber: string, fileName: string) {
  const adjustments: string[] = [];
  for (const outlet of plan.outlets) {
    const ref = await createAdjustmentDocument(tx, {
      outletId: outlet.outletId,
      reason: "OPENING_STOCK",
      note: `Excel import ${batchNumber} (${fileName})`.slice(0, 500),
      userId: ctx.userId,
    });
    adjustments.push(ref.number);
    for (const g of outlet.groups) {
      await receiveStock(tx, {
        outletId: outlet.outletId,
        variantId: g.variantId,
        quantity: g.quantity,
        unitCostCents: g.costCents,
        units: g.serialized ? g.units : undefined,
        movementType: "ADJUSTMENT_IN",
        ref,
        userId: ctx.userId,
        note: `Opening stock (Excel import ${batchNumber})`,
      });
    }
  }
  return { adjustments };
}

// ───────────────────────── customers ─────────────────────────

type CustomerPlan = { customers: { name: string; phone: string; email: string | null; notes: string | null }[] };

/** Last 8 digits — "+65 9123 4567" and "91234567" are the same customer. */
const phoneKey = (phone: string) => phone.replace(/\D/g, "").slice(-8);

async function checkCustomers(db: TenantTx, records: ImportRecord[]): Promise<Check<CustomerPlan>> {
  const existing = await db.customer.findMany({ where: { phone: { not: null } }, select: { phone: true, name: true } });
  const byKey = new Map(existing.map((c) => [phoneKey(c.phone ?? ""), c]));
  const rows: ImportRowResult[] = [];
  const seen = new Map<string, number>();
  const plan: CustomerPlan["customers"] = [];
  for (const record of records) {
    const v = record.values;
    const errors = new RowErrors();
    const name = errors.take(() => textCell(v.name ?? "", "Name", 80, true));
    const phone = normalizePhone(v.phone ?? "");
    const digits = phone?.replace(/\D/g, "") ?? "";
    if (!phone) errors.add("Phone is required");
    else if (digits.length < 6 || digits.length > 15) errors.add(`Phone "${v.phone}" does not look like a phone number`);
    const emailText = (v.email ?? "").trim();
    const email = emailText ? normalizeEmail(emailText) : null;
    if (email && !isValidEmail(email)) errors.add(`Email "${emailText}" is not valid`);
    const notes = errors.take(() => textCell(v.notes ?? "", "Notes", 500));
    const label = [name, phone].filter(Boolean).join(" · ");
    if (phone && !errors.any) {
      const key = phoneKey(phone);
      const dup = seen.get(key);
      if (dup) errors.add(`Same phone number as row ${dup}`);
      else seen.set(key, record.row);
      const found = byKey.get(key);
      if (!errors.any && found) {
        rows.push({ row: record.row, status: "skip", label, message: `Already a customer (${found.name}, ${found.phone}) — not changed` });
        continue;
      }
    }
    if (errors.any || !name || !phone) {
      rows.push({ row: record.row, status: "error", label, message: errors.messages.join("; ") || "Check this row" });
      continue;
    }
    plan.push({ name, phone, email, notes });
    rows.push({ row: record.row, status: "ok", label, message: "New customer" });
  }
  return { rows, summary: [plural(plan.length, "new customer")], plan: { customers: plan }, created: plan.length };
}

// ───────────────────────── entry points ─────────────────────────

type Loaded = { records: ImportRecord[]; fileProblems: string[]; ignoredColumns: string[] };

function loadFile(type: ImportTypeKey, bytes: Uint8Array): Loaded {
  if (bytes.length === 0) return { records: [], fileProblems: ["The file is empty"], ignoredColumns: [] };
  if (bytes.length > MAX_IMPORT_BYTES) {
    return { records: [], fileProblems: [`The file is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB`], ignoredColumns: [] };
  }
  const template = IMPORT_TEMPLATES[type];
  let sheets;
  try {
    sheets = readSpreadsheet(bytes);
  } catch (error) {
    if (error instanceof SpreadsheetError) return { records: [], fileProblems: [error.message], ignoredColumns: [] };
    throw error;
  }
  // the template's data sheet, else the first sheet with data
  const sheet =
    sheets.find((s) => s.name.trim().toLowerCase() === template.sheet.toLowerCase()) ??
    sheets.find((s) => s.rows.some((r) => r.some((c) => c.trim()))) ??
    sheets[0];
  if (!sheet) return { records: [], fileProblems: ["The file has no sheets"], ignoredColumns: [] };
  const mapped = mapSheet(sheet.rows, template);
  const fileProblems: string[] = [];
  if (mapped.missing.length) {
    fileProblems.push(`Missing column${mapped.missing.length > 1 ? "s" : ""}: ${mapped.missing.join(", ")} — download the template and keep its header row`);
  }
  if (mapped.records.length === 0 && !mapped.missing.length) fileProblems.push("No rows to import below the header row");
  if (mapped.records.length > MAX_IMPORT_ROWS) {
    fileProblems.push(`${mapped.records.length} rows — the limit is ${MAX_IMPORT_ROWS} per file. Split it into smaller files.`);
  }
  return { records: mapped.records, fileProblems, ignoredColumns: mapped.ignored };
}

async function checkRecords(db: TenantTx, type: ImportTypeKey, records: ImportRecord[], ctx: Pick<ServiceContext, "outletIds">) {
  if (type === "PRODUCTS") return { kind: "PRODUCTS" as const, check: await checkProducts(db, records) };
  if (type === "STOCK") return { kind: "STOCK" as const, check: await checkStock(db, records, ctx) };
  return { kind: "CUSTOMERS" as const, check: await checkCustomers(db, records) };
}

function permissionFor(ctx: ServiceContext) {
  assertCan(ctx, "data.import");
}

/** Checks a file. Nothing is saved. */
export async function checkImport(ctx: ServiceContext, type: ImportTypeKey, bytes: Uint8Array, fileName: string): Promise<ImportCheckResult> {
  permissionFor(ctx);
  const loaded = loadFile(type, bytes);
  const base = { type, fileName, ignoredColumns: loaded.ignoredColumns };
  if (loaded.fileProblems.length) {
    return { ...base, rowCount: loaded.records.length, ok: 0, skipped: 0, errors: 0, fileProblems: loaded.fileProblems, summary: [], rows: [] };
  }
  const { check } = await checkRecords(ctx.db, type, loaded.records, ctx);
  const count = (s: ImportRowResult["status"]) => check.rows.filter((r) => r.status === s).length;
  return {
    ...base,
    rowCount: loaded.records.length,
    ok: count("ok"),
    skipped: count("skip"),
    errors: count("error"),
    fileProblems: [],
    summary: check.summary,
    rows: check.rows,
  };
}

/** Imports a file: checks it again inside one transaction and saves everything, or nothing. */
export async function runImport(ctx: ServiceContext, type: ImportTypeKey, bytes: Uint8Array, fileName: string): Promise<ImportRunResult> {
  permissionFor(ctx);
  const loaded = loadFile(type, bytes);
  if (loaded.fileProblems.length) throw new ValidationError(loaded.fileProblems.join(". "));
  const safeName = fileName.replace(/[^\w .()-]/g, "_").slice(0, 120) || "import.xlsx";

  return ctx.db.$transaction(
    async (tx) => {
      const { kind, check } = await checkRecords(tx, type, loaded.records, ctx);
      const errors = check.rows.filter((r) => r.status === "error");
      if (errors.length) {
        throw new ValidationError(`${plural(errors.length, "row")} need fixing — nothing was imported. Check the file again.`, {
          rows: errors.slice(0, 50),
        });
      }
      const created = check.rows.filter((r) => r.status === "ok").length;
      const skipped = check.rows.filter((r) => r.status === "skip").length;
      if (created === 0) throw new ValidationError("Nothing new to import — every row already exists.");

      const number = await nextDocumentNumber(tx, "IMP");
      let details: Record<string, unknown>;
      if (kind === "PRODUCTS") details = await importProducts(tx, check.plan as ProductPlan);
      else if (kind === "STOCK") details = await importStock(tx, check.plan as StockPlan, ctx, number, safeName);
      else {
        for (const c of (check.plan as CustomerPlan).customers) await insertCustomerTx(tx, c);
        details = { customers: (check.plan as CustomerPlan).customers.length };
      }
      const batch = await tx.importBatch.create({
        data: {
          number,
          type,
          fileName: safeName,
          rowCount: loaded.records.length,
          createdCount: created,
          skippedCount: skipped,
          summary: { lines: check.summary, ...details },
          createdById: ctx.userId,
        },
      });
      return { id: batch.id, number, created, skipped, summary: check.summary };
    },
    { timeout: 300000, maxWait: 10000 },
  );
}

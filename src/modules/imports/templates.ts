/**
 * Excel import templates and cell parsing. Pure module (used by the import service, the page and tests).
 * See docs/04-business-flows.md §11.
 */
import { parseMoneyToCents } from "@/lib/money";

export const IMPORT_TYPES = ["PRODUCTS", "STOCK", "CUSTOMERS"] as const;
export type ImportTypeKey = (typeof IMPORT_TYPES)[number];

/** URL segment ↔ type */
export const IMPORT_SLUGS: Record<string, ImportTypeKey> = { products: "PRODUCTS", stock: "STOCK", customers: "CUSTOMERS" };
export const importSlug = (type: ImportTypeKey) => type.toLowerCase();

export type ImportColumn = {
  key: string;
  header: string;
  required?: boolean;
  /** Other header names accepted (e.g. from another system's export) */
  aliases?: string[];
  kind?: "text" | "money" | "number";
  width?: number;
  help: string;
};

export type ImportTemplate = {
  type: ImportTypeKey;
  label: string;
  /** Name of the data sheet in the template */
  sheet: string;
  description: string;
  columns: ImportColumn[];
  notes: string[];
};

export const MAX_IMPORT_ROWS = 5000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

export const IMPORT_TEMPLATES: Record<ImportTypeKey, ImportTemplate> = {
  PRODUCTS: {
    type: "PRODUCTS",
    label: "Products",
    sheet: "Products",
    description: "One product list shared by all outlets (models, SKUs, prices). Import it first — stock and transfers use these SKUs.",
    columns: [
      { key: "name", header: "Product name", required: true, aliases: ["product", "model", "name"], width: 28, help: "e.g. iPhone 16 Pro. Rows with the same name and brand become one product with several SKUs." },
      { key: "type", header: "Type", required: true, width: 12, help: "Phone (tracked by IMEI / serial), Accessory (counted by quantity) or Service (no stock)." },
      { key: "brand", header: "Brand", width: 12, help: "e.g. Apple — the same name as in Products → Brands (capitals do not matter). A new name is added to that list." },
      { key: "category", header: "Category", width: 14, help: "e.g. Smartphones, Cases — the same name as in Products → Categories. A new name is added to that list." },
      { key: "storage", header: "Storage", width: 10, help: "e.g. 256GB" },
      { key: "ram", header: "RAM", width: 8, help: "e.g. 8GB" },
      { key: "color", header: "Colour", aliases: ["color"], width: 16, help: "e.g. Black Titanium" },
      { key: "condition", header: "Condition", width: 12, help: "New (default), Used or Refurbished." },
      { key: "sku", header: "SKU", width: 22, help: "Leave blank to create one automatically. An SKU that already exists is skipped (not changed)." },
      { key: "barcode", header: "Barcode", width: 16, help: "Optional. Must not be used by another SKU." },
      { key: "price", header: "Selling price", required: true, aliases: ["price", "retail price"], kind: "money", width: 14, help: "Including GST, e.g. 1749 or 1749.00" },
      { key: "cost", header: "Cost price", aliases: ["cost"], kind: "money", width: 12, help: "Optional. Average purchase cost (for accessories)." },
      { key: "minStock", header: "Min stock", kind: "number", width: 10, help: "Optional. Low-stock alert level per outlet." },
    ],
    notes: [],
  },
  STOCK: {
    type: "STOCK",
    label: "Opening stock (per outlet)",
    sheet: "Stock",
    description:
      "One time, when you start: how many of each shared product every outlet has right now. One row per phone (IMEI), one row per accessory SKU with its quantity. After this, stock changes through purchases, transfers and sales.",
    columns: [
      { key: "outlet", header: "Outlet code", required: true, aliases: ["outlet", "store", "shop"], width: 10, help: "e.g. HQ, TPY — see the Outlets sheet." },
      { key: "sku", header: "SKU", required: true, width: 24, help: "Must already exist — see the SKU list sheet (import Products first)." },
      { key: "identifier", header: "IMEI / Serial no.", aliases: ["imei", "serial", "serial no", "serial number", "imei / serial"], width: 20, help: "Phones only: one row per device." },
      { key: "quantity", header: "Quantity", aliases: ["qty"], kind: "number", width: 10, help: "Accessories only (phones: leave blank)." },
      { key: "cost", header: "Cost price (each)", aliases: ["cost", "cost price", "unit cost"], kind: "money", width: 16, help: "Optional. Blank = the SKU's cost price." },
      { key: "grade", header: "Grade", width: 8, help: "Used phones: A+, A, B, C or D." },
      { key: "battery", header: "Battery %", aliases: ["battery", "battery health"], kind: "number", width: 10, help: "Used phones: 0–100." },
      { key: "notes", header: "Notes", width: 30, help: "Optional, e.g. small scratch on the back." },
    ],
    notes: [],
  },
  CUSTOMERS: {
    type: "CUSTOMERS",
    label: "Customers",
    sheet: "Customers",
    description: "Customer list. A phone number that already exists is skipped (not changed).",
    columns: [
      { key: "name", header: "Name", required: true, aliases: ["customer", "customer name"], width: 24, help: "Customer name." },
      { key: "phone", header: "Phone", required: true, aliases: ["mobile", "phone number", "contact"], width: 16, help: "e.g. 9123 4567 or +65 9123 4567. Used to find the customer at the POS." },
      { key: "email", header: "Email", width: 26, help: "Optional, for e-receipts." },
      { key: "notes", header: "Notes", width: 30, help: "Optional." },
    ],
    notes: [],
  },
};

/** Text for the template's "How to fill in" sheet. */
export function templateNotes(template: ImportTemplate): string[] {
  return [
    `${template.label} — ${template.description}`,
    "",
    `Fill in the "${template.sheet}" sheet: one row per item, keep the header row as it is. Columns marked * are required.`,
    "Upload the file in Settings → Import from Excel. The system checks every row first and saves NOTHING until the whole file is correct.",
    "Rows that already exist in the system are skipped and never changed.",
    "",
    "Columns:",
    ...template.columns.map((c) => `• ${c.header}${c.required ? " *" : ""} — ${c.help}`),
  ];
}

// ───────────── header matching ─────────────

export function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/\*/g, "").replace(/[^a-z0-9%]+/g, "");
}

export type ImportRecord = { row: number; values: Record<string, string> };

export type MappedSheet = {
  records: ImportRecord[];
  /** Required columns not found in the header row */
  missing: string[];
  /** Header cells we do not recognise (ignored) */
  ignored: string[];
};

/**
 * Finds the header row (the first row that names at least one known column, within the first 10 rows) and
 * returns the data rows below it as { column key → trimmed text }. Empty rows are skipped.
 */
export function mapSheet(rows: string[][], template: ImportTemplate): MappedSheet {
  const lookup = new Map<string, string>();
  for (const c of template.columns) {
    lookup.set(normalizeHeader(c.header), c.key);
    for (const a of c.aliases ?? []) lookup.set(normalizeHeader(a), c.key);
  }
  let headerIndex = -1;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    if ((rows[i] ?? []).some((cell) => lookup.has(normalizeHeader(cell ?? "")))) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex < 0) {
    return { records: [], missing: template.columns.filter((c) => c.required).map((c) => c.header), ignored: [] };
  }
  const header = rows[headerIndex] ?? [];
  const keyAt = new Map<number, string>();
  const ignored: string[] = [];
  header.forEach((cell, i) => {
    const text = (cell ?? "").trim();
    if (!text) return;
    const key = lookup.get(normalizeHeader(text));
    if (key && ![...keyAt.values()].includes(key)) keyAt.set(i, key);
    else ignored.push(text);
  });
  const found = new Set(keyAt.values());
  const missing = template.columns.filter((c) => c.required && !found.has(c.key)).map((c) => c.header);

  const records: ImportRecord[] = [];
  for (let r = headerIndex + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const values: Record<string, string> = {};
    let any = false;
    for (const [i, key] of keyAt) {
      // non-breaking spaces → spaces; a leading ' (Excel "store as text" mark) is not part of the value
      const v = (row[i] ?? "").replace(/\u00a0/g, " ").trim().replace(/^'/, "").trim();
      values[key] = v;
      if (v) any = true;
    }
    if (any) records.push({ row: r + 1, values });
  }
  return { records, missing, ignored };
}

// ───────────── cell parsers (return a value or throw a short message) ─────────────

export class CellError extends Error {}

/** "1,749.90", "$1749.9", "S$ 25", Excel's "1749.9000000000001" → cents. Blank → null. */
export function parseMoneyCell(raw: string, label: string): number | null {
  const s = raw.replace(/^s\$|^\$|^sgd/i, "").replace(/[\s,$]/g, "");
  if (!s) return null;
  if (!/^\d+(\.\d+)?$/.test(s)) throw new CellError(`${label} "${raw}" is not an amount`);
  const exact = parseMoneyToCents(s);
  if (exact !== null) return exact;
  const value = Number(s);
  const cents = Math.round(value * 100);
  if (!Number.isFinite(value) || Math.abs(value * 100 - cents) > 0.01) throw new CellError(`${label} "${raw}" has more than 2 decimals`);
  return cents;
}

/** Whole number (Excel may store 3 as "3" or "3.0"). Blank → null. */
export function parseIntCell(raw: string, label: string, min: number, max: number): number | null {
  const s = raw.replace(/[\s,]/g, "").replace(/%$/, "");
  if (!s) return null;
  if (!/^-?\d+(\.0+)?$/.test(s)) throw new CellError(`${label} "${raw}" must be a whole number`);
  const n = Number.parseInt(s, 10);
  if (n < min || n > max) throw new CellError(`${label} must be between ${min} and ${max}`);
  return n;
}

const TYPE_WORDS: Record<string, "SERIALIZED" | "NON_SERIALIZED" | "SERVICE"> = {
  phone: "SERIALIZED",
  phones: "SERIALIZED",
  phoneimei: "SERIALIZED",
  imei: "SERIALIZED",
  serial: "SERIALIZED",
  serialized: "SERIALIZED",
  imeiserial: "SERIALIZED",
  imeiserialtracked: "SERIALIZED",
  device: "SERIALIZED",
  tablet: "SERIALIZED",
  accessory: "NON_SERIALIZED",
  accessories: "NON_SERIALIZED",
  quantity: "NON_SERIALIZED",
  quantityaccessory: "NON_SERIALIZED",
  qty: "NON_SERIALIZED",
  item: "NON_SERIALIZED",
  nonserialized: "NON_SERIALIZED",
  service: "SERVICE",
  services: "SERVICE",
  servicenostock: "SERVICE",
  repair: "SERVICE",
};

export function parseProductType(raw: string): "SERIALIZED" | "NON_SERIALIZED" | "SERVICE" {
  const t = TYPE_WORDS[normalizeHeader(raw)];
  if (!t) throw new CellError(`Type "${raw}" — use Phone, Accessory or Service`);
  return t;
}

const CONDITION_WORDS: Record<string, "NEW" | "USED" | "REFURBISHED"> = {
  "": "NEW",
  new: "NEW",
  brandnew: "NEW",
  used: "USED",
  secondhand: "USED",
  preowned: "USED",
  refurbished: "REFURBISHED",
  refurb: "REFURBISHED",
  ref: "REFURBISHED",
};

export function parseCondition(raw: string): "NEW" | "USED" | "REFURBISHED" {
  const c = CONDITION_WORDS[normalizeHeader(raw)];
  if (!c) throw new CellError(`Condition "${raw}" — use New, Used or Refurbished`);
  return c;
}

/** Text with a length limit. Blank → null (or an error when required). */
export function textCell(raw: string, label: string, max: number, required = false): string | null {
  const s = raw.trim();
  if (!s) {
    if (required) throw new CellError(`${label} is required`);
    return null;
  }
  if (s.length > max) throw new CellError(`${label} is longer than ${max} characters`);
  return s;
}

// ───────────── results ─────────────

export type ImportRowStatus = "ok" | "skip" | "error";
export type ImportRowResult = { row: number; status: ImportRowStatus; label: string; message: string };

export type ImportCheckResult = {
  type: ImportTypeKey;
  fileName: string;
  rowCount: number;
  ok: number;
  skipped: number;
  errors: number;
  /** Problems with the file itself (missing columns, too many rows …) */
  fileProblems: string[];
  /** Ignored header cells */
  ignoredColumns: string[];
  /** What the import will create, e.g. "3 new products, 12 new SKUs" */
  summary: string[];
  rows: ImportRowResult[];
};

export type ImportRunResult = {
  id: string;
  number: string;
  created: number;
  skipped: number;
  summary: string[];
};

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

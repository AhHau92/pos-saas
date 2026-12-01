import type { TenantTx } from "@/lib/db/tenant";
import { buildXlsx, type SheetSpec } from "@/lib/xlsx";
import { PRODUCT_TYPE_LABELS, variantLabel } from "@/modules/products";
import { IMPORT_TEMPLATES, templateNotes, type ImportTypeKey } from "./templates";

export type ImportBatchItem = {
  id: string;
  number: string;
  type: ImportTypeKey;
  fileName: string;
  rowCount: number;
  createdCount: number;
  skippedCount: number;
  summary: string[];
  createdBy: string;
  createdAt: string;
};

export async function listImportBatches(db: TenantTx, take = 30): Promise<ImportBatchItem[]> {
  const rows = await db.importBatch.findMany({ include: { createdBy: true }, orderBy: { createdAt: "desc" }, take });
  return rows.map((b) => {
    const summary = (b.summary ?? {}) as { lines?: unknown; adjustments?: unknown };
    const lines = Array.isArray(summary.lines) ? summary.lines.map(String) : [];
    const adjustments = Array.isArray(summary.adjustments) ? summary.adjustments.map(String) : [];
    return {
      id: b.id,
      number: b.number,
      type: b.type,
      fileName: b.fileName,
      rowCount: b.rowCount,
      createdCount: b.createdCount,
      skippedCount: b.skippedCount,
      summary: adjustments.length ? [...lines, `Stock adjustments: ${adjustments.join(", ")}`] : lines,
      createdBy: b.createdBy.name,
      createdAt: b.createdAt.toISOString(),
    };
  });
}

/**
 * Template workbook: the data sheet (header row only), "How to fill in", and for opening stock the
 * shop's outlet codes and SKU list to copy from.
 */
export async function buildImportTemplate(db: TenantTx, type: ImportTypeKey): Promise<Uint8Array<ArrayBuffer>> {
  const template = IMPORT_TEMPLATES[type];
  const sheets: SheetSpec[] = [
    {
      name: template.sheet,
      columns: template.columns.map((c) => ({
        header: `${c.header}${c.required ? " *" : ""}`,
        width: c.width,
        type: c.kind === "money" ? "money" : c.kind === "number" ? "number" : "text",
      })),
      rows: [],
      note: templateNotes(template),
    },
  ];
  if (type === "STOCK") {
    const [outlets, variants] = await Promise.all([
      db.outlet.findMany({ where: { isActive: true }, orderBy: { code: "asc" }, select: { code: true, name: true } }),
      db.productVariant.findMany({
        where: { isActive: true, product: { isActive: true, type: { not: "SERVICE" } } },
        orderBy: [{ product: { name: "asc" } }, { sku: "asc" }],
        select: {
          sku: true,
          color: true,
          storage: true,
          ram: true,
          condition: true,
          costCents: true,
          product: { select: { name: true, type: true } },
        },
        take: 20000,
      }),
    ]);
    sheets.push(
      { name: "Outlets", columns: [{ header: "Outlet code", width: 12 }, { header: "Name", width: 28 }], rows: outlets.map((o) => [o.code, o.name]) },
      {
        name: "SKU list",
        columns: [
          { header: "SKU", width: 26 },
          { header: "Product", width: 40 },
          { header: "Type", width: 22 },
          { header: "Cost price", type: "money" },
        ],
        rows: variants.map((v) => [v.sku, variantLabel(v.product.name, v), PRODUCT_TYPE_LABELS[v.product.type], v.costCents / 100]),
      },
    );
  }
  return buildXlsx(sheets);
}

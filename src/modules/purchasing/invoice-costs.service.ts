/**
 * "Enter invoice costs" on a goods receipt (GRN): goods often arrive before the supplier's invoice, or the cost was typed
 * wrong. The corrected cost of a line replaces the old one everywhere it was still carried (the costs engine — IMEI
 * units in any status, sale lines of sold ones, transfer lines; quantity items: the average for the part estimated still
 * in stock). See docs/04-business-flows.md §26.
 * Here: the receipt line, the receipt total and the purchase order line (when it had the same cost) get the new cost; one
 * ADJ document (reason COST_CHANGE) holds the stock side; a GoodsReceiptCostChange row per line is the history.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput } from "@/lib/validation";
import {
  applyQuantity,
  applyUnits,
  emptyPlan,
  planQuantity,
  planUnits,
  type CostCorrectionResult,
  type CostLinePlan,
} from "@/modules/costs";
import { createAdjustmentDocument } from "@/modules/inventory";
import { variantLabel } from "@/modules/products";
import type { LiveIntercompanyInvoice } from "@/modules/transfers";

const invoiceCostsSchema = z.object({
  lines: z
    .array(z.object({ goodsReceiptItemId: idSchema, unitCostCents: centsSchema }))
    .min(1)
    .max(300),
  supplierInvoiceNo: optionalText(60),
  note: optionalText(200),
  /** true = only work out what would change (nothing is saved) */
  check: z.boolean().optional(),
});

/** `key` = the goods receipt item id */
export type InvoiceCostLine = CostLinePlan;

export type InvoiceCostsResult = CostCorrectionResult & {
  goodsReceiptNumber: string;
  supplierInvoiceNo: string | null;
};

async function loadReceipt(tx: TenantTx, goodsReceiptId: string) {
  const grn = await tx.goodsReceipt.findUnique({
    where: { id: goodsReceiptId },
    include: {
      outlet: true,
      items: { include: { variant: { include: { product: true } }, stockUnits: { select: { id: true } } } },
    },
  });
  if (!grn) throw new NotFoundError("Goods receipt not found");
  return grn;
}

/** Works out (and, unless `check`, saves) the invoice costs of a goods receipt. Needs purchasing + cost access. */
export async function enterInvoiceCosts(ctx: ServiceContext, goodsReceiptId: string, input: unknown): Promise<InvoiceCostsResult> {
  assertCan(ctx, "purchasing.manage");
  assertCan(ctx, "reports.view");
  const data = parseInput(invoiceCostsSchema, input);
  const invoiceNo = emptyToNull(data.supplierInvoiceNo);
  const note = emptyToNull(data.note);

  return ctx.db.$transaction(
    async (tx) => {
      // one correction of a receipt at a time
      await tx.$queryRaw`SELECT id FROM "GoodsReceipt" WHERE id = ${goodsReceiptId} FOR UPDATE`;
      const grn = await loadReceipt(tx, goodsReceiptId);
      assertWorksAt(ctx, grn.outletId, grn.outlet.code);
      const itemsById = new Map(grn.items.map((i) => [i.id, i]));
      const seen = new Set<string>();
      for (const line of data.lines) {
        if (!itemsById.has(line.goodsReceiptItemId)) throw new ValidationError("A line does not belong to this goods receipt");
        if (seen.has(line.goodsReceiptItemId)) throw new ValidationError("The same line appears twice");
        seen.add(line.goodsReceiptItemId);
      }

      // ── what would change ──
      const plans: CostLinePlan[] = [];
      const invoices = new Map<string, LiveIntercompanyInvoice>();
      for (const line of data.lines) {
        const item = itemsById.get(line.goodsReceiptItemId)!;
        const plan = emptyPlan({
          key: item.id,
          description: variantLabel(item.variant.product.name, item.variant),
          sku: item.variant.sku,
          serialized: item.variant.product.type === "SERIALIZED",
          quantity: item.quantity,
          fromCents: item.unitCostCents,
          toCents: line.unitCostCents,
          units: item.stockUnits.length,
        });
        if (plan.serialized) await planUnits(tx, plan, item.stockUnits.map((u) => u.id), invoices);
        else if (item.variant.product.type === "NON_SERIALIZED") {
          await planQuantity(tx, plan, { variantId: item.variantId, refType: "GOODS_RECEIPT", refId: grn.id });
        }
        plans.push(plan);
      }
      const changes = plans.filter((l) => l.fromCents !== l.toCents);
      const result: InvoiceCostsResult = {
        saved: false,
        goodsReceiptNumber: grn.number,
        supplierInvoiceNo: invoiceNo ?? grn.supplierInvoiceNo,
        lines: plans,
        adjustmentNumber: null,
        intercompanyInvoices: [...invoices.values()],
      };
      if (data.check) return result;
      if (changes.length === 0 && (invoiceNo === null || invoiceNo === grn.supplierInvoiceNo)) {
        throw new ValidationError("Nothing to change — enter the cost on the supplier's invoice for the lines that differ");
      }

      // ── save ──
      const what = [`Invoice costs · ${grn.number}`, invoiceNo ? `invoice ${invoiceNo}` : null, note].filter(Boolean).join(" · ");
      const doc =
        changes.length > 0 ? await createAdjustmentDocument(tx, { outletId: grn.outletId, reason: "COST_CHANGE", note: what, userId: ctx.userId }) : null;
      for (const plan of changes) {
        const item = itemsById.get(plan.key)!;
        let done = { unitsChanged: 0, unitsSkipped: 0, salesChanged: 0, saleNumbers: [] as string[], transfersChanged: 0 };
        if (plan.serialized) {
          done = await applyUnits(tx, plan, item.stockUnits.map((u) => u.id), {
            ref: doc!,
            userId: ctx.userId,
            note: `${grn.number}${invoiceNo ? ` · invoice ${invoiceNo}` : ""}`,
          });
        } else {
          await applyQuantity(tx, plan, {
            variantId: item.variantId,
            outletId: grn.outletId,
            ref: doc!,
            userId: ctx.userId,
            note: `${grn.number}: ${plan.inStock} of ${item.quantity} still in stock at ${(plan.toCents / 100).toFixed(2)} instead of ${(plan.fromCents / 100).toFixed(2)}`,
          });
        }
        const updated = await tx.goodsReceiptItem.updateMany({
          where: { id: item.id, unitCostCents: plan.fromCents },
          data: { unitCostCents: plan.toCents },
        });
        if (updated.count !== 1) throw new ConflictError("This goods receipt was just changed by someone else. Please refresh and try again.");
        // the order line too, when it had the same cost (later deliveries of it then default to the invoice cost)
        await tx.purchaseOrderItem.updateMany({
          where: { id: item.purchaseOrderItemId, unitCostCents: plan.fromCents },
          data: { unitCostCents: plan.toCents },
        });
        await tx.goodsReceiptCostChange.create({
          data: {
            goodsReceiptId: grn.id,
            goodsReceiptItemId: item.id,
            fromCents: plan.fromCents,
            toCents: plan.toCents,
            unitsChanged: done.unitsChanged,
            salesChanged: done.salesChanged,
            transfersChanged: done.transfersChanged,
            unitsSkipped: done.unitsSkipped,
            quantityInStock: plan.inStock,
            averageFromCents: plan.averageFromCents,
            averageToCents: plan.averageToCents,
            invoiceNo,
            note,
            adjustmentNo: doc?.number ?? null,
            userId: ctx.userId,
          },
        });
      }
      const items = await tx.goodsReceiptItem.findMany({ where: { goodsReceiptId: grn.id } });
      await tx.goodsReceipt.update({
        where: { id: grn.id },
        data: {
          totalCents: items.reduce((s, i) => s + i.quantity * i.unitCostCents, 0),
          ...(invoiceNo ? { supplierInvoiceNo: invoiceNo } : {}),
        },
      });
      const poItems = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: grn.purchaseOrderId } });
      await tx.purchaseOrder.update({
        where: { id: grn.purchaseOrderId },
        data: { totalCents: poItems.reduce((s, i) => s + i.quantity * i.unitCostCents, 0) },
      });
      return { ...result, saved: true, supplierInvoiceNo: invoiceNo ?? grn.supplierInvoiceNo, adjustmentNumber: doc?.number ?? null };
    },
    { timeout: 60000, maxWait: 10000 },
  );
}

/**
 * "Enter invoice costs" on a goods receipt (GRN): goods often arrive before the supplier's invoice, or the cost was typed
 * wrong. The corrected cost of a line replaces the old one everywhere it was still carried — see docs/04-business-flows.md §26:
 * - IMEI: every unit of the line that still has the old cost (whatever its status), the sale lines of sold ones (profit),
 *   transfer lines (inter-company invoices issued again use them). Units whose cost was changed separately are left alone.
 * - Quantity items: which pieces were sold is not known — the part of the delivery (estimated) still in stock is
 *   re-valued, so the product's average cost changes; sold pieces keep their cost.
 * - The receipt line, the receipt total and the purchase order line (when it had the same cost) get the new cost.
 * One ADJ document (reason COST_CHANGE) holds the stock side; a GoodsReceiptCostChange row per line is the history.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput } from "@/lib/validation";
import {
  correctDeliveryUnitCosts,
  createAdjustmentDocument,
  deliveryInStock,
  revaluedAverage,
  setAverageCost,
} from "@/modules/inventory";
import { variantLabel } from "@/modules/products";
import { correctSoldUnitCosts, soldUnitCostLines } from "@/modules/sales";
import { correctTransferredUnitCosts, transferredUnitCostLines, type LiveIntercompanyInvoice } from "@/modules/transfers";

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

export type InvoiceCostLine = {
  goodsReceiptItemId: string;
  description: string;
  sku: string;
  serialized: boolean;
  quantity: number;
  fromCents: number;
  toCents: number;
  /** IMEI: units of the line / that get the new cost / left alone (cost changed separately) */
  units: number;
  unitsToChange: number;
  unitsSkipped: { identifier: string; costCents: number }[];
  /** IMEI: sale lines whose profit is corrected (receipt numbers) / transfer lines corrected */
  saleNumbers: string[];
  salesToChange: number;
  transfersToChange: number;
  /** Quantity items: still in stock (estimate) and the average cost before → after (null = no change) */
  inStock: number | null;
  averageFromCents: number | null;
  averageToCents: number | null;
};

export type InvoiceCostsResult = {
  saved: boolean;
  goodsReceiptNumber: string;
  supplierInvoiceNo: string | null;
  lines: InvoiceCostLine[];
  /** The ADJ document of the stock side (saved only) */
  adjustmentNumber: string | null;
  /** Inter-company invoices issued with the old cost — void and issue them again */
  intercompanyInvoices: LiveIntercompanyInvoice[];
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
      const plan: InvoiceCostLine[] = [];
      const invoices = new Map<string, LiveIntercompanyInvoice>();
      for (const line of data.lines) {
        const item = itemsById.get(line.goodsReceiptItemId)!;
        const fromCents = item.unitCostCents;
        const toCents = line.unitCostCents;
        const serialized = item.variant.product.type === "SERIALIZED";
        const entry: InvoiceCostLine = {
          goodsReceiptItemId: item.id,
          description: variantLabel(item.variant.product.name, item.variant),
          sku: item.variant.sku,
          serialized,
          quantity: item.quantity,
          fromCents,
          toCents,
          units: item.stockUnits.length,
          unitsToChange: 0,
          unitsSkipped: [],
          saleNumbers: [],
          salesToChange: 0,
          transfersToChange: 0,
          inStock: null,
          averageFromCents: null,
          averageToCents: null,
        };
        if (fromCents !== toCents) {
          if (serialized) {
            const unitIds = item.stockUnits.map((u) => u.id);
            const units = await tx.stockUnit.findMany({ where: { id: { in: unitIds } }, select: { imei: true, serialNumber: true, id: true, costCents: true } });
            entry.unitsToChange = units.filter((u) => u.costCents === fromCents).length;
            entry.unitsSkipped = units
              .filter((u) => u.costCents !== fromCents)
              .map((u) => ({ identifier: u.imei ?? u.serialNumber ?? u.id, costCents: u.costCents }));
            const sold = await soldUnitCostLines(tx, { stockUnitIds: unitIds, fromCents });
            entry.salesToChange = sold.length;
            entry.saleNumbers = [...new Set(sold.map((s) => s.saleNumber))];
            const moved = await transferredUnitCostLines(tx, { stockUnitIds: unitIds, fromCents });
            entry.transfersToChange = moved.itemIds.length;
            for (const inv of moved.liveInvoices) invoices.set(inv.number, inv);
          } else if (item.variant.product.type === "NON_SERIALIZED") {
            const stock = await deliveryInStock(tx, { variantId: item.variantId, refType: "GOODS_RECEIPT", refId: grn.id, received: item.quantity });
            entry.inStock = stock.inStock;
            entry.averageFromCents = stock.averageCents;
            entry.averageToCents = revaluedAverage({
              averageCents: stock.averageCents,
              onHand: stock.onHand,
              quantity: stock.inStock,
              deltaCents: toCents - fromCents,
            });
          }
        }
        plan.push(entry);
      }
      const changes = plan.filter((l) => l.fromCents !== l.toCents);
      const result: InvoiceCostsResult = {
        saved: false,
        goodsReceiptNumber: grn.number,
        supplierInvoiceNo: invoiceNo ?? grn.supplierInvoiceNo,
        lines: plan,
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
      for (const entry of changes) {
        const item = itemsById.get(entry.goodsReceiptItemId)!;
        let unitsChanged = 0;
        let unitsSkipped = 0;
        let salesChanged = 0;
        let transfersChanged = 0;
        if (entry.serialized) {
          const unitIds = item.stockUnits.map((u) => u.id);
          const units = await correctDeliveryUnitCosts(tx, {
            stockUnitIds: unitIds,
            fromCents: entry.fromCents,
            toCents: entry.toCents,
            ref: doc!,
            userId: ctx.userId,
            note: `${grn.number}${invoiceNo ? ` · invoice ${invoiceNo}` : ""}`,
          });
          unitsChanged = units.changed.length;
          unitsSkipped = units.skipped.length;
          salesChanged = (await correctSoldUnitCosts(tx, { stockUnitIds: unitIds, fromCents: entry.fromCents, toCents: entry.toCents })).count;
          transfersChanged = (await correctTransferredUnitCosts(tx, { stockUnitIds: unitIds, fromCents: entry.fromCents, toCents: entry.toCents })).count;
        } else if (entry.averageFromCents !== null && entry.averageToCents !== null && entry.averageToCents !== entry.averageFromCents) {
          await setAverageCost(tx, {
            variantId: item.variantId,
            outletId: grn.outletId,
            fromCents: entry.averageFromCents,
            toCents: entry.averageToCents,
            ref: doc!,
            userId: ctx.userId,
            note: `${grn.number}: ${entry.inStock} of ${item.quantity} still in stock at ${(entry.toCents / 100).toFixed(2)} instead of ${(entry.fromCents / 100).toFixed(2)}`,
          });
        }
        const updated = await tx.goodsReceiptItem.updateMany({
          where: { id: item.id, unitCostCents: entry.fromCents },
          data: { unitCostCents: entry.toCents },
        });
        if (updated.count !== 1) throw new ConflictError("This goods receipt was just changed by someone else. Please refresh and try again.");
        // the order line too, when it had the same cost (later deliveries of it then default to the invoice cost)
        await tx.purchaseOrderItem.updateMany({
          where: { id: item.purchaseOrderItemId, unitCostCents: entry.fromCents },
          data: { unitCostCents: entry.toCents },
        });
        await tx.goodsReceiptCostChange.create({
          data: {
            goodsReceiptId: grn.id,
            goodsReceiptItemId: item.id,
            fromCents: entry.fromCents,
            toCents: entry.toCents,
            unitsChanged,
            salesChanged,
            transfersChanged,
            unitsSkipped,
            quantityInStock: entry.inStock,
            averageFromCents: entry.averageFromCents,
            averageToCents: entry.averageToCents,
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

/**
 * Supplier returns (SR-…): defective / DOA / wrong / excess goods sent back to a supplier. Owned by purchasing.
 * The goods leave stock when the return is made (inventory.returnToSupplier inside this transaction); later the
 * supplier's answer is recorded per line: credit note / refund, replacement (received at the returned item's cost)
 * or rejected (the goods come back). See docs/04-business-flows.md §16.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput, quantitySchema } from "@/lib/validation";
import {
  findUnitByIdentifier,
  incomingUnitSchema,
  receiveStock,
  returnToSupplier,
  undoReturnToSupplier,
  type DocumentRef,
  type UnitStatus,
} from "@/modules/inventory";
import { variantLabel } from "@/modules/products";
import { RETURNABLE_UNIT_STATUSES, SUPPLIER_RETURN_OUTCOMES, SUPPLIER_RETURN_REASONS } from "./supplier-returns";

const itemSchema = z.object({
  /** IMEI products: the IMEI / serial number */
  identifier: optionalText(40),
  /** Quantity products */
  variantId: idSchema.optional(),
  quantity: quantitySchema.optional(),
  /** Expected back per piece (default: its cost) */
  creditCents: centsSchema.optional().nullable(),
  /** Quantity products: false = a faulty piece that is not in sellable stock */
  fromStock: z.boolean().optional(),
  note: optionalText(200),
});

const createSchema = z.object({
  supplierId: idSchema,
  /** Sent from (default: the current outlet) */
  outletId: idSchema.optional(),
  reason: z.enum(SUPPLIER_RETURN_REASONS),
  reference: optionalText(60),
  notes: optionalText(500),
  items: z.array(itemSchema).min(1, "Add what you are sending back").max(500),
});

const settleSchema = z.object({
  lines: z
    .array(
      z.object({
        itemId: idSchema,
        outcome: z.enum(SUPPLIER_RETURN_OUTCOMES),
        /** REPLACEMENT of an IMEI product: the replacement's IMEI / serial number */
        units: z.array(incomingUnitSchema).max(1).optional(),
      }),
    )
    .min(1)
    .max(500),
  /** Money credited / refunded for the CREDIT lines (default: what was expected for them) */
  creditedCents: centsSchema.optional().nullable(),
  creditNoteNo: optionalText(60),
  note: optionalText(500),
});

const cancelSchema = z.object({ note: optionalText(500) });

function ref(doc: { id: string; number: string }): DocumentRef {
  return { refType: "SUPPLIER_RETURN", refId: doc.id, refNo: doc.number };
}

/** Where an IMEI unit came from (the goods receipt that brought it in), if we know. */
async function unitOrigin(tx: TenantTx, goodsReceiptItemId: string | null) {
  if (!goodsReceiptItemId) return null;
  const item = await tx.goodsReceiptItem.findUnique({
    where: { id: goodsReceiptItemId },
    include: { goodsReceipt: { include: { supplier: true } } },
  });
  return item ? { supplierId: item.goodsReceipt.supplierId, supplierName: item.goodsReceipt.supplier.name, grn: item.goodsReceipt.number } : null;
}

export async function createSupplierReturn(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "purchasing.manage");
  const data = parseInput(createSchema, input);
  const outletId = data.outletId ?? ctx.outletId;
  // goods are sent back by the staff of the outlet that has them
  assertWorksAt(ctx, outletId, "the outlet the goods are sent from");

  return ctx.db.$transaction(
    async (tx) => {
      const supplier = await tx.supplier.findUnique({ where: { id: data.supplierId } });
      if (!supplier) throw new NotFoundError("Supplier not found");
      if (!supplier.isActive) throw new ValidationError(`${supplier.name} is inactive`);
      const outlet = await tx.outlet.findUnique({ where: { id: outletId } });
      if (!outlet) throw new NotFoundError("Outlet not found");

      const number = await nextDocumentNumber(tx, "SR");
      const doc = await tx.supplierReturn.create({
        data: {
          number,
          supplierId: supplier.id,
          outletId,
          reason: data.reason,
          reference: emptyToNull(data.reference),
          notes: emptyToNull(data.notes),
          createdById: ctx.userId,
        },
      });
      const docRef = ref(doc);
      const movementNote = `Back to ${supplier.name}`;
      let costCents = 0;
      let expectedCreditCents = 0;
      const seenUnits = new Set<string>();
      const seenProducts = new Set<string>();

      for (const [index, item] of data.items.entries()) {
        const lineNote = emptyToNull(item.note);
        if (item.identifier) {
          const unit = await findUnitByIdentifier(tx, item.identifier);
          if (!unit) throw new ValidationError(`${item.identifier} is not in the system`);
          const id = unit.imei ?? unit.serialNumber ?? item.identifier;
          if (seenUnits.has(unit.id)) throw new ValidationError(`${id} is entered twice`);
          seenUnits.add(unit.id);
          if (unit.outletId !== outletId) throw new ConflictError(`${id} is at ${unit.outlet.code}, not at ${outlet.code}`);
          if (!(RETURNABLE_UNIT_STATUSES as readonly string[]).includes(unit.status)) {
            throw new ConflictError(`${id} cannot be sent back now (${unit.status.toLowerCase().replace(/_/g, " ")})`);
          }
          // a phone goes back to the supplier it was bought from
          const origin = await unitOrigin(tx, unit.goodsReceiptItemId);
          if (origin && origin.supplierId !== supplier.id) {
            throw new ValidationError(`${id} was bought from ${origin.supplierName} (${origin.grn}), not from ${supplier.name}`);
          }
          const sent = await returnToSupplier(tx, {
            outletId,
            variantId: unit.variantId,
            quantity: 1,
            stockUnitId: unit.id,
            statusNote: `${supplier.name} · ${number}`,
            ref: docRef,
            userId: ctx.userId,
            note: movementNote,
          });
          const credit = item.creditCents ?? sent.unitCostCents;
          await tx.supplierReturnItem.create({
            data: {
              returnId: doc.id,
              variantId: unit.variantId,
              stockUnitId: unit.id,
              description: sent.label,
              sku: sent.sku,
              imei: sent.imei ?? sent.serialNumber,
              quantity: 1,
              unitCostCents: sent.unitCostCents,
              creditCents: credit,
              unitStatusBefore: sent.statusBefore,
              statusNoteBefore: sent.statusNoteBefore,
              note: lineNote,
            },
          });
          costCents += sent.unitCostCents;
          expectedCreditCents += credit;
          continue;
        }

        if (!item.variantId || !item.quantity) {
          throw new ValidationError(`Line ${index + 1}: scan the IMEI, or choose the product and quantity`);
        }
        const variant = await tx.productVariant.findUnique({ where: { id: item.variantId }, include: { product: true } });
        if (!variant) throw new NotFoundError("Product not found");
        const label = variantLabel(variant.product.name, variant);
        if (variant.product.type === "SERIALIZED") throw new ValidationError(`${label} is tracked by IMEI — scan each IMEI`);
        if (variant.product.type === "SERVICE") throw new ValidationError(`${label} is a service`);
        const fromStock = item.fromStock !== false;
        const key = `${variant.id}:${fromStock}`;
        if (seenProducts.has(key)) throw new ValidationError(`${label} is entered twice — put the whole quantity on one line`);
        seenProducts.add(key);
        const sent = await returnToSupplier(tx, {
          outletId,
          variantId: variant.id,
          quantity: item.quantity,
          fromStock,
          ref: docRef,
          userId: ctx.userId,
          note: movementNote,
        });
        const credit = item.creditCents ?? sent.unitCostCents;
        await tx.supplierReturnItem.create({
          data: {
            returnId: doc.id,
            variantId: variant.id,
            description: sent.label,
            sku: sent.sku,
            quantity: item.quantity,
            unitCostCents: sent.unitCostCents,
            creditCents: credit,
            fromStock,
            note: lineNote,
          },
        });
        costCents += item.quantity * sent.unitCostCents;
        expectedCreditCents += item.quantity * credit;
      }

      await tx.supplierReturn.update({ where: { id: doc.id }, data: { costCents, expectedCreditCents } });
      return { id: doc.id, number };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

async function lockSentReturn(tx: TenantTx, ctx: ServiceContext, id: string) {
  await tx.$queryRaw`SELECT id FROM "SupplierReturn" WHERE id = ${id} FOR UPDATE`;
  const doc = await tx.supplierReturn.findUnique({ where: { id }, include: { items: true, outlet: true } });
  if (!doc) throw new NotFoundError("Supplier return not found");
  assertWorksAt(ctx, doc.outletId, doc.outlet.code);
  if (doc.status !== "SENT") {
    throw new ConflictError(`${doc.number} is already ${doc.status === "SETTLED" ? "settled" : "cancelled"}`);
  }
  return doc;
}

/**
 * The supplier's answer, one outcome per line: CREDIT (credit note / refund), REPLACEMENT (the replacement is
 * received into stock now, at the returned item's cost) or REJECTED (the goods come back as they were).
 */
export async function settleSupplierReturn(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "purchasing.manage");
  const data = parseInput(settleSchema, input);
  return ctx.db.$transaction(
    async (tx) => {
      const doc = await lockSentReturn(tx, ctx, id);
      const answers = new Map(data.lines.map((l) => [l.itemId, l]));
      if (answers.size !== data.lines.length) throw new ValidationError("A line is answered twice");
      const unknown = data.lines.find((l) => !doc.items.some((i) => i.id === l.itemId));
      if (unknown) throw new ValidationError("A line does not belong to this return");
      const missing = doc.items.find((i) => !answers.has(i.id));
      if (missing) throw new ValidationError(`Choose the supplier's answer for ${missing.imei ?? missing.description}`);

      const docRef = ref(doc);
      let expectedCredit = 0;
      for (const item of doc.items) {
        const answer = answers.get(item.id)!;
        if (answer.outcome === "CREDIT") expectedCredit += item.quantity * item.creditCents;
        if (answer.outcome === "REPLACEMENT") {
          const isUnit = Boolean(item.stockUnitId);
          if (isUnit && (answer.units?.length ?? 0) !== 1) {
            throw new ValidationError(`Scan the replacement IMEI for ${item.imei ?? item.description}`);
          }
          await receiveStock(tx, {
            outletId: doc.outletId,
            variantId: item.variantId,
            quantity: item.quantity,
            unitCostCents: item.unitCostCents,
            units: isUnit ? answer.units : undefined,
            movementType: "SUPPLIER_REPLACEMENT",
            ref: docRef,
            userId: ctx.userId,
            note: `Replacement for ${item.imei ?? `${item.description} × ${item.quantity}`}`,
          });
        }
        if (answer.outcome === "REJECTED") {
          await undoReturnToSupplier(tx, {
            outletId: doc.outletId,
            variantId: item.variantId,
            quantity: item.quantity,
            stockUnitId: item.stockUnitId,
            fromStock: item.fromStock,
            statusBefore: item.unitStatusBefore as UnitStatus | null,
            statusNoteBefore: item.statusNoteBefore,
            unitCostCents: item.unitCostCents,
            ref: docRef,
            userId: ctx.userId,
            note: "Return rejected by the supplier",
          });
        }
        await tx.supplierReturnItem.update({ where: { id: item.id }, data: { outcome: answer.outcome } });
      }
      const anyCredit = data.lines.some((l) => l.outcome === "CREDIT");
      await tx.supplierReturn.update({
        where: { id: doc.id },
        data: {
          status: "SETTLED",
          creditedCents: anyCredit ? (data.creditedCents ?? expectedCredit) : 0,
          creditNoteNo: emptyToNull(data.creditNoteNo),
          settleNote: emptyToNull(data.note),
          settledAt: new Date(),
          settledById: ctx.userId,
        },
      });
      return { id: doc.id };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

/** Made by mistake, or the supplier refused everything: all goods come back as they were. */
export async function cancelSupplierReturn(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "purchasing.manage");
  const data = parseInput(cancelSchema, input ?? {});
  return ctx.db.$transaction(
    async (tx) => {
      const doc = await lockSentReturn(tx, ctx, id);
      const docRef = ref(doc);
      for (const item of doc.items) {
        await undoReturnToSupplier(tx, {
          outletId: doc.outletId,
          variantId: item.variantId,
          quantity: item.quantity,
          stockUnitId: item.stockUnitId,
          fromStock: item.fromStock,
          statusBefore: item.unitStatusBefore as UnitStatus | null,
          statusNoteBefore: item.statusNoteBefore,
          unitCostCents: item.unitCostCents,
          ref: docRef,
          userId: ctx.userId,
          note: "Supplier return cancelled",
        });
      }
      await tx.supplierReturn.update({
        where: { id: doc.id },
        data: { status: "CANCELLED", cancelNote: emptyToNull(data.note), cancelledAt: new Date(), cancelledById: ctx.userId },
      });
      return { id: doc.id };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

export type ReturnUnitLookup = {
  id: string;
  label: string;
  sku: string;
  identifier: string;
  status: string;
  outletCode: string;
  costCents: number;
  /** Bought from (goods receipt), if known */
  boughtFrom: string | null;
  /** Why it cannot go back to this supplier from this outlet (null = OK) */
  problem: string | null;
};

/** For the return form: what is this IMEI, and can it go back to this supplier from this outlet? */
export async function lookupReturnUnit(
  ctx: ServiceContext,
  input: { identifier: string; supplierId?: string | null; outletId?: string | null },
): Promise<ReturnUnitLookup> {
  assertCan(ctx, "purchasing.manage");
  const unit = await findUnitByIdentifier(ctx.db, input.identifier);
  if (!unit) throw new NotFoundError(`${input.identifier.trim()} is not in the system`);
  const origin = await unitOrigin(ctx.db, unit.goodsReceiptItemId);
  const outletId = input.outletId ?? ctx.outletId;
  const identifier = unit.imei ?? unit.serialNumber ?? input.identifier;
  let problem: string | null = null;
  if (unit.outletId !== outletId) problem = `It is at ${unit.outlet.code}`;
  else if (!(RETURNABLE_UNIT_STATUSES as readonly string[]).includes(unit.status)) {
    problem = `It is ${unit.status.toLowerCase().replace(/_/g, " ")}`;
  } else if (origin && input.supplierId && origin.supplierId !== input.supplierId) {
    problem = `It was bought from ${origin.supplierName}`;
  }
  return {
    id: unit.id,
    label: variantLabel(unit.variant.product.name, unit.variant),
    sku: unit.variant.sku,
    identifier,
    status: unit.status,
    outletCode: unit.outlet.code,
    costCents: unit.costCents,
    boughtFrom: origin ? `${origin.supplierName} · ${origin.grn}` : null,
    problem,
  };
}

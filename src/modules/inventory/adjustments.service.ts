import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput } from "@/lib/validation";
import { parseIdentifierInput } from "./imei";
import { findUnitByIdentifier } from "./inventory.queries";
import { changeUnitStatus, changeUnitVariant, getUnitOutletId, issueStock, receiveStock, setUnitCost, type DocumentRef } from "./stock.service";

export const ADJUSTMENT_REASONS = ["OPENING_STOCK", "STOCK_COUNT", "DAMAGED", "LOST", "FOUND", "REPAIRED", "REPAIR", "HOLD", "SKU_CHANGE", "OTHER"] as const;
/** COST_CHANGE documents are made only by "Change cost" (changeUnitCost) */
export type AdjustmentReasonValue = (typeof ADJUSTMENT_REASONS)[number] | "COST_CHANGE";

export const ADJUSTMENT_REASON_LABELS: Record<AdjustmentReasonValue, string> = {
  OPENING_STOCK: "Opening stock",
  STOCK_COUNT: "Stock count",
  DAMAGED: "Damaged",
  LOST: "Lost / stolen",
  FOUND: "Found",
  REPAIRED: "Repaired",
  REPAIR: "Sent to / back from repair",
  HOLD: "On hold / released",
  SKU_CHANGE: "Model / condition changed",
  COST_CHANGE: "Cost changed",
  OTHER: "Other",
};

export const incomingUnitSchema = z.object({
  imei: optionalText(20),
  imei2: optionalText(20),
  serialNumber: optionalText(40),
  grade: optionalText(5),
  batteryHealth: z.number().int().min(0).max(100).optional().nullable(),
  priceCents: centsSchema.optional().nullable(),
  notes: optionalText(200),
});

const adjustmentSchema = z.object({
  /**
   * STOCK_IN: add stock (opening stock / found). STOCK_OUT: remove quantity items. UNIT_STATUS: change one IMEI.
   * CHANGE_SKU: move IMEI units (`identifiers`) to another model / condition (`toVariantId`).
   */
  kind: z.enum(["STOCK_IN", "STOCK_OUT", "UNIT_STATUS", "CHANGE_SKU"]),
  reason: z.enum(ADJUSTMENT_REASONS),
  note: optionalText(500),
  outletId: idSchema.optional(),
  variantId: idSchema.optional(),
  quantity: z.number().int().min(1).max(100000).optional(),
  unitCostCents: centsSchema.optional(),
  units: z.array(incomingUnitSchema).max(1000).optional(),
  stockUnitId: idSchema.optional(),
  action: z.enum(["MARK_DEFECTIVE", "WRITE_OFF", "RESTORE", "SEND_TO_REPAIR", "PUT_ON_HOLD", "BACK_TO_STOCK"]).optional(),
  /** Repairer / hold reason, shown with the status until the unit is back in stock */
  statusNote: optionalText(120),
  /** CHANGE_SKU: IMEI / serial numbers (newline / comma / space separated) */
  identifiers: z.string().max(20000).optional(),
  toVariantId: idSchema.optional(),
  /** CHANGE_SKU: selling price of these units (null = the new SKU's price) */
  priceCents: centsSchema.optional().nullable(),
  grade: optionalText(5),
});

/**
 * Creates an adjustment document (ADJ-…) inside the caller's transaction and returns the reference to pass to
 * receiveStock / issueStock (used by the Excel import for opening stock).
 */
export async function createAdjustmentDocument(
  tx: TenantTx,
  input: { outletId: string; reason: AdjustmentReasonValue; note: string | null; userId: string },
): Promise<DocumentRef & { id: string; number: string }> {
  const number = await nextDocumentNumber(tx, "ADJ");
  const adjustment = await tx.stockAdjustment.create({
    data: { number, outletId: input.outletId, reason: input.reason, note: input.note, createdById: input.userId },
  });
  return { id: adjustment.id, number, refType: "ADJUSTMENT", refId: adjustment.id, refNo: number };
}

export async function createAdjustment(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "inventory.adjust");
  const data = parseInput(adjustmentSchema, input);
  const note = emptyToNull(data.note);

  return ctx.db.$transaction(
    async (tx) => {
      let outletId = data.outletId ?? ctx.outletId;
      if (data.kind === "UNIT_STATUS") {
        if (!data.stockUnitId || !data.action) throw new ValidationError("Choose the IMEI unit and the action");
        outletId = await getUnitOutletId(tx, data.stockUnitId);
      }
      // CHANGE_SKU: every unit must be found, at one outlet (that outlet's document)
      const changeUnits: { id: string; identifier: string }[] = [];
      if (data.kind === "CHANGE_SKU") {
        if (!data.toVariantId) throw new ValidationError("Choose the new model / condition");
        const parsed = parseIdentifierInput(data.identifiers ?? "");
        if (parsed.errors.length > 0) throw new ValidationError(parsed.errors.join("; "));
        if (parsed.identifiers.length === 0) throw new ValidationError("Scan or paste at least one IMEI / serial number");
        if (parsed.identifiers.length > 500) throw new ValidationError("At most 500 units at a time");
        const outlets = new Set<string>();
        const missing: string[] = [];
        for (const item of parsed.identifiers) {
          const value = item.imei ?? item.serialNumber ?? "";
          const unit = await findUnitByIdentifier(tx, value);
          if (!unit) missing.push(value);
          else if (!changeUnits.some((u) => u.id === unit.id)) {
            changeUnits.push({ id: unit.id, identifier: value });
            outlets.add(unit.outletId);
          }
        }
        if (missing.length > 0) throw new ValidationError(`Not in the system: ${missing.join(", ")}`);
        if (outlets.size > 1) throw new ValidationError("These units are at different outlets — change them one outlet at a time");
        outletId = [...outlets][0];
      }
      const outlet = await tx.outlet.findUnique({ where: { id: outletId } });
      if (!outlet) throw new NotFoundError("Outlet not found");
      // staff adjust only the stock of the outlets they work at (a unit: where it is now)
      assertWorksAt(ctx, outlet.id, outlet.code);

      const number = await nextDocumentNumber(tx, "ADJ");
      const adjustment = await tx.stockAdjustment.create({
        data: { number, outletId, reason: data.reason, note, createdById: ctx.userId },
      });
      const ref: DocumentRef = { refType: "ADJUSTMENT", refId: adjustment.id, refNo: number };

      if (data.kind === "CHANGE_SKU") {
        let toLabel = "";
        for (const unit of changeUnits) {
          const changed = await changeUnitVariant(tx, {
            stockUnitId: unit.id,
            toVariantId: data.toVariantId!,
            outletId,
            priceCents: data.priceCents ?? null,
            grade: data.grade === undefined ? undefined : emptyToNull(data.grade),
            ref,
            userId: ctx.userId,
            note,
          });
          toLabel = changed.to;
        }
        // the list of adjustments shows the note: say what was changed (units off sale have no ledger line)
        const summary = `${changeUnits.map((u) => u.identifier).slice(0, 5).join(", ")}${changeUnits.length > 5 ? ` +${changeUnits.length - 5}` : ""} → ${toLabel}`;
        await tx.stockAdjustment.update({
          where: { id: adjustment.id },
          data: { note: (note ? `${summary} · ${note}` : summary).slice(0, 500) },
        });
        return { id: adjustment.id, number };
      }

      if (data.kind === "UNIT_STATUS") {
        if ((data.action === "SEND_TO_REPAIR" || data.action === "PUT_ON_HOLD") && !emptyToNull(data.statusNote)) {
          throw new ValidationError(data.action === "SEND_TO_REPAIR" ? "Enter where the phone is repaired" : "Choose why it is on hold");
        }
        await changeUnitStatus(tx, {
          stockUnitId: data.stockUnitId!,
          action: data.action!,
          statusNote: emptyToNull(data.statusNote),
          ref,
          userId: ctx.userId,
          note,
        });
        return { id: adjustment.id, number };
      }

      if (!data.variantId) throw new ValidationError("Choose a product");
      const variant = await tx.productVariant.findUnique({ where: { id: data.variantId }, include: { product: true } });
      if (!variant) throw new NotFoundError("Product not found");

      if (data.kind === "STOCK_IN") {
        const isSerialized = variant.product.type === "SERIALIZED";
        const quantity = isSerialized ? (data.units?.length ?? 0) : (data.quantity ?? 0);
        if (quantity < 1) {
          throw new ValidationError(isSerialized ? "Scan at least one IMEI / serial number" : "Enter a quantity");
        }
        await receiveStock(tx, {
          outletId,
          variantId: variant.id,
          quantity,
          unitCostCents: data.unitCostCents ?? variant.costCents,
          units: isSerialized ? data.units : undefined,
          movementType: "ADJUSTMENT_IN",
          ref,
          userId: ctx.userId,
          note,
        });
        return { id: adjustment.id, number };
      }

      // STOCK_OUT (quantity items only; IMEI units use UNIT_STATUS)
      if (variant.product.type !== "NON_SERIALIZED") {
        throw new ValidationError("For IMEI products, change the status of each unit instead");
      }
      if (!data.quantity) throw new ValidationError("Enter a quantity");
      await issueStock(tx, {
        outletId,
        variantId: variant.id,
        quantity: data.quantity,
        movementType: "ADJUSTMENT_OUT",
        unitStatus: "WRITTEN_OFF",
        ref,
        userId: ctx.userId,
        note,
      });
      return { id: adjustment.id, number };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

const unitCostSchema = z.object({
  stockUnitId: idSchema,
  costCents: centsSchema,
  /** Why — kept on the adjustment and the unit's history (e.g. "supplier price protection") */
  reason: z.string().trim().min(1, "Say why the cost changes").max(200),
});

/**
 * Change cost of one IMEI unit we still have (not sold / written off / returned / in transit): an ADJ- document
 * (reason COST_CHANGE). Needs stock adjustments and cost access (reports.view). See docs/04-business-flows.md §25.
 */
export async function changeUnitCost(
  ctx: ServiceContext,
  input: unknown,
): Promise<{ id: string; number: string; fromCents: number; toCents: number }> {
  assertCan(ctx, "inventory.adjust");
  assertCan(ctx, "reports.view");
  const data = parseInput(unitCostSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const outletId = await getUnitOutletId(tx, data.stockUnitId);
    const outlet = await tx.outlet.findUnique({ where: { id: outletId } });
    if (!outlet) throw new NotFoundError("Outlet not found");
    assertWorksAt(ctx, outlet.id, outlet.code);
    const doc = await createAdjustmentDocument(tx, { outletId, reason: "COST_CHANGE", note: data.reason, userId: ctx.userId });
    const changed = await setUnitCost(tx, { stockUnitId: data.stockUnitId, costCents: data.costCents, ref: doc, userId: ctx.userId, note: data.reason });
    return { id: doc.id, number: doc.number, ...changed };
  });
}

/**
 * Cost corrections for human error — a phone's cost (IMEI page) or a stock-in adjustment's lines (opening stock,
 * found, stocktake extras). Goods receipts use purchasing's "Enter invoice costs". See docs/04-business-flows.md §25 / §27.
 *
 * A phone has two kinds of change:
 * - FROM_START — the cost was wrong from the start: the phone and everything that still carries its old cost (sale lines
 *   of a sold phone = profit, transfer lines). Any status (sold, written off …).
 * - FROM_NOW — the cost changes from now on (price protection, a repair added): only the phone, past documents stay;
 *   only stock we still have (inventory's changeUnitCost).
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { centsSchema, parseInput } from "@/lib/validation";
import { changeUnitCost, COST_CHANGEABLE, createAdjustmentDocument, UNIT_STATUS_LABELS } from "@/modules/inventory";
import { variantLabel } from "@/modules/products";
import type { LiveIntercompanyInvoice } from "@/modules/transfers";
import { stockInLines } from "./corrections.queries";
import { applyQuantity, applyUnits, emptyPlan, planQuantity, planUnits, type CostCorrectionResult, type CostLinePlan } from "./engine";

const reasonSchema = z.string().trim().min(1, "Say why the cost changes").max(200);

const phoneCostSchema = z.object({
  costCents: centsSchema,
  reason: reasonSchema,
  mode: z.enum(["FROM_START", "FROM_NOW"]),
  /** true = only work out what would change (nothing is saved) */
  check: z.boolean().optional(),
});

export type PhoneCostMode = "FROM_START" | "FROM_NOW";

export type PhoneCostResult = CostCorrectionResult & {
  mode: PhoneCostMode;
  identifier: string;
  /** "From now on" is only for stock we still have */
  fromNowAllowed: boolean;
};

/** Works out a phone's change (both kinds) inside a transaction. */
async function planPhoneCost(tx: TenantTx, ctx: ServiceContext, stockUnitId: string, data: z.infer<typeof phoneCostSchema>) {
  await tx.$queryRaw`SELECT id FROM "StockUnit" WHERE id = ${stockUnitId} FOR UPDATE`;
  const unit = await tx.stockUnit.findUnique({
    where: { id: stockUnitId },
    include: { outlet: true, variant: { include: { product: true } } },
  });
  if (!unit) throw new NotFoundError("Unit not found");
  assertWorksAt(ctx, unit.outletId, unit.outlet.code);
  const identifier = unit.imei ?? unit.serialNumber ?? unit.id;
  const fromNowAllowed = COST_CHANGEABLE.includes(unit.status);
  if (unit.costCents === data.costCents) throw new ValidationError(`${identifier} already has this cost`);
  if (data.mode === "FROM_NOW" && !fromNowAllowed) {
    throw new ValidationError(`${identifier} is ${UNIT_STATUS_LABELS[unit.status].toLowerCase()} — choose "the cost was wrong from the start" to correct it`);
  }
  const plan = emptyPlan({
    key: unit.id,
    description: variantLabel(unit.variant.product.name, unit.variant),
    sku: unit.variant.sku,
    serialized: true,
    quantity: 1,
    fromCents: unit.costCents,
    toCents: data.costCents,
    units: 1,
  });
  const invoices = new Map<string, LiveIntercompanyInvoice>();
  if (data.mode === "FROM_START") await planUnits(tx, plan, [unit.id], invoices);
  else plan.unitsToChange = 1;
  const result: PhoneCostResult = {
    saved: false,
    mode: data.mode,
    identifier,
    fromNowAllowed,
    lines: [plan],
    adjustmentNumber: null,
    intercompanyInvoices: [...invoices.values()],
  };
  return { unit, plan, result };
}

/** Change cost on the IMEI page — "wrong from the start" or "from now on". Needs stock adjustments + cost access. */
export async function changePhoneCost(ctx: ServiceContext, stockUnitId: string, input: unknown): Promise<PhoneCostResult> {
  assertCan(ctx, "inventory.adjust");
  assertCan(ctx, "reports.view");
  const data = parseInput(phoneCostSchema, input);
  if (data.check) return (await ctx.db.$transaction((tx) => planPhoneCost(tx, ctx, stockUnitId, data))).result;

  if (data.mode === "FROM_NOW") {
    // only this phone, past documents stay: inventory's own change (its own transaction and ADJ document)
    const { result } = await ctx.db.$transaction((tx) => planPhoneCost(tx, ctx, stockUnitId, data));
    const changed = await changeUnitCost(ctx, { stockUnitId, costCents: data.costCents, reason: data.reason });
    return { ...result, saved: true, adjustmentNumber: changed.number };
  }

  return ctx.db.$transaction(
    async (tx) => {
      const { unit, plan, result } = await planPhoneCost(tx, ctx, stockUnitId, data);
      const doc = await createAdjustmentDocument(tx, {
        outletId: unit.outletId,
        reason: "COST_CHANGE",
        note: `Cost corrected · ${result.identifier} · ${data.reason}`,
        userId: ctx.userId,
      });
      const done = await applyUnits(tx, plan, [unit.id], { ref: doc, userId: ctx.userId, note: data.reason });
      await tx.costCorrection.create({
        data: {
          kind: "UNIT",
          stockUnitId: unit.id,
          variantId: unit.variantId,
          fromCents: plan.fromCents,
          toCents: plan.toCents,
          unitsChanged: done.unitsChanged,
          unitsSkipped: done.unitsSkipped,
          salesChanged: done.salesChanged,
          saleNumbers: done.saleNumbers,
          transfersChanged: done.transfersChanged,
          reason: data.reason,
          correctionNo: doc.number,
          userId: ctx.userId,
        },
      });
      return { ...result, saved: true, adjustmentNumber: doc.number };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

const adjustmentCostsSchema = z.object({
  lines: z
    .array(z.object({ key: z.string().min(3).max(80), unitCostCents: centsSchema }))
    .min(1)
    .max(300),
  reason: reasonSchema,
  check: z.boolean().optional(),
});

export type AdjustmentCostsResult = CostCorrectionResult & { adjustmentNo: string };

/**
 * Correct the costs of a stock-in adjustment's lines (opening stock typed wrong, a found phone, stocktake extras …):
 * per line (variant + the cost it came in with) a new cost; the engine corrects whatever still carries the line's cost.
 * Needs stock adjustments + cost access, at the adjustment's outlet.
 */
export async function correctAdjustmentCosts(ctx: ServiceContext, adjustmentId: string, input: unknown): Promise<AdjustmentCostsResult> {
  assertCan(ctx, "inventory.adjust");
  assertCan(ctx, "reports.view");
  const data = parseInput(adjustmentCostsSchema, input);

  return ctx.db.$transaction(
    async (tx) => {
      // one correction of an adjustment at a time
      await tx.$queryRaw`SELECT id FROM "StockAdjustment" WHERE id = ${adjustmentId} FOR UPDATE`;
      const adjustment = await tx.stockAdjustment.findUnique({ where: { id: adjustmentId }, include: { outlet: true } });
      if (!adjustment) throw new NotFoundError("Adjustment not found");
      assertWorksAt(ctx, adjustment.outletId, adjustment.outlet.code);
      const lines = new Map((await stockInLines(tx, adjustment.id)).map((l) => [l.key, l]));
      if (lines.size === 0) throw new ValidationError("This adjustment did not bring anything into stock — there is no cost to correct");
      const seen = new Set<string>();
      for (const line of data.lines) {
        if (!lines.has(line.key)) throw new ValidationError("A line does not belong to this adjustment");
        if (seen.has(line.key)) throw new ValidationError("The same line appears twice");
        seen.add(line.key);
      }

      const plans: CostLinePlan[] = [];
      const invoices = new Map<string, LiveIntercompanyInvoice>();
      for (const wanted of data.lines) {
        const line = lines.get(wanted.key)!;
        const plan = emptyPlan({
          key: line.key,
          description: line.label,
          sku: line.sku,
          serialized: line.serialized,
          quantity: line.quantity,
          fromCents: line.costCents,
          toCents: wanted.unitCostCents,
          units: line.stockUnitIds.length,
        });
        if (line.serialized) await planUnits(tx, plan, line.stockUnitIds, invoices);
        else await planQuantity(tx, plan, { variantId: line.variantId, refType: "ADJUSTMENT", refId: adjustment.id });
        plans.push(plan);
      }
      const changes = plans.filter((p) => p.fromCents !== p.toCents);
      const result: AdjustmentCostsResult = {
        saved: false,
        adjustmentNo: adjustment.number,
        lines: plans,
        adjustmentNumber: null,
        intercompanyInvoices: [...invoices.values()],
      };
      if (data.check) return result;
      if (changes.length === 0) throw new ValidationError("Nothing to change — type the right cost for the lines that are wrong");

      const doc = await createAdjustmentDocument(tx, {
        outletId: adjustment.outletId,
        reason: "COST_CHANGE",
        note: `Cost corrected · ${adjustment.number} · ${data.reason}`,
        userId: ctx.userId,
      });
      for (const plan of changes) {
        const line = lines.get(plan.key)!;
        let done = { unitsChanged: 0, unitsSkipped: 0, salesChanged: 0, saleNumbers: [] as string[], transfersChanged: 0 };
        if (line.serialized) {
          done = await applyUnits(tx, plan, line.stockUnitIds, { ref: doc, userId: ctx.userId, note: `${adjustment.number} · ${data.reason}` });
        } else {
          await applyQuantity(tx, plan, {
            variantId: line.variantId,
            outletId: adjustment.outletId,
            ref: doc,
            userId: ctx.userId,
            note: `${adjustment.number}: ${plan.inStock} of ${line.quantity} still in stock at ${(plan.toCents / 100).toFixed(2)} instead of ${(plan.fromCents / 100).toFixed(2)}`,
          });
        }
        await tx.costCorrection.create({
          data: {
            kind: "ADJUSTMENT_LINE",
            adjustmentId: adjustment.id,
            variantId: line.variantId,
            lineCostCents: line.lineCostCents,
            fromCents: plan.fromCents,
            toCents: plan.toCents,
            unitsChanged: done.unitsChanged,
            unitsSkipped: done.unitsSkipped,
            salesChanged: done.salesChanged,
            saleNumbers: done.saleNumbers,
            transfersChanged: done.transfersChanged,
            quantityInStock: plan.inStock,
            averageFromCents: plan.averageFromCents,
            averageToCents: plan.averageToCents,
            reason: data.reason,
            correctionNo: doc.number,
            userId: ctx.userId,
          },
        });
      }
      return { ...result, saved: true, adjustmentNumber: doc.number };
    },
    { timeout: 60000, maxWait: 10000 },
  );
}

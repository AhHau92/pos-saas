/**
 * "Change average cost" (product page → Stock & costs) for quantity items (accessories). The average cost values all of
 * the item's stock and is the cost of what is sold from now on, so it changes only with a reason and leaves a record:
 * a COST_CHANGE adjustment with one stock ledger line ("Average 4.50 → 5.00 · why"). Past sales keep their cost.
 * Phones have a cost per IMEI (IMEI page → Change cost). See docs/04-business-flows.md §28.
 */
import { z } from "zod";
import { ValidationError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { centsSchema, parseInput } from "@/lib/validation";
import { averageCostOf, createAdjustmentDocument, setAverageCost } from "@/modules/inventory";

const averageCostSchema = z.object({
  costCents: centsSchema,
  reason: z.string().trim().min(1, "Say why the average cost changes").max(200),
  /** true = only show what would change (nothing is saved) */
  check: z.boolean().optional(),
});

export type AverageCostResult = {
  saved: boolean;
  sku: string;
  label: string;
  fromCents: number;
  toCents: number;
  /** In stock now (all outlets): its value changes by onHand × (to − from) */
  onHand: number;
  adjustmentNumber: string | null;
};

/** Needs stock adjustments + cost access. The record is kept at the outlet the user is working at (one average for all outlets). */
export async function changeAverageCost(ctx: ServiceContext, variantId: string, input: unknown): Promise<AverageCostResult> {
  assertCan(ctx, "inventory.adjust");
  assertCan(ctx, "reports.view");
  const data = parseInput(averageCostSchema, input);
  assertWorksAt(ctx, ctx.outletId);

  return ctx.db.$transaction(
    async (tx) => {
      const variant = await averageCostOf(tx, variantId);
      if (variant.type === "SERIALIZED") {
        throw new ValidationError(`${variant.label} is tracked by IMEI — each phone has its own cost (IMEI page → Change cost)`);
      }
      if (variant.type === "SERVICE") throw new ValidationError(`${variant.label} is a service and has no stock`);
      if (variant.costCents === data.costCents) throw new ValidationError(`${variant.sku} already has this average cost`);
      const result: AverageCostResult = {
        saved: false,
        sku: variant.sku,
        label: variant.label,
        fromCents: variant.costCents,
        toCents: data.costCents,
        onHand: variant.onHand,
        adjustmentNumber: null,
      };
      if (data.check) return result;

      const doc = await createAdjustmentDocument(tx, {
        outletId: ctx.outletId,
        reason: "COST_CHANGE",
        note: `Average cost · ${variant.sku} · ${data.reason}`,
        userId: ctx.userId,
      });
      // compare-and-set: refused when a delivery or a sale changed the average meanwhile
      await setAverageCost(tx, {
        variantId: variant.variantId,
        outletId: ctx.outletId,
        fromCents: variant.costCents,
        toCents: data.costCents,
        ref: doc,
        userId: ctx.userId,
        note: data.reason,
      });
      return { ...result, saved: true, adjustmentNumber: doc.number };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

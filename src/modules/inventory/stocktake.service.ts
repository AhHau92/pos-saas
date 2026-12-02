/**
 * Stocktake (ST-…): count the stock of one outlet and turn the differences into one stock adjustment.
 * See docs/04-business-flows.md §22 and the pure rules in ./stocktake.ts.
 *
 * - Counting (inventory.count): scan IMEIs / serial numbers (each unit once) and count accessories (scan the
 *   barcode = +1, or type the number). Each accessory count remembers the system quantity at that moment, so
 *   sales during the count do not become differences.
 * - Completing (inventory.adjust): units expected but not scanned → keep / on hold / write off; units scanned but
 *   not in the system → add (model + cost); written-off units found → back in stock; accessories → counted −
 *   system. All in one transaction, as one adjustment (reason STOCK_COUNT).
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import { can } from "@/lib/auth/permissions";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput } from "@/lib/validation";
import { variantLabel } from "@/modules/products";
import { createAdjustmentDocument } from "./adjustments.service";
import { normalizeIdentifier, parseIdentifierToken, splitIdentifierTokens } from "./imei";
import { findUnitByIdentifier } from "./inventory.queries";
import { changeUnitStatus, issueStock, receiveStock, setUnitStatus, type DocumentRef } from "./stock.service";
import {
  classifyStocktakeScan,
  extraActionsFor,
  isStocktakeExtra,
  missingActionsFor,
  STOCKTAKE_EXPECTED_STATUSES,
  STOCKTAKE_SCAN_LABELS,
  stocktakeScopeLabel,
  type ExtraAction,
  type MissingAction,
  type StocktakeScanClass,
  type StocktakeSummary,
} from "./stocktake";
import { UNIT_STATUS_LABELS, type UnitStatus } from "./unit-state";

type StocktakeScope = {
  id: string;
  number: string;
  outletId: string;
  status: string;
  countSerialized: boolean;
  countQuantity: boolean;
  categoryId: string | null;
  brandId: string | null;
};

type ProductScope = { type: string; categoryId: string | null; brandId: string | null };

/** Is a product part of this count? */
export function inStocktakeScope(st: Omit<StocktakeScope, "id" | "number" | "outletId" | "status">, product: ProductScope): boolean {
  if (product.type === "SERIALIZED" && !st.countSerialized) return false;
  if (product.type === "NON_SERIALIZED" && !st.countQuantity) return false;
  if (product.type === "SERVICE") return false;
  if (st.categoryId && product.categoryId !== st.categoryId) return false;
  if (st.brandId && product.brandId !== st.brandId) return false;
  return true;
}

async function lockStocktake(tx: TenantTx, id: string, mode: "share" | "update"): Promise<StocktakeScope> {
  if (mode === "update") await tx.$queryRaw`SELECT id FROM "Stocktake" WHERE id = ${id} FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM "Stocktake" WHERE id = ${id} FOR SHARE`;
  const st = await tx.stocktake.findUnique({ where: { id } });
  if (!st) throw new NotFoundError("Stocktake not found");
  return st;
}

function assertCounting(st: StocktakeScope) {
  if (st.status !== "COUNTING") throw new ConflictError(`${st.number} is ${st.status === "COMPLETED" ? "completed" : "cancelled"} — nothing can be changed`);
}

// ───────────── start ─────────────

const startSchema = z
  .object({
    outletId: idSchema.optional(),
    countSerialized: z.boolean().default(true),
    countQuantity: z.boolean().default(true),
    categoryId: idSchema.optional().nullable(),
    brandId: idSchema.optional().nullable(),
    note: optionalText(300),
  })
  .refine((d) => d.countSerialized || d.countQuantity, { message: "Count IMEI items, accessories or both" });

export async function startStocktake(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "inventory.count");
  const data = parseInput(startSchema, input);
  const outletId = data.outletId ?? ctx.outletId;
  assertWorksAt(ctx, outletId, "the outlet you count");
  return ctx.db.$transaction(async (tx) => {
    const outlet = await tx.outlet.findUnique({ where: { id: outletId } });
    if (!outlet || !outlet.isActive) throw new ValidationError("Choose an active outlet");
    const counting = await tx.stocktake.findUnique({ where: { countingOutletId: outlet.id } });
    if (counting) throw new ConflictError(`${counting.number} is still being counted at ${outlet.code} — finish or cancel it first`);
    const [category, brand] = await Promise.all([
      data.categoryId ? tx.category.findUnique({ where: { id: data.categoryId } }) : null,
      data.brandId ? tx.brand.findUnique({ where: { id: data.brandId } }) : null,
    ]);
    if (data.categoryId && !category) throw new ValidationError("Category not found");
    if (data.brandId && !brand) throw new ValidationError("Brand not found");
    const number = await nextDocumentNumber(tx, "ST");
    const st = await tx.stocktake.create({
      data: {
        number,
        outletId: outlet.id,
        countingOutletId: outlet.id,
        countSerialized: data.countSerialized,
        countQuantity: data.countQuantity,
        categoryId: category?.id ?? null,
        brandId: brand?.id ?? null,
        scopeLabel: stocktakeScopeLabel({
          countSerialized: data.countSerialized,
          countQuantity: data.countQuantity,
          categoryName: category?.name,
          brandName: brand?.name,
        }),
        note: emptyToNull(data.note),
        createdById: ctx.userId,
      },
    });
    return { id: st.id, number };
  });
}

// ───────────── scanning ─────────────

export type StocktakeScanResult = {
  /** What was scanned */
  input: string;
  /** false = not recorded (unreadable, not part of this count …) */
  ok: boolean;
  /** Units: what the system says */
  result: StocktakeScanClass | null;
  /** Scanned before (by anyone) */
  duplicate: boolean;
  message: string;
  label: string | null;
  identifier: string | null;
  /** Accessories: the count after this scan */
  counted: number | null;
};

const scanSchema = z.object({ text: z.string().min(1, "Scan something").max(20000) });

/** Scan / paste IMEIs, serial numbers or accessory barcodes. */
export async function scanStocktake(ctx: ServiceContext, id: string, input: unknown): Promise<{ results: StocktakeScanResult[] }> {
  assertCan(ctx, "inventory.count");
  const data = parseInput(scanSchema, input);
  const tokens = splitIdentifierTokens(data.text);
  if (tokens.length === 0) throw new ValidationError("Scan something");
  if (tokens.length > 1000) throw new ValidationError("At most 1,000 at a time");
  return ctx.db.$transaction(
    async (tx) => {
      const st = await lockStocktake(tx, id, "share");
      assertCounting(st);
      assertWorksAt(ctx, st.outletId, "this outlet");
      const results: StocktakeScanResult[] = [];
      for (const token of tokens) results.push(...(await scanToken(tx, st, token, ctx.userId)));
      return { results };
    },
    { timeout: 60000, maxWait: 10000 },
  );
}

function failed(input: string, message: string): StocktakeScanResult {
  return { input, ok: false, result: null, duplicate: false, message, label: null, identifier: null, counted: null };
}

async function scanToken(tx: TenantTx, st: StocktakeScope, token: string, userId: string): Promise<StocktakeScanResult[]> {
  const raw = token.trim();
  const id = normalizeIdentifier(raw);
  if (!id) return [];

  // 1. a unit (IMEI, IMEI 2 or serial number)?
  if (/^[A-Z0-9]{5,40}$/.test(id)) {
    const unit = await findUnitByIdentifier(tx, id);
    if (unit) return [await scanUnit(tx, st, raw, id, unit, userId)];
  }

  // 2. an accessory barcode / SKU? → +1
  const variant = await tx.productVariant.findFirst({
    where: { OR: [{ barcode: raw }, { sku: { equals: raw, mode: "insensitive" } }] },
    include: { product: true },
  });
  if (variant) {
    const label = variantLabel(variant.product.name, variant);
    if (variant.product.type === "SERIALIZED") return [failed(raw, `${label}: scan the IMEI of each phone, not the model barcode`)];
    if (variant.product.type !== "NON_SERIALIZED") return [failed(raw, `${label} is a service — it has no stock`)];
    if (!st.countQuantity) return [failed(raw, "This count is for IMEI items only")];
    if (!inStocktakeScope(st, variant.product)) return [failed(raw, `${label} is not part of this count`)];
    const systemQty = await currentLevel(tx, st.outletId, variant.id);
    const count = await tx.stocktakeCount.upsert({
      where: { stocktakeId_variantId: { stocktakeId: st.id, variantId: variant.id } },
      create: { stocktakeId: st.id, variantId: variant.id, countedQty: 1, systemQty, countedById: userId },
      update: { countedQty: { increment: 1 }, systemQty, countedById: userId },
    });
    return [{ input: raw, ok: true, result: null, duplicate: false, message: `${label}: ${count.countedQty} counted`, label, identifier: null, counted: count.countedQty }];
  }

  // 3. an IMEI / serial number the system does not know (or several IMEIs scanned without Enter)
  let parsed: string[];
  try {
    parsed = parseIdentifierToken(raw).map((p) => p.imei ?? p.serialNumber ?? "").filter(Boolean);
  } catch (error) {
    return [failed(raw, error instanceof Error ? error.message : String(error))];
  }
  const results: StocktakeScanResult[] = [];
  for (const value of parsed) {
    const unit = parsed.length > 1 ? await findUnitByIdentifier(tx, value) : null;
    if (unit) {
      results.push(await scanUnit(tx, st, value, value, unit, userId));
      continue;
    }
    if (!st.countSerialized) {
      results.push(failed(value, "This count is for accessories only"));
      continue;
    }
    const inserted = await tx.stocktakeScan.createMany({
      data: [{ stocktakeId: st.id, identifier: value, stockUnitId: null, result: "NOT_IN_SYSTEM", scannedById: userId }],
      skipDuplicates: true,
    });
    results.push({
      input: value,
      ok: true,
      result: "NOT_IN_SYSTEM",
      duplicate: inserted.count === 0,
      message: inserted.count === 0 ? "Scanned already — not in the system" : "Not in the system",
      label: null,
      identifier: value,
      counted: null,
    });
  }
  return results;
}

type FoundUnit = NonNullable<Awaited<ReturnType<typeof findUnitByIdentifier>>>;

async function scanUnit(tx: TenantTx, st: StocktakeScope, input: string, identifier: string, unit: FoundUnit, userId: string): Promise<StocktakeScanResult> {
  const label = variantLabel(unit.variant.product.name, unit.variant);
  if (!st.countSerialized) return failed(input, "This count is for accessories only");
  const result = classifyStocktakeScan(
    { status: unit.status as UnitStatus, outletId: unit.outletId, inScope: inStocktakeScope(st, unit.variant.product) },
    st.outletId,
  );
  const inserted = await tx.stocktakeScan.createMany({
    data: [{ stocktakeId: st.id, identifier, stockUnitId: unit.id, result, scannedById: userId }],
    skipDuplicates: true,
  });
  const duplicate = inserted.count === 0;
  const message = await scanMessage(tx, result, unit);
  return { input, ok: true, result, duplicate, message: duplicate ? `Scanned already · ${message}` : message, label, identifier, counted: null };
}

/** What the scanner shows: "✓ In stock", "At TPY · In stock", "Sold · HQ-2026-000123" … */
async function scanMessage(tx: TenantTx, result: StocktakeScanClass, unit: FoundUnit): Promise<string> {
  const status = UNIT_STATUS_LABELS[unit.status as UnitStatus];
  const note = unit.statusNote ? ` (${unit.statusNote})` : "";
  switch (result) {
    case "COUNTED":
      return unit.status === "IN_STOCK" ? "Counted" : `Counted · ${status}${note}`;
    case "OUT_OF_SCOPE":
      return STOCKTAKE_SCAN_LABELS.OUT_OF_SCOPE;
    case "OTHER_OUTLET":
      return `In the system at ${unit.outlet.code} · ${status}${note}`;
    case "IN_REPAIR":
      return `Marked as in repair${note}`;
    default: {
      // the document that put it there: sale, transfer, supplier return, adjustment
      const event = await tx.stockUnitEvent.findFirst({
        where: { stockUnitId: unit.id, toStatus: unit.status },
        orderBy: { createdAt: "desc" },
      });
      return `${STOCKTAKE_SCAN_LABELS[result]}${event?.refNo ? ` · ${event.refNo}` : ""}`;
    }
  }
}

async function currentLevel(tx: TenantTx, outletId: string, variantId: string): Promise<number> {
  const level = await tx.stockLevel.findUnique({ where: { outletId_variantId: { outletId, variantId } } });
  return level?.quantity ?? 0;
}

const unscanSchema = z.object({ identifier: z.string().min(1).max(40) });

/** Undo a scan (scanned the wrong box, or by mistake). */
export async function removeStocktakeScan(ctx: ServiceContext, id: string, input: unknown): Promise<{ removed: boolean }> {
  assertCan(ctx, "inventory.count");
  const data = parseInput(unscanSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const st = await lockStocktake(tx, id, "share");
    assertCounting(st);
    assertWorksAt(ctx, st.outletId, "this outlet");
    const removed = await tx.stocktakeScan.deleteMany({ where: { stocktakeId: st.id, identifier: normalizeIdentifier(data.identifier) } });
    return { removed: removed.count > 0 };
  });
}

const countSchema = z.object({
  variantId: idSchema,
  /** null = not counted (remove the count) */
  countedQty: z.number().int().min(0).max(1_000_000).nullable(),
});

/** Type the counted quantity of an accessory (replaces the count; remembers the system quantity now). */
export async function setStocktakeCount(ctx: ServiceContext, id: string, input: unknown): Promise<{ countedQty: number | null }> {
  assertCan(ctx, "inventory.count");
  const data = parseInput(countSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const st = await lockStocktake(tx, id, "share");
    assertCounting(st);
    assertWorksAt(ctx, st.outletId, "this outlet");
    if (data.countedQty === null) {
      await tx.stocktakeCount.deleteMany({ where: { stocktakeId: st.id, variantId: data.variantId } });
      return { countedQty: null };
    }
    const variant = await tx.productVariant.findUnique({ where: { id: data.variantId }, include: { product: true } });
    if (!variant) throw new NotFoundError("Product not found");
    if (variant.product.type !== "NON_SERIALIZED") throw new ValidationError("Phones and other IMEI items are counted by scanning each one");
    if (!inStocktakeScope(st, variant.product)) throw new ValidationError(`${variantLabel(variant.product.name, variant)} is not part of this count`);
    const systemQty = await currentLevel(tx, st.outletId, variant.id);
    await tx.stocktakeCount.upsert({
      where: { stocktakeId_variantId: { stocktakeId: st.id, variantId: variant.id } },
      create: { stocktakeId: st.id, variantId: variant.id, countedQty: data.countedQty, systemQty, countedById: ctx.userId },
      update: { countedQty: data.countedQty, systemQty, countedById: ctx.userId },
    });
    return { countedQty: data.countedQty };
  });
}

// ───────────── what the count found (also used by the review screen) ─────────────

export type ExpectedUnit = {
  stockUnitId: string;
  identifier: string;
  variantId: string;
  label: string;
  status: UnitStatus;
  statusNote: string | null;
  costCents: number;
};

/** Units that should be at the outlet and are part of this count (now). */
export async function expectedStocktakeUnits(tx: TenantTx, st: StocktakeScope): Promise<ExpectedUnit[]> {
  if (!st.countSerialized) return [];
  const units = await tx.stockUnit.findMany({
    where: { outletId: st.outletId, status: { in: [...STOCKTAKE_EXPECTED_STATUSES] } },
    include: { variant: { include: { product: true } } },
  });
  return units
    .filter((u) => inStocktakeScope(st, u.variant.product))
    .map((u) => ({
      stockUnitId: u.id,
      identifier: u.imei ?? u.serialNumber ?? u.id,
      variantId: u.variantId,
      label: variantLabel(u.variant.product.name, u.variant),
      status: u.status as UnitStatus,
      statusNote: u.statusNote,
      costCents: u.costCents,
    }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.identifier.localeCompare(b.identifier));
}

export type QuantityLine = {
  variantId: string;
  label: string;
  sku: string;
  costCents: number;
  /** In the system now */
  systemQtyNow: number;
  /** null = not counted yet */
  countedQty: number | null;
  /** System quantity when it was counted */
  systemQtyAtCount: number | null;
};

/** Accessories in this count: everything in stock at the outlet (in scope) plus whatever was counted. */
export async function stocktakeQuantityLines(tx: TenantTx, st: StocktakeScope): Promise<QuantityLine[]> {
  if (!st.countQuantity) return [];
  const [levels, counts] = await Promise.all([
    tx.stockLevel.findMany({ where: { outletId: st.outletId }, include: { variant: { include: { product: true } } } }),
    tx.stocktakeCount.findMany({ where: { stocktakeId: st.id }, include: { variant: { include: { product: true } } } }),
  ]);
  const lines = new Map<string, QuantityLine>();
  for (const l of levels) {
    if (l.variant.product.type !== "NON_SERIALIZED" || l.quantity <= 0 || !inStocktakeScope(st, l.variant.product)) continue;
    lines.set(l.variantId, {
      variantId: l.variantId,
      label: variantLabel(l.variant.product.name, l.variant),
      sku: l.variant.sku,
      costCents: l.variant.costCents,
      systemQtyNow: l.quantity,
      countedQty: null,
      systemQtyAtCount: null,
    });
  }
  for (const c of counts) {
    const line = lines.get(c.variantId) ?? {
      variantId: c.variantId,
      label: variantLabel(c.variant.product.name, c.variant),
      sku: c.variant.sku,
      costCents: c.variant.costCents,
      systemQtyNow: levels.find((l) => l.variantId === c.variantId)?.quantity ?? 0,
      countedQty: null,
      systemQtyAtCount: null,
    };
    line.countedQty = c.countedQty;
    line.systemQtyAtCount = c.systemQty;
    lines.set(c.variantId, line);
  }
  return [...lines.values()].sort((a, b) => a.label.localeCompare(b.label));
}

// ───────────── complete / cancel ─────────────

const completeSchema = z.object({
  /** Units not found: what to do (default: leave as it is) */
  missing: z
    .array(z.object({ stockUnitId: idSchema, action: z.enum(["KEEP", "HOLD", "WRITE_OFF"]) }))
    .max(10000)
    .default([]),
  /** Scanned but not expected: add (not in the system: model + cost) / back in stock (written off) */
  extras: z
    .array(
      z.object({
        identifier: z.string().min(1).max(40),
        action: z.enum(["NONE", "ADD", "ADD_BACK"]),
        variantId: idSchema.optional().nullable(),
        costCents: centsSchema.optional().nullable(),
      }),
    )
    .max(10000)
    .default([]),
  /** Accessories in stock that were not counted: count them as 0 (remove them) */
  uncountedAsZero: z.boolean().default(false),
  note: optionalText(300),
});

/** Manager completes the count: every difference becomes part of one stock adjustment. */
export async function completeStocktake(
  ctx: ServiceContext,
  id: string,
  input: unknown,
): Promise<{ number: string; adjustmentNumber: string | null; summary: StocktakeSummary }> {
  assertCan(ctx, "inventory.adjust");
  const data = parseInput(completeSchema, input);
  return ctx.db.$transaction(
    async (tx) => {
      const st = await lockStocktake(tx, id, "update");
      assertCounting(st);
      assertWorksAt(ctx, st.outletId, "this outlet");
      const note = `Stocktake ${st.number}`;

      const [expected, scans, quantityLines] = await Promise.all([
        expectedStocktakeUnits(tx, st),
        tx.stocktakeScan.findMany({
          where: { stocktakeId: st.id },
          include: { stockUnit: { include: { variant: { include: { product: true } }, outlet: true } } },
          orderBy: { createdAt: "asc" },
        }),
        stocktakeQuantityLines(tx, st),
      ]);
      const scannedUnitIds = new Set(scans.map((s) => s.stockUnitId).filter((x): x is string => Boolean(x)));
      const missing = expected.filter((u) => !scannedUnitIds.has(u.stockUnitId));

      // decisions
      const missingDecision = new Map<string, MissingAction>();
      for (const d of data.missing) missingDecision.set(d.stockUnitId, d.action);
      for (const unitId of missingDecision.keys()) {
        if (!missing.some((m) => m.stockUnitId === unitId)) throw new ConflictError("A phone in your list was scanned or changed meanwhile — refresh and check again");
      }
      const extraDecision = new Map(data.extras.map((d) => [normalizeIdentifier(d.identifier), d]));

      let adjustment: (DocumentRef & { id: string; number: string }) | null = null;
      const ref = async () => {
        if (!adjustment) adjustment = await createAdjustmentDocument(tx, { outletId: st.outletId, reason: "STOCK_COUNT", note, userId: ctx.userId });
        return adjustment;
      };
      const summary: StocktakeSummary = {
        expectedUnits: expected.length,
        countedUnits: expected.length - missing.length,
        missingUnits: missing.length,
        writtenOff: 0,
        putOnHold: 0,
        extraUnits: 0,
        addedUnits: 0,
        quantityCounted: quantityLines.filter((l) => l.countedQty !== null).length,
        quantityAdjusted: 0,
        valueOutCents: 0,
        valueInCents: 0,
      };
      const lines: {
        kind: "MISSING" | "EXTRA" | "QUANTITY";
        stockUnitId?: string | null;
        identifier?: string | null;
        variantId?: string | null;
        description: string;
        detail?: string | null;
        systemQty?: number | null;
        countedQty?: number | null;
        action: string;
        valueCents: number;
      }[] = [];

      // 1. units not found
      for (const unit of missing) {
        const action = missingDecision.get(unit.stockUnitId) ?? "KEEP";
        if (!missingActionsFor(unit.status).includes(action)) {
          throw new ValidationError(
            unit.status === "RESERVED"
              ? `${unit.identifier} is reserved for a customer order — sort out the order first, then count again`
              : `${unit.identifier} is ${UNIT_STATUS_LABELS[unit.status].toLowerCase()} — it cannot be ${action === "HOLD" ? "put on hold" : "changed"} here`,
          );
        }
        let done = "KEPT";
        let valueCents = 0;
        if (action === "WRITE_OFF") {
          await changeUnitStatus(tx, { stockUnitId: unit.stockUnitId, action: "WRITE_OFF", statusNote: `Missing · ${st.number}`, ref: await ref(), userId: ctx.userId, note: `Not found in ${note}` });
          done = "WRITTEN_OFF";
          valueCents = -unit.costCents;
          summary.writtenOff += 1;
          summary.valueOutCents += unit.costCents;
        } else if (action === "HOLD") {
          await setUnitStatus(tx, {
            stockUnitId: unit.stockUnitId,
            to: "ON_HOLD",
            from: ["IN_STOCK"],
            statusNote: `Missing · ${st.number}`,
            ref: await ref(),
            userId: ctx.userId,
            note: `Not found in ${note}`,
          });
          done = "ON_HOLD";
          summary.putOnHold += 1;
        }
        lines.push({
          kind: "MISSING",
          stockUnitId: unit.stockUnitId,
          identifier: unit.identifier,
          variantId: unit.variantId,
          description: unit.label,
          detail: `${UNIT_STATUS_LABELS[unit.status]}${unit.statusNote ? ` (${unit.statusNote})` : ""}`,
          action: done,
          valueCents,
        });
      }

      // 2. scanned, but not expected here (classified again now: a transfer may have been received meanwhile)
      for (const scan of scans) {
        const unit = scan.stockUnit;
        const result: StocktakeScanClass = unit
          ? classifyStocktakeScan({ status: unit.status as UnitStatus, outletId: unit.outletId, inScope: inStocktakeScope(st, unit.variant.product) }, st.outletId)
          : "NOT_IN_SYSTEM";
        if (!isStocktakeExtra(result)) continue;
        summary.extraUnits += 1;
        const decision = extraDecision.get(scan.identifier);
        const action: ExtraAction = decision?.action ?? "NONE";
        if (!extraActionsFor(result).includes(action)) {
          throw new ValidationError(`${scan.identifier}: ${STOCKTAKE_SCAN_LABELS[result].toLowerCase()} — it cannot be added to stock here`);
        }
        let done = "NONE";
        let valueCents = 0;
        let description = unit ? variantLabel(unit.variant.product.name, unit.variant) : "Unknown model";
        let variantId = unit?.variantId ?? null;
        if (action === "ADD") {
          if (!decision?.variantId) throw new ValidationError(`${scan.identifier}: choose its model to add it to stock`);
          if (decision.costCents === null || decision.costCents === undefined) throw new ValidationError(`${scan.identifier}: enter its cost`);
          const variant = await tx.productVariant.findUnique({ where: { id: decision.variantId }, include: { product: true } });
          if (!variant || variant.product.type !== "SERIALIZED") throw new ValidationError(`${scan.identifier}: choose a phone / IMEI model`);
          const parsed = parseIdentifierToken(scan.identifier)[0];
          await receiveStock(tx, {
            outletId: st.outletId,
            variantId: variant.id,
            quantity: 1,
            unitCostCents: decision.costCents,
            units: [{ imei: parsed?.imei ?? null, serialNumber: parsed?.serialNumber ?? null }],
            movementType: "ADJUSTMENT_IN",
            ref: await ref(),
            userId: ctx.userId,
            note: `Found in ${note}`,
          });
          done = "ADDED";
          valueCents = decision.costCents;
          description = variantLabel(variant.product.name, variant);
          variantId = variant.id;
        } else if (action === "ADD_BACK" && unit) {
          await receiveStock(tx, {
            outletId: st.outletId,
            variantId: unit.variantId,
            quantity: 1,
            unitCostCents: unit.costCents,
            units: [{ imei: unit.imei, serialNumber: unit.serialNumber, imei2: unit.imei2, grade: unit.grade, batteryHealth: unit.batteryHealth, priceCents: unit.priceCents }],
            movementType: "ADJUSTMENT_IN",
            ref: await ref(),
            userId: ctx.userId,
            note: `Found in ${note}`,
          });
          done = "ADDED_BACK";
          valueCents = unit.costCents;
        }
        if (valueCents > 0) {
          summary.addedUnits += 1;
          summary.valueInCents += valueCents;
        }
        lines.push({
          kind: "EXTRA",
          stockUnitId: unit?.id ?? null,
          identifier: scan.identifier,
          variantId,
          description,
          detail: unit
            ? `${STOCKTAKE_SCAN_LABELS[result]}${result === "OTHER_OUTLET" ? ` (${unit.outlet.code} · ${UNIT_STATUS_LABELS[unit.status as UnitStatus]})` : ""}`
            : STOCKTAKE_SCAN_LABELS.NOT_IN_SYSTEM,
          action: done,
          valueCents,
        });
      }

      // 3. accessories: counted − system (at the time of counting), applied to the stock now
      for (const line of quantityLines) {
        const counted = line.countedQty ?? (data.uncountedAsZero && line.systemQtyNow > 0 ? 0 : null);
        if (counted === null) continue;
        const systemQty = line.countedQty !== null ? (line.systemQtyAtCount ?? 0) : line.systemQtyNow;
        const difference = counted - systemQty;
        if (difference === 0) continue;
        let applied = difference;
        if (difference > 0) {
          await receiveStock(tx, {
            outletId: st.outletId,
            variantId: line.variantId,
            quantity: difference,
            unitCostCents: line.costCents,
            movementType: "ADJUSTMENT_IN",
            ref: await ref(),
            userId: ctx.userId,
            note: `Counted ${counted}, system ${systemQty} · ${note}`,
          });
        } else {
          // sold meanwhile: never take out more than there is now
          const take = Math.min(-difference, await currentLevel(tx, st.outletId, line.variantId));
          applied = -take;
          if (take > 0) {
            await issueStock(tx, {
              outletId: st.outletId,
              variantId: line.variantId,
              quantity: take,
              movementType: "ADJUSTMENT_OUT",
              unitStatus: "WRITTEN_OFF",
              ref: await ref(),
              userId: ctx.userId,
              note: `Counted ${counted}, system ${systemQty} · ${note}`,
            });
          }
        }
        const valueCents = applied * line.costCents;
        if (applied !== 0) summary.quantityAdjusted += 1;
        if (valueCents > 0) summary.valueInCents += valueCents;
        else summary.valueOutCents += -valueCents;
        lines.push({
          kind: "QUANTITY",
          variantId: line.variantId,
          description: `${line.label} (${line.sku})`,
          detail: line.countedQty === null ? "Not counted — counted as 0" : null,
          systemQty,
          countedQty: counted,
          action: applied === 0 ? "NONE" : "ADJUSTED",
          valueCents,
        });
      }

      if (lines.length > 0) {
        await tx.stocktakeLine.createMany({ data: lines.map((l) => ({ ...l, stocktakeId: st.id })) });
      }
      const adj = adjustment as (DocumentRef & { id: string; number: string }) | null;
      const closingNote = emptyToNull(data.note);
      await tx.stocktake.update({
        where: { id: st.id },
        data: {
          status: "COMPLETED",
          countingOutletId: null,
          closedById: ctx.userId,
          closedAt: new Date(),
          closingNote,
          adjustmentId: adj?.id ?? null,
          summary,
        },
      });
      if (adj && closingNote) {
        await tx.stockAdjustment.update({ where: { id: adj.id }, data: { note: `${note} · ${closingNote}`.slice(0, 500) } });
      }
      return { number: st.number, adjustmentNumber: adj?.number ?? null, summary };
    },
    { timeout: 120000, maxWait: 10000 },
  );
}

const cancelSchema = z.object({ reason: optionalText(300) });

/** Stop a count without changing any stock (the scans are kept for the record). */
export async function cancelStocktake(ctx: ServiceContext, id: string, input: unknown): Promise<{ number: string }> {
  const data = parseInput(cancelSchema, input ?? {});
  return ctx.db.$transaction(async (tx) => {
    const st = await lockStocktake(tx, id, "update");
    assertCounting(st);
    assertWorksAt(ctx, st.outletId, "this outlet");
    // the person who started it may cancel it; otherwise a manager
    const created = await tx.stocktake.findUnique({ where: { id: st.id }, select: { createdById: true } });
    if (created?.createdById !== ctx.userId && !can(ctx.access, "inventory.adjust")) {
      throw new ForbiddenError("Only a manager or the person who started this count can cancel it");
    }
    await tx.stocktake.update({
      where: { id: st.id },
      data: { status: "CANCELLED", countingOutletId: null, closedById: ctx.userId, closedAt: new Date(), closingNote: emptyToNull(data.reason) },
    });
    return { number: st.number };
  });
}

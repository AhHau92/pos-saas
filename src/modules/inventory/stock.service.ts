/**
 * Inventory write operations. THE ONLY place that changes StockLevel, StockUnit,
 * StockUnitEvent and InventoryMovement (see docs/03-inventory-states.md).
 *
 * Every function takes a transaction client `tx` so that the calling module's document
 * (sale, goods receipt, transfer, refund, adjustment) and the stock change commit together.
 */
import type { TenantTx } from "@/lib/db/tenant";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { setVariantCost, variantLabel, type ProductTypeValue } from "@/modules/products";
import { isValidImei, isValidSerial, normalizeGrade, normalizeIdentifier, parseBatteryHealth } from "./imei";
import { deliveryStillInStock } from "./costing";
import { canBeReacquired, canTransition, COST_CHANGEABLE, isSellable, UNIT_STATUS_LABELS, type UnitStatus } from "./unit-state";

export type DocumentRef = {
  refType: "GOODS_RECEIPT" | "SALE" | "REFUND" | "TRANSFER" | "ADJUSTMENT" | "TRADE_IN" | "RESERVATION" | "REPAIR" | "SUPPLIER_RETURN";
  refId: string;
  refNo: string;
};

type MovementTypeValue =
  | "PURCHASE_RECEIPT"
  | "SALE"
  | "SALE_RETURN"
  | "TRANSFER_OUT"
  | "TRANSFER_IN"
  | "TRANSFER_RETURN"
  | "TRADE_IN"
  | "ADJUSTMENT_IN"
  | "ADJUSTMENT_OUT"
  | "HOLD"
  | "RELEASE"
  | "REPAIR_PART"
  | "REPAIR_PART_RETURN"
  | "SUPPLIER_RETURN"
  | "SUPPLIER_RETURN_CANCEL"
  | "SUPPLIER_REPLACEMENT"
  | "SKU_CHANGE"
  /** Cost of an IMEI unit corrected: quantity 0, unitCostCents = the new cost */
  | "COST_CHANGE";

export type IncomingUnit = {
  imei?: string | null;
  imei2?: string | null;
  serialNumber?: string | null;
  grade?: string | null;
  batteryHealth?: number | null;
  priceCents?: number | null;
  notes?: string | null;
};

type VariantInfo = {
  id: string;
  sku: string;
  label: string;
  type: ProductTypeValue;
  costCents: number;
};

type UnitRow = {
  id: string;
  variantId: string;
  outletId: string;
  status: UnitStatus;
  imei: string | null;
  serialNumber: string | null;
  costCents: number;
};

// ───────────────────────── primitives ─────────────────────────

async function loadVariant(tx: TenantTx, variantId: string): Promise<VariantInfo> {
  const v = await tx.productVariant.findUnique({ where: { id: variantId }, include: { product: true } });
  if (!v) throw new NotFoundError("Product variant not found");
  return { id: v.id, sku: v.sku, label: variantLabel(v.product.name, v), type: v.product.type, costCents: v.costCents };
}

async function loadUnit(tx: TenantTx, stockUnitId: string): Promise<UnitRow> {
  const u = await tx.stockUnit.findUnique({ where: { id: stockUnitId } });
  if (!u) throw new NotFoundError("IMEI / serial unit not found");
  return {
    id: u.id,
    variantId: u.variantId,
    outletId: u.outletId,
    status: u.status,
    imei: u.imei,
    serialNumber: u.serialNumber,
    costCents: u.costCents,
  };
}

function unitName(unit: { imei: string | null; serialNumber: string | null }): string {
  return unit.imei ? `IMEI ${unit.imei}` : unit.serialNumber ? `S/N ${unit.serialNumber}` : "Unit";
}

async function increaseLevel(tx: TenantTx, outletId: string, variantId: string, quantity: number): Promise<number> {
  await tx.stockLevel.createMany({ data: [{ outletId, variantId, quantity: 0 }], skipDuplicates: true });
  const level = await tx.stockLevel.update({
    where: { outletId_variantId: { outletId, variantId } },
    data: { quantity: { increment: quantity } },
  });
  return level.quantity;
}

/** Conditional decrement: fails instead of going negative. The row stays locked until commit. */
async function decreaseLevel(
  tx: TenantTx,
  outletId: string,
  variantId: string,
  quantity: number,
  label: string,
): Promise<number> {
  const result = await tx.stockLevel.updateMany({
    where: { outletId, variantId, quantity: { gte: quantity } },
    data: { quantity: { decrement: quantity } },
  });
  if (result.count !== 1) {
    const level = await tx.stockLevel.findUnique({ where: { outletId_variantId: { outletId, variantId } } });
    throw new ConflictError(`Not enough stock for ${label} (available: ${level?.quantity ?? 0}, needed: ${quantity})`);
  }
  const level = await tx.stockLevel.findUnique({ where: { outletId_variantId: { outletId, variantId } } });
  return level?.quantity ?? 0;
}

async function recordMovement(
  tx: TenantTx,
  movement: {
    outletId: string;
    variantId: string;
    stockUnitId?: string | null;
    type: MovementTypeValue;
    quantity: number;
    balanceAfter: number;
    unitCostCents: number;
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<void> {
  await tx.inventoryMovement.create({
    data: {
      outletId: movement.outletId,
      variantId: movement.variantId,
      stockUnitId: movement.stockUnitId ?? null,
      type: movement.type,
      quantity: movement.quantity,
      balanceAfter: movement.balanceAfter,
      unitCostCents: movement.unitCostCents,
      refType: movement.ref.refType,
      refId: movement.ref.refId,
      refNo: movement.ref.refNo,
      note: movement.note ?? null,
      userId: movement.userId,
    },
  });
}

type UnitChanges = {
  variantId?: string;
  costCents?: number;
  priceCents?: number | null;
  grade?: string | null;
  batteryHealth?: number | null;
  notes?: string | null;
  imei2?: string | null;
  goodsReceiptItemId?: string | null;
  statusNote?: string | null;
};

/**
 * Moves a unit to a new status using compare-and-set on (status, outlet), and writes the event.
 * Throws ConflictError if someone else changed the unit in the meantime.
 */
async function transitionUnit(
  tx: TenantTx,
  args: {
    unit: UnitRow;
    to: UnitStatus;
    newOutletId?: string;
    changes?: UnitChanges;
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<UnitRow> {
  const { unit, to } = args;
  if (!canTransition(unit.status, to)) {
    throw new ConflictError(
      `${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status]} and cannot become ${UNIT_STATUS_LABELS[to]}`,
    );
  }
  const outletId = args.newOutletId ?? unit.outletId;
  const result = await tx.stockUnit.updateMany({
    where: { id: unit.id, status: unit.status, outletId: unit.outletId },
    data: { ...args.changes, status: to, outletId },
  });
  if (result.count !== 1) {
    throw new ConflictError(`${unitName(unit)} was just changed by someone else. Please refresh and try again.`);
  }
  await tx.stockUnitEvent.create({
    data: {
      stockUnitId: unit.id,
      fromStatus: unit.status,
      toStatus: to,
      outletId,
      refType: args.ref.refType,
      refId: args.ref.refId,
      refNo: args.ref.refNo,
      note: args.note ?? null,
      userId: args.userId,
    },
  });
  return { ...unit, status: to, outletId, variantId: args.changes?.variantId ?? unit.variantId };
}

function normalizeIncomingUnit(raw: IncomingUnit, index: number) {
  const imei = raw.imei ? normalizeIdentifier(raw.imei) : null;
  const imei2 = raw.imei2 ? normalizeIdentifier(raw.imei2) : null;
  const serialNumber = raw.serialNumber ? normalizeIdentifier(raw.serialNumber) : null;
  if (!imei && !serialNumber) throw new ValidationError(`Unit ${index + 1}: IMEI or serial number is required`);
  if (imei && !isValidImei(imei)) throw new ValidationError(`Unit ${index + 1}: ${imei} is not a valid IMEI`);
  if (imei2 && !isValidImei(imei2)) throw new ValidationError(`Unit ${index + 1}: IMEI 2 ${imei2} is not valid`);
  if (serialNumber && !isValidSerial(serialNumber)) {
    throw new ValidationError(`Unit ${index + 1}: ${serialNumber} is not a valid serial number`);
  }
  let grade: string | null;
  let batteryHealth: number | null;
  try {
    grade = normalizeGrade(raw.grade);
    batteryHealth = parseBatteryHealth(raw.batteryHealth);
  } catch (error) {
    throw new ValidationError(`${imei ?? serialNumber}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {
    imei,
    imei2,
    serialNumber,
    grade,
    batteryHealth,
    priceCents: raw.priceCents ?? null,
    notes: raw.notes?.trim() ? raw.notes.trim() : null,
  };
}

// ───────────────────────── public operations ─────────────────────────

/**
 * Stock coming IN from a supplier (goods receipt) or a manual "stock in" adjustment.
 * Serialized: one unit per IMEI/serial. A unit that was SOLD / WRITTEN_OFF before is re-activated
 * (same record → full lifecycle history). Quantity items update the moving-average cost.
 */
export async function receiveStock(
  tx: TenantTx,
  input: {
    outletId: string;
    variantId: string;
    quantity: number;
    unitCostCents: number;
    units?: IncomingUnit[];
    goodsReceiptItemId?: string | null;
    movementType: "PURCHASE_RECEIPT" | "ADJUSTMENT_IN" | "TRADE_IN" | "SUPPLIER_REPLACEMENT";
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<{ stockUnitIds: string[] }> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new ValidationError("Quantity must be at least 1");
  const variant = await loadVariant(tx, input.variantId);
  if (variant.type === "SERVICE") throw new ValidationError(`${variant.label} is a service and has no stock`);

  if (variant.type === "NON_SERIALIZED") {
    if (input.units && input.units.length > 0) throw new ValidationError(`${variant.label} is not tracked by IMEI`);
    const totals = await tx.stockLevel.aggregate({ where: { variantId: variant.id }, _sum: { quantity: true } });
    const onHand = Math.max(0, Number(totals._sum?.quantity ?? 0));
    const averageCost =
      onHand > 0
        ? Math.round((onHand * variant.costCents + input.quantity * input.unitCostCents) / (onHand + input.quantity))
        : input.unitCostCents;
    await setVariantCost(tx, variant.id, averageCost);
    const balanceAfter = await increaseLevel(tx, input.outletId, variant.id, input.quantity);
    await recordMovement(tx, {
      outletId: input.outletId,
      variantId: variant.id,
      type: input.movementType,
      quantity: input.quantity,
      balanceAfter,
      unitCostCents: input.unitCostCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note,
    });
    return { stockUnitIds: [] };
  }

  // SERIALIZED
  const units = (input.units ?? []).map(normalizeIncomingUnit);
  if (units.length !== input.quantity) {
    throw new ValidationError(`${variant.label}: scan ${input.quantity} IMEI/serial number(s) (got ${units.length})`);
  }
  const seen = new Set<string>();
  for (const u of units) {
    for (const key of [u.imei, u.serialNumber]) {
      if (!key) continue;
      if (seen.has(key)) throw new ValidationError(`${key} appears twice`);
      seen.add(key);
    }
  }

  const stockUnitIds: string[] = [];
  for (const u of units) {
    const identifiers = [u.imei ? { imei: u.imei } : null, u.serialNumber ? { serialNumber: u.serialNumber } : null].filter(
      (x): x is { imei: string } | { serialNumber: string } => x !== null,
    );
    const existing = await tx.stockUnit.findFirst({ where: { OR: identifiers } });
    const unitData = {
      variantId: variant.id,
      costCents: input.unitCostCents,
      priceCents: u.priceCents,
      grade: u.grade,
      batteryHealth: u.batteryHealth,
      notes: u.notes,
      imei2: u.imei2,
      goodsReceiptItemId: input.goodsReceiptItemId ?? null,
    };
    if (existing) {
      if (!canBeReacquired(existing.status)) {
        throw new ConflictError(
          `${unitName(existing)} is already in the system (${UNIT_STATUS_LABELS[existing.status]})`,
        );
      }
      const unit = await transitionUnit(tx, {
        unit: {
          id: existing.id,
          variantId: existing.variantId,
          outletId: existing.outletId,
          status: existing.status,
          imei: existing.imei,
          serialNumber: existing.serialNumber,
          costCents: existing.costCents,
        },
        to: "IN_STOCK",
        newOutletId: input.outletId,
        changes: unitData,
        ref: input.ref,
        userId: input.userId,
        note: "Re-acquired",
      });
      stockUnitIds.push(unit.id);
    } else {
      const created = await tx.stockUnit.create({
        data: {
          ...unitData,
          outletId: input.outletId,
          status: "IN_STOCK",
          imei: u.imei,
          serialNumber: u.serialNumber,
        },
      });
      await tx.stockUnitEvent.create({
        data: {
          stockUnitId: created.id,
          fromStatus: null,
          toStatus: "IN_STOCK",
          outletId: input.outletId,
          refType: input.ref.refType,
          refId: input.ref.refId,
          refNo: input.ref.refNo,
          note: input.note ?? null,
          userId: input.userId,
        },
      });
      stockUnitIds.push(created.id);
    }
  }

  const balanceAfter = await increaseLevel(tx, input.outletId, variant.id, units.length);
  for (let i = 0; i < stockUnitIds.length; i++) {
    await recordMovement(tx, {
      outletId: input.outletId,
      variantId: variant.id,
      stockUnitId: stockUnitIds[i],
      type: input.movementType,
      quantity: 1,
      balanceAfter: balanceAfter - stockUnitIds.length + i + 1,
      unitCostCents: input.unitCostCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note,
    });
  }
  return { stockUnitIds };
}

export type IssuedStock = {
  /** Cost of ONE unit (for margin reports) */
  unitCostCents: number;
  imei: string | null;
  serialNumber: string | null;
  label: string;
  sku: string;
};

/**
 * Stock going OUT of an outlet: sale, transfer dispatch, or "stock out" adjustment.
 * Services pass through without touching stock.
 */
export async function issueStock(
  tx: TenantTx,
  input: {
    outletId: string;
    variantId: string;
    quantity: number;
    stockUnitId?: string | null;
    movementType: "SALE" | "TRANSFER_OUT" | "ADJUSTMENT_OUT" | "REPAIR_PART";
    /** New status of a serialized unit */
    unitStatus: "SOLD" | "IN_TRANSIT" | "DEFECTIVE" | "WRITTEN_OFF";
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<IssuedStock> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new ValidationError("Quantity must be at least 1");
  const variant = await loadVariant(tx, input.variantId);
  const base = { label: variant.label, sku: variant.sku };

  if (variant.type === "SERVICE") {
    if (input.movementType !== "SALE") throw new ValidationError(`${variant.label} is a service and has no stock`);
    return { ...base, unitCostCents: 0, imei: null, serialNumber: null };
  }

  if (variant.type === "NON_SERIALIZED") {
    if (input.stockUnitId) throw new ValidationError(`${variant.label} is not tracked by IMEI`);
    const balanceAfter = await decreaseLevel(tx, input.outletId, variant.id, input.quantity, variant.label);
    await recordMovement(tx, {
      outletId: input.outletId,
      variantId: variant.id,
      type: input.movementType,
      quantity: -input.quantity,
      balanceAfter,
      unitCostCents: variant.costCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note,
    });
    return { ...base, unitCostCents: variant.costCents, imei: null, serialNumber: null };
  }

  // SERIALIZED
  if (!input.stockUnitId) throw new ValidationError(`${variant.label}: choose the IMEI / serial number`);
  if (input.quantity !== 1) throw new ValidationError(`${variant.label}: one line per IMEI`);
  const unit = await loadUnit(tx, input.stockUnitId);
  if (unit.variantId !== variant.id) throw new ValidationError(`${unitName(unit)} is not a ${variant.label}`);
  if (unit.status !== "IN_STOCK") {
    throw new ConflictError(`${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status]}, not available`);
  }
  if (unit.outletId !== input.outletId) throw new ConflictError(`${unitName(unit)} is at another outlet`);

  await transitionUnit(tx, { unit, to: input.unitStatus, ref: input.ref, userId: input.userId, note: input.note });
  const balanceAfter = await decreaseLevel(tx, input.outletId, variant.id, 1, variant.label);
  await recordMovement(tx, {
    outletId: input.outletId,
    variantId: variant.id,
    stockUnitId: unit.id,
    type: input.movementType,
    quantity: -1,
    balanceAfter,
    unitCostCents: unit.costCents,
    ref: input.ref,
    userId: input.userId,
    note: input.note,
  });
  return { ...base, unitCostCents: unit.costCents, imei: unit.imei, serialNumber: unit.serialNumber };
}

/** Goods coming back from a customer (refund). RESTOCK = sellable again; DEFECTIVE = not sellable. */
export async function returnStock(
  tx: TenantTx,
  input: {
    outletId: string;
    variantId: string;
    quantity: number;
    stockUnitId?: string | null;
    disposition: "RESTOCK" | "DEFECTIVE";
    unitCostCents: number;
    ref: DocumentRef;
    userId: string;
    note?: string | null;
    /** Quantity items: SALE_RETURN (refund, default) or REPAIR_PART_RETURN (part not used in a repair) */
    movementType?: "SALE_RETURN" | "REPAIR_PART_RETURN";
  },
): Promise<void> {
  const variant = await loadVariant(tx, input.variantId);
  if (variant.type === "SERVICE") return;

  if (variant.type === "NON_SERIALIZED") {
    if (input.disposition === "DEFECTIVE") return; // faulty accessories are not put back into stock
    const balanceAfter = await increaseLevel(tx, input.outletId, variant.id, input.quantity);
    await recordMovement(tx, {
      outletId: input.outletId,
      variantId: variant.id,
      type: input.movementType ?? "SALE_RETURN",
      quantity: input.quantity,
      balanceAfter,
      unitCostCents: input.unitCostCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note,
    });
    return;
  }

  if (!input.stockUnitId) throw new ValidationError(`${variant.label}: missing IMEI unit`);
  const unit = await loadUnit(tx, input.stockUnitId);
  if (unit.status !== "SOLD") {
    throw new ConflictError(`${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status]}, it cannot be returned`);
  }
  if (input.disposition === "DEFECTIVE") {
    await transitionUnit(tx, {
      unit,
      to: "DEFECTIVE",
      newOutletId: input.outletId,
      ref: input.ref,
      userId: input.userId,
      note: input.note ?? "Returned faulty",
    });
    return;
  }
  await transitionUnit(tx, {
    unit,
    to: "IN_STOCK",
    newOutletId: input.outletId,
    ref: input.ref,
    userId: input.userId,
    note: input.note ?? "Returned by customer",
  });
  const balanceAfter = await increaseLevel(tx, input.outletId, variant.id, 1);
  await recordMovement(tx, {
    outletId: input.outletId,
    variantId: variant.id,
    stockUnitId: unit.id,
    type: "SALE_RETURN",
    quantity: 1,
    balanceAfter,
    unitCostCents: unit.costCents,
    ref: input.ref,
    userId: input.userId,
    note: input.note,
  });
}

async function loadTransitUnit(tx: TenantTx, variant: VariantInfo, stockUnitId: string | null | undefined): Promise<UnitRow> {
  if (!stockUnitId) throw new ValidationError(`${variant.label}: missing IMEI unit`);
  const unit = await loadUnit(tx, stockUnitId);
  if (unit.status !== "IN_TRANSIT") {
    throw new ConflictError(`${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status]}, not in transit`);
  }
  return unit;
}

/** Destination outlet confirms (part of) a transfer: IN_TRANSIT → IN_STOCK at the destination. */
export async function receiveTransferredStock(
  tx: TenantTx,
  input: {
    toOutletId: string;
    variantId: string;
    quantity: number;
    stockUnitId?: string | null;
    unitCostCents: number;
    ref: DocumentRef;
    userId: string;
  },
): Promise<void> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new ValidationError("Quantity must be at least 1");
  const variant = await loadVariant(tx, input.variantId);
  if (variant.type === "SERVICE") return;

  if (variant.type === "SERIALIZED") {
    if (input.quantity !== 1) throw new ValidationError(`${variant.label}: one line per IMEI`);
    const unit = await loadTransitUnit(tx, variant, input.stockUnitId);
    await transitionUnit(tx, { unit, to: "IN_STOCK", newOutletId: input.toOutletId, ref: input.ref, userId: input.userId });
  }
  const balanceAfter = await increaseLevel(tx, input.toOutletId, variant.id, input.quantity);
  await recordMovement(tx, {
    outletId: input.toOutletId,
    variantId: variant.id,
    stockUnitId: input.stockUnitId ?? null,
    type: "TRANSFER_IN",
    quantity: input.quantity,
    balanceAfter,
    unitCostCents: input.unitCostCents,
    ref: input.ref,
    userId: input.userId,
  });
}

/**
 * Items of a transfer that never arrived go back into the SENDING outlet's stock
 * (IN_TRANSIT → IN_STOCK there, ledger type TRANSFER_RETURN).
 */
export async function returnTransferredStock(
  tx: TenantTx,
  input: {
    fromOutletId: string;
    variantId: string;
    quantity: number;
    stockUnitId?: string | null;
    unitCostCents: number;
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<void> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new ValidationError("Quantity must be at least 1");
  const variant = await loadVariant(tx, input.variantId);
  if (variant.type === "SERVICE") return;
  const note = input.note ?? "Not received — returned to sender";

  if (variant.type === "SERIALIZED") {
    if (input.quantity !== 1) throw new ValidationError(`${variant.label}: one line per IMEI`);
    const unit = await loadTransitUnit(tx, variant, input.stockUnitId);
    await transitionUnit(tx, { unit, to: "IN_STOCK", newOutletId: input.fromOutletId, ref: input.ref, userId: input.userId, note });
  }
  const balanceAfter = await increaseLevel(tx, input.fromOutletId, variant.id, input.quantity);
  await recordMovement(tx, {
    outletId: input.fromOutletId,
    variantId: variant.id,
    stockUnitId: input.stockUnitId ?? null,
    type: "TRANSFER_RETURN",
    quantity: input.quantity,
    balanceAfter,
    unitCostCents: input.unitCostCents,
    ref: input.ref,
    userId: input.userId,
    note,
  });
}

/**
 * Confirmed lost in transit. The stock already left the sending outlet at dispatch, so no outlet's
 * stock level changes: an IMEI unit becomes WRITTEN_OFF (with history); for quantity items the
 * loss is recorded on the transfer document (StockTransferItem.lostQuantity).
 */
export async function writeOffTransitStock(
  tx: TenantTx,
  input: { variantId: string; stockUnitId?: string | null; ref: DocumentRef; userId: string; note?: string | null },
): Promise<void> {
  const variant = await loadVariant(tx, input.variantId);
  if (variant.type !== "SERIALIZED") return;
  const unit = await loadTransitUnit(tx, variant, input.stockUnitId);
  await transitionUnit(tx, { unit, to: "WRITTEN_OFF", ref: input.ref, userId: input.userId, note: input.note ?? "Lost in transit" });
}

/**
 * Takes a unit off sale or puts it back: IN_STOCK ⇄ RESERVED / IN_REPAIR / ON_HOLD, and moves between
 * not-for-sale statuses (e.g. DEFECTIVE → IN_REPAIR, IN_REPAIR → DEFECTIVE). Leaving or entering IN_STOCK
 * changes the sellable quantity and writes a HOLD (−1) / RELEASE (+1) movement; otherwise only the event.
 * `from` = the statuses the caller expects (compare-and-set protects against concurrent changes).
 */
export async function setUnitStatus(
  tx: TenantTx,
  input: {
    stockUnitId: string;
    to: "IN_STOCK" | "RESERVED" | "IN_REPAIR" | "ON_HOLD" | "DEFECTIVE";
    from: readonly UnitStatus[];
    /** Why it is not for sale (repairer, hold reason, order no.) — cleared when back in stock */
    statusNote?: string | null;
    /** The unit must be at this outlet (e.g. reserving at the current outlet) */
    outletId?: string;
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<{ outletId: string; variantId: string; costCents: number }> {
  const unit = await loadUnit(tx, input.stockUnitId);
  if (!input.from.includes(unit.status)) {
    throw new ConflictError(`${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status].toLowerCase()} — this cannot be done now`);
  }
  if (input.outletId && unit.outletId !== input.outletId) {
    throw new ConflictError(`${unitName(unit)} is at another outlet`);
  }
  const variant = await loadVariant(tx, unit.variantId);
  const wasSellable = isSellable(unit.status);
  const willBeSellable = isSellable(input.to);
  if (wasSellable && !willBeSellable) {
    const balanceAfter = await decreaseLevel(tx, unit.outletId, unit.variantId, 1, variant.label);
    await recordMovement(tx, {
      outletId: unit.outletId,
      variantId: unit.variantId,
      stockUnitId: unit.id,
      type: "HOLD",
      quantity: -1,
      balanceAfter,
      unitCostCents: unit.costCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note ?? `${variant.label} → ${UNIT_STATUS_LABELS[input.to]}`,
    });
  }
  await transitionUnit(tx, {
    unit,
    to: input.to,
    changes: { statusNote: willBeSellable ? null : (input.statusNote?.trim() || null) },
    ref: input.ref,
    userId: input.userId,
    note: input.note,
  });
  if (!wasSellable && willBeSellable) {
    const balanceAfter = await increaseLevel(tx, unit.outletId, unit.variantId, 1);
    await recordMovement(tx, {
      outletId: unit.outletId,
      variantId: unit.variantId,
      stockUnitId: unit.id,
      type: "RELEASE",
      quantity: 1,
      balanceAfter,
      unitCostCents: unit.costCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note ?? `${variant.label} back in stock`,
    });
  }
  return { outletId: unit.outletId, variantId: unit.variantId, costCents: unit.costCents };
}

/**
 * Quantity products (no IMEI): set N aside for a customer order — off sale until released (HOLD −N).
 * Fails when the outlet has fewer than N for sale.
 */
export async function holdStock(
  tx: TenantTx,
  input: { outletId: string; variantId: string; quantity: number; ref: DocumentRef; userId: string; note?: string | null },
): Promise<void> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new ValidationError("Quantity must be at least 1");
  const variant = await loadVariant(tx, input.variantId);
  if (variant.type !== "NON_SERIALIZED") throw new ValidationError(`${variant.label}: only products counted by quantity are held this way`);
  const balanceAfter = await decreaseLevel(tx, input.outletId, variant.id, input.quantity, variant.label);
  await recordMovement(tx, {
    outletId: input.outletId,
    variantId: variant.id,
    type: "HOLD",
    quantity: -input.quantity,
    balanceAfter,
    unitCostCents: variant.costCents,
    ref: input.ref,
    userId: input.userId,
    note: input.note ?? `${variant.label} × ${input.quantity} set aside`,
  });
}

/** Quantity products: put N held items back on sale (RELEASE +N) — order collected, changed or cancelled. */
export async function releaseStock(
  tx: TenantTx,
  input: { outletId: string; variantId: string; quantity: number; ref: DocumentRef; userId: string; note?: string | null },
): Promise<void> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new ValidationError("Quantity must be at least 1");
  const variant = await loadVariant(tx, input.variantId);
  if (variant.type !== "NON_SERIALIZED") throw new ValidationError(`${variant.label}: only products counted by quantity are released this way`);
  const balanceAfter = await increaseLevel(tx, input.outletId, variant.id, input.quantity);
  await recordMovement(tx, {
    outletId: input.outletId,
    variantId: variant.id,
    type: "RELEASE",
    quantity: input.quantity,
    balanceAfter,
    unitCostCents: variant.costCents,
    ref: input.ref,
    userId: input.userId,
    note: input.note ?? `${variant.label} × ${input.quantity} back on sale`,
  });
}

export type UnitAction = "MARK_DEFECTIVE" | "WRITE_OFF" | "RESTORE" | "SEND_TO_REPAIR" | "PUT_ON_HOLD" | "BACK_TO_STOCK";

/** Manual status change of one IMEI unit (adjustments). Returns the outlet the unit belongs to. */
export async function changeUnitStatus(
  tx: TenantTx,
  input: { stockUnitId: string; action: UnitAction; statusNote?: string | null; ref: DocumentRef; userId: string; note?: string | null },
): Promise<void> {
  const unit = await loadUnit(tx, input.stockUnitId);
  const common = { ref: input.ref, userId: input.userId, note: input.note };

  if (unit.status === "RESERVED") {
    throw new ConflictError(`${unitName(unit)} is reserved for a customer order — cancel or complete the order first`);
  }
  if (input.action === "SEND_TO_REPAIR") {
    await setUnitStatus(tx, { stockUnitId: unit.id, to: "IN_REPAIR", from: ["IN_STOCK", "DEFECTIVE"], statusNote: input.statusNote, ...common });
    return;
  }
  if (input.action === "PUT_ON_HOLD") {
    await setUnitStatus(tx, { stockUnitId: unit.id, to: "ON_HOLD", from: ["IN_STOCK"], statusNote: input.statusNote, ...common });
    return;
  }
  if (input.action === "BACK_TO_STOCK") {
    await setUnitStatus(tx, { stockUnitId: unit.id, to: "IN_STOCK", from: ["IN_REPAIR", "ON_HOLD"], ...common });
    return;
  }
  if (input.action === "MARK_DEFECTIVE" && (unit.status === "IN_REPAIR" || unit.status === "ON_HOLD")) {
    // already off sale: status only (e.g. the repairer could not fix it)
    await setUnitStatus(tx, { stockUnitId: unit.id, to: "DEFECTIVE", from: ["IN_REPAIR", "ON_HOLD"], statusNote: input.statusNote, ...common });
    return;
  }
  if (input.action === "WRITE_OFF" && unit.status === "ON_HOLD") {
    // e.g. seized by the Police — already off sale, so no quantity movement
    await transitionUnit(tx, { unit, to: "WRITTEN_OFF", changes: { statusNote: input.statusNote?.trim() || null }, ...common });
    return;
  }
  if (input.action === "MARK_DEFECTIVE" || (input.action === "WRITE_OFF" && unit.status === "IN_STOCK")) {
    await issueStock(tx, {
      outletId: unit.outletId,
      variantId: unit.variantId,
      quantity: 1,
      stockUnitId: unit.id,
      movementType: "ADJUSTMENT_OUT",
      unitStatus: input.action === "MARK_DEFECTIVE" ? "DEFECTIVE" : "WRITTEN_OFF",
      ...common,
    });
    return;
  }
  if (input.action === "WRITE_OFF") {
    if (unit.status !== "DEFECTIVE") {
      // e.g. IN_TRANSIT: settle it on the transfer ("lost"), so the transfer document stays correct
      throw new ConflictError(
        unit.status === "IN_TRANSIT"
          ? `${unitName(unit)} is in transit — mark it as lost on the transfer instead`
          : `${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status]} and cannot be written off`,
      );
    }
    // DEFECTIVE → WRITTEN_OFF: not sellable stock either way, so no quantity movement
    await transitionUnit(tx, { unit, to: "WRITTEN_OFF", ...common });
    return;
  }
  // RESTORE: DEFECTIVE / WRITTEN_OFF → IN_STOCK
  if (unit.status !== "DEFECTIVE" && unit.status !== "WRITTEN_OFF") {
    throw new ConflictError(`${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status]} and cannot be restored`);
  }
  await transitionUnit(tx, { unit, to: "IN_STOCK", changes: { statusNote: null }, ...common });
  const variant = await loadVariant(tx, unit.variantId);
  const balanceAfter = await increaseLevel(tx, unit.outletId, unit.variantId, 1);
  await recordMovement(tx, {
    outletId: unit.outletId,
    variantId: unit.variantId,
    stockUnitId: unit.id,
    type: "ADJUSTMENT_IN",
    quantity: 1,
    balanceAfter,
    unitCostCents: unit.costCents,
    ref: input.ref,
    userId: input.userId,
    note: input.note ?? `${variant.label} restored`,
  });
}

// ───────────────────────── supplier returns ─────────────────────────

export type ReturnedToSupplier = {
  /** Stock value of one piece that left */
  unitCostCents: number;
  /** IMEI units: status and its note before (restored if the supplier rejects the return) */
  statusBefore: UnitStatus | null;
  statusNoteBefore: string | null;
  label: string;
  sku: string;
  imei: string | null;
  serialNumber: string | null;
};

/**
 * Goods sent back to the supplier (purchasing → supplier return).
 * IMEI units: IN_STOCK / ON_HOLD / DEFECTIVE → RETURNED; only an IN_STOCK unit lowers the sellable stock
 * (ON_HOLD / DEFECTIVE were already taken off sale). Quantity items: out of sellable stock, unless `fromStock`
 * is false (a faulty piece that was never put back into stock — nothing to take out).
 */
export async function returnToSupplier(
  tx: TenantTx,
  input: {
    outletId: string;
    variantId: string;
    quantity: number;
    stockUnitId?: string | null;
    fromStock?: boolean;
    /** Shown with the RETURNED status, e.g. "Demo Distributor · SR-2026-00001" */
    statusNote?: string | null;
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<ReturnedToSupplier> {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw new ValidationError("Quantity must be at least 1");
  const variant = await loadVariant(tx, input.variantId);
  const base = { label: variant.label, sku: variant.sku };
  if (variant.type === "SERVICE") throw new ValidationError(`${variant.label} is a service and cannot be returned`);

  if (variant.type === "NON_SERIALIZED") {
    if (input.stockUnitId) throw new ValidationError(`${variant.label} is not tracked by IMEI`);
    if (input.fromStock !== false) {
      const balanceAfter = await decreaseLevel(tx, input.outletId, variant.id, input.quantity, variant.label);
      await recordMovement(tx, {
        outletId: input.outletId,
        variantId: variant.id,
        type: "SUPPLIER_RETURN",
        quantity: -input.quantity,
        balanceAfter,
        unitCostCents: variant.costCents,
        ref: input.ref,
        userId: input.userId,
        note: input.note,
      });
    }
    return { ...base, unitCostCents: variant.costCents, statusBefore: null, statusNoteBefore: null, imei: null, serialNumber: null };
  }

  if (!input.stockUnitId) throw new ValidationError(`${variant.label}: choose the IMEI / serial number`);
  if (input.quantity !== 1) throw new ValidationError(`${variant.label}: one line per IMEI`);
  const unit = await loadUnit(tx, input.stockUnitId);
  if (unit.variantId !== variant.id) throw new ValidationError(`${unitName(unit)} is not a ${variant.label}`);
  if (unit.outletId !== input.outletId) throw new ConflictError(`${unitName(unit)} is at another outlet`);
  if (unit.status !== "IN_STOCK" && unit.status !== "ON_HOLD" && unit.status !== "DEFECTIVE") {
    throw new ConflictError(`${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status].toLowerCase()} — it cannot be sent back`);
  }
  const statusBefore = unit.status;
  const current = await tx.stockUnit.findUnique({ where: { id: unit.id }, select: { statusNote: true } });
  await transitionUnit(tx, {
    unit,
    to: "RETURNED",
    changes: { statusNote: input.statusNote?.trim() || null },
    ref: input.ref,
    userId: input.userId,
    note: input.note,
  });
  if (statusBefore === "IN_STOCK") {
    const balanceAfter = await decreaseLevel(tx, input.outletId, variant.id, 1, variant.label);
    await recordMovement(tx, {
      outletId: input.outletId,
      variantId: variant.id,
      stockUnitId: unit.id,
      type: "SUPPLIER_RETURN",
      quantity: -1,
      balanceAfter,
      unitCostCents: unit.costCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note,
    });
  }
  return {
    ...base,
    unitCostCents: unit.costCents,
    statusBefore,
    statusNoteBefore: statusBefore === "IN_STOCK" ? null : (current?.statusNote ?? null),
    imei: unit.imei,
    serialNumber: unit.serialNumber,
  };
}

/**
 * The supplier rejected the return (or it was made by mistake): the goods come back as they were —
 * an IMEI unit to its status before (IN_STOCK puts it back on sale), quantity items back into stock.
 */
export async function undoReturnToSupplier(
  tx: TenantTx,
  input: {
    outletId: string;
    variantId: string;
    quantity: number;
    stockUnitId?: string | null;
    fromStock: boolean;
    statusBefore: UnitStatus | null;
    /** The note that went with ON_HOLD / DEFECTIVE before (e.g. why it was on hold) */
    statusNoteBefore?: string | null;
    unitCostCents: number;
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<void> {
  const variant = await loadVariant(tx, input.variantId);
  if (variant.type === "SERVICE") return;
  if (variant.type === "NON_SERIALIZED") {
    if (!input.fromStock) return;
    const balanceAfter = await increaseLevel(tx, input.outletId, variant.id, input.quantity);
    await recordMovement(tx, {
      outletId: input.outletId,
      variantId: variant.id,
      type: "SUPPLIER_RETURN_CANCEL",
      quantity: input.quantity,
      balanceAfter,
      unitCostCents: input.unitCostCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note,
    });
    return;
  }
  if (!input.stockUnitId) throw new ValidationError(`${variant.label}: missing IMEI unit`);
  const unit = await loadUnit(tx, input.stockUnitId);
  if (unit.status !== "RETURNED") {
    throw new ConflictError(`${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status].toLowerCase()} now — it cannot be taken back`);
  }
  const to: UnitStatus = input.statusBefore === "ON_HOLD" || input.statusBefore === "DEFECTIVE" ? input.statusBefore : "IN_STOCK";
  await transitionUnit(tx, {
    unit,
    to,
    newOutletId: input.outletId,
    // off-sale units keep their old note (an ON_HOLD unit always has one)
    changes: { statusNote: to === "IN_STOCK" ? null : input.statusNoteBefore || (to === "ON_HOLD" ? "Return rejected by the supplier" : null) },
    ref: input.ref,
    userId: input.userId,
    note: input.note ?? "Return rejected by the supplier",
  });
  if (to === "IN_STOCK") {
    const balanceAfter = await increaseLevel(tx, input.outletId, unit.variantId, 1);
    await recordMovement(tx, {
      outletId: input.outletId,
      variantId: unit.variantId,
      stockUnitId: unit.id,
      type: "SUPPLIER_RETURN_CANCEL",
      quantity: 1,
      balanceAfter,
      unitCostCents: unit.costCents,
      ref: input.ref,
      userId: input.userId,
      note: input.note,
    });
  }
}

// ───────────────────────── model / condition change ─────────────────────────

/**
 * Moves one IMEI unit to another model / condition (SKU) — e.g. a non-activated phone that was activated, or
 * received under the wrong model. The unit keeps its IMEI, history and cost. On sale (IN_STOCK): −1 on the old SKU,
 * +1 on the new one (SKU_CHANGE). Off sale (on hold / defective / in repair): only the unit changes.
 * The unit's own selling price is replaced (null = the new SKU's price).
 */
export async function changeUnitVariant(
  tx: TenantTx,
  input: {
    stockUnitId: string;
    toVariantId: string;
    /** The unit must be at this outlet */
    outletId: string;
    priceCents?: number | null;
    grade?: string | null;
    ref: DocumentRef;
    userId: string;
    note?: string | null;
  },
): Promise<{ from: string; to: string }> {
  const unit = await loadUnit(tx, input.stockUnitId);
  if (unit.outletId !== input.outletId) throw new ConflictError(`${unitName(unit)} is at another outlet`);
  if (!["IN_STOCK", "ON_HOLD", "DEFECTIVE", "IN_REPAIR"].includes(unit.status)) {
    throw new ConflictError(
      unit.status === "RESERVED"
        ? `${unitName(unit)} is reserved for a customer order — change the order first`
        : `${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status].toLowerCase()} — its model cannot be changed`,
    );
  }
  if (unit.variantId === input.toVariantId) throw new ValidationError(`${unitName(unit)} is already that model`);
  const from = await loadVariant(tx, unit.variantId);
  const to = await loadVariant(tx, input.toVariantId);
  if (to.type !== "SERIALIZED") throw new ValidationError(`${to.label} is not tracked by IMEI`);
  let grade: string | null | undefined;
  try {
    grade = input.grade === undefined ? undefined : normalizeGrade(input.grade);
  } catch (error) {
    throw new ValidationError(`${unitName(unit)}: ${error instanceof Error ? error.message : String(error)}`);
  }

  const result = await tx.stockUnit.updateMany({
    where: { id: unit.id, status: unit.status, outletId: unit.outletId, variantId: unit.variantId },
    data: { variantId: to.id, priceCents: input.priceCents ?? null, ...(grade !== undefined ? { grade } : {}) },
  });
  if (result.count !== 1) {
    throw new ConflictError(`${unitName(unit)} was just changed by someone else. Please refresh and try again.`);
  }
  const note = input.note ? `${from.label} → ${to.label} · ${input.note}` : `${from.label} → ${to.label}`;
  await tx.stockUnitEvent.create({
    data: {
      stockUnitId: unit.id,
      fromStatus: unit.status,
      toStatus: unit.status,
      outletId: unit.outletId,
      refType: input.ref.refType,
      refId: input.ref.refId,
      refNo: input.ref.refNo,
      note: `Model changed: ${note}`,
      userId: input.userId,
    },
  });
  if (isSellable(unit.status)) {
    const outBalance = await decreaseLevel(tx, unit.outletId, from.id, 1, from.label);
    await recordMovement(tx, {
      outletId: unit.outletId,
      variantId: from.id,
      stockUnitId: unit.id,
      type: "SKU_CHANGE",
      quantity: -1,
      balanceAfter: outBalance,
      unitCostCents: unit.costCents,
      ref: input.ref,
      userId: input.userId,
      note: `→ ${to.label}`,
    });
    const inBalance = await increaseLevel(tx, unit.outletId, to.id, 1);
    await recordMovement(tx, {
      outletId: unit.outletId,
      variantId: to.id,
      stockUnitId: unit.id,
      type: "SKU_CHANGE",
      quantity: 1,
      balanceAfter: inBalance,
      unitCostCents: unit.costCents,
      ref: input.ref,
      userId: input.userId,
      note: `${from.label} →`,
    });
  }
  return { from: from.label, to: to.label };
}

/**
 * Correct the cost of one IMEI unit we still have (wrong cost received, supplier price protection). Its history
 * stays: a "details changed" event (no amounts — staff without cost access see it) and a COST_CHANGE ledger line
 * (quantity 0, unitCostCents = new cost, note "old → new"). Sold units keep the cost on their sale line.
 */
export async function setUnitCost(
  tx: TenantTx,
  input: { stockUnitId: string; costCents: number; ref: DocumentRef; userId: string; note?: string | null },
): Promise<{ fromCents: number; toCents: number }> {
  const unit = await loadUnit(tx, input.stockUnitId);
  if (!COST_CHANGEABLE.includes(unit.status)) {
    throw new ConflictError(
      unit.status === "IN_TRANSIT"
        ? `${unitName(unit)} is in transit — change its cost after it is received`
        : `${unitName(unit)} is ${UNIT_STATUS_LABELS[unit.status].toLowerCase()} — only the cost of stock we still have can be changed`,
    );
  }
  if (!Number.isInteger(input.costCents) || input.costCents < 0) throw new ValidationError("Enter the new cost");
  if (unit.costCents === input.costCents) throw new ValidationError(`${unitName(unit)} already has this cost`);
  const result = await tx.stockUnit.updateMany({
    where: { id: unit.id, status: unit.status, costCents: unit.costCents },
    data: { costCents: input.costCents },
  });
  if (result.count !== 1) {
    throw new ConflictError(`${unitName(unit)} was just changed by someone else. Please refresh and try again.`);
  }
  await tx.stockUnitEvent.create({
    data: {
      stockUnitId: unit.id,
      fromStatus: unit.status,
      toStatus: unit.status,
      outletId: unit.outletId,
      refType: input.ref.refType,
      refId: input.ref.refId,
      refNo: input.ref.refNo,
      note: input.note ? `Cost changed · ${input.note}` : "Cost changed",
      userId: input.userId,
    },
  });
  const level = await tx.stockLevel.findUnique({ where: { outletId_variantId: { outletId: unit.outletId, variantId: unit.variantId } } });
  await recordMovement(tx, {
    outletId: unit.outletId,
    variantId: unit.variantId,
    stockUnitId: unit.id,
    type: "COST_CHANGE",
    quantity: 0,
    balanceAfter: level?.quantity ?? 0,
    unitCostCents: input.costCents,
    ref: input.ref,
    userId: input.userId,
    note: `${(unit.costCents / 100).toFixed(2)} → ${(input.costCents / 100).toFixed(2)}${input.note ? ` · ${input.note}` : ""}`,
  });
  return { fromCents: unit.costCents, toCents: input.costCents };
}

/**
 * "Enter invoice costs" (IMEI): the cost of a delivery was wrong from the start, so every unit of the list that still
 * has `fromCents` gets `toCents`, whatever its status (in stock, in transit, sold, written off …). Units with another
 * cost were changed separately and are left alone. Each changed unit: a same-status event (no amounts — staff
 * without cost access see it) and a COST_CHANGE ledger line (quantity 0). Sale / transfer lines are corrected by
 * their own modules.
 */
export async function correctDeliveryUnitCosts(
  tx: TenantTx,
  input: { stockUnitIds: string[]; fromCents: number; toCents: number; ref: DocumentRef; userId: string; note?: string | null },
): Promise<{ changed: string[]; skipped: { stockUnitId: string; identifier: string; costCents: number }[] }> {
  if (!Number.isInteger(input.toCents) || input.toCents < 0) throw new ValidationError("Enter the cost");
  const units = await tx.stockUnit.findMany({ where: { id: { in: input.stockUnitIds } }, orderBy: { createdAt: "asc" } });
  const changed: string[] = [];
  const skipped: { stockUnitId: string; identifier: string; costCents: number }[] = [];
  for (const unit of units) {
    const identifier = unit.imei ?? unit.serialNumber ?? unit.id;
    if (unit.costCents !== input.fromCents || input.fromCents === input.toCents) {
      skipped.push({ stockUnitId: unit.id, identifier, costCents: unit.costCents });
      continue;
    }
    const result = await tx.stockUnit.updateMany({
      where: { id: unit.id, costCents: input.fromCents },
      data: { costCents: input.toCents },
    });
    if (result.count !== 1) {
      throw new ConflictError(`${unitName(unit)} was just changed by someone else. Please refresh and try again.`);
    }
    await tx.stockUnitEvent.create({
      data: {
        stockUnitId: unit.id,
        fromStatus: unit.status,
        toStatus: unit.status,
        outletId: unit.outletId,
        refType: input.ref.refType,
        refId: input.ref.refId,
        refNo: input.ref.refNo,
        note: input.note ? `Cost corrected · ${input.note}` : "Cost corrected",
        userId: input.userId,
      },
    });
    const level = await tx.stockLevel.findUnique({ where: { outletId_variantId: { outletId: unit.outletId, variantId: unit.variantId } } });
    await recordMovement(tx, {
      outletId: unit.outletId,
      variantId: unit.variantId,
      stockUnitId: unit.id,
      type: "COST_CHANGE",
      quantity: 0,
      balanceAfter: level?.quantity ?? 0,
      unitCostCents: input.toCents,
      ref: input.ref,
      userId: input.userId,
      note: `${(input.fromCents / 100).toFixed(2)} → ${(input.toCents / 100).toFixed(2)}${unit.status === "IN_STOCK" ? "" : ` (${UNIT_STATUS_LABELS[unit.status].toLowerCase()})`}${input.note ? ` · ${input.note}` : ""}`,
    });
    changed.push(unit.id);
  }
  return { changed, skipped };
}

/** Movements that bring goods into the shop as a whole (transfers, holds and model changes only move them around). */
const INCOMING_MOVEMENTS: MovementTypeValue[] = [
  "PURCHASE_RECEIPT",
  "ADJUSTMENT_IN",
  "TRADE_IN",
  "SUPPLIER_REPLACEMENT",
  "SALE_RETURN",
  "REPAIR_PART_RETURN",
  "SUPPLIER_RETURN_CANCEL",
];

/**
 * "Enter invoice costs" (quantity items): how much of a delivery is (estimated) still in stock — on hand now (all
 * outlets) minus what came in after it, at most what it brought — and the variant's average cost now.
 */
export async function deliveryInStock(
  tx: TenantTx,
  input: { variantId: string; refType: DocumentRef["refType"]; refId: string; received: number },
): Promise<{ inStock: number; onHand: number; averageCents: number }> {
  const variant = await loadVariant(tx, input.variantId);
  const [arrival, levels] = await Promise.all([
    tx.inventoryMovement.findFirst({
      where: { variantId: input.variantId, refType: input.refType, refId: input.refId, quantity: { gt: 0 } },
      orderBy: { createdAt: "asc" },
    }),
    tx.stockLevel.aggregate({ where: { variantId: input.variantId }, _sum: { quantity: true } }),
  ]);
  const onHand = Math.max(0, Number(levels._sum?.quantity ?? 0));
  let laterIncoming = 0;
  if (arrival) {
    const later = await tx.inventoryMovement.aggregate({
      where: { variantId: input.variantId, type: { in: INCOMING_MOVEMENTS }, quantity: { gt: 0 }, createdAt: { gt: arrival.createdAt } },
      _sum: { quantity: true },
    });
    laterIncoming = Number(later._sum?.quantity ?? 0);
  }
  return { inStock: deliveryStillInStock({ received: input.received, onHand, laterIncoming }), onHand, averageCents: variant.costCents };
}

/**
 * "Enter invoice costs" (quantity items): part of the stock is re-valued, so the variant's average cost changes
 * (compare-and-set) and the ledger gets one COST_CHANGE line (quantity 0, no unit, unitCostCents = new average).
 */
export async function setAverageCost(
  tx: TenantTx,
  input: { variantId: string; outletId: string; fromCents: number; toCents: number; ref: DocumentRef; userId: string; note?: string | null },
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "ProductVariant" WHERE id = ${input.variantId} FOR UPDATE`;
  const variant = await loadVariant(tx, input.variantId);
  if (variant.costCents !== input.fromCents) {
    throw new ConflictError(`The average cost of ${variant.label} was just changed (a delivery or a sale). Please check again.`);
  }
  await setVariantCost(tx, variant.id, input.toCents);
  const level = await tx.stockLevel.findUnique({ where: { outletId_variantId: { outletId: input.outletId, variantId: variant.id } } });
  await recordMovement(tx, {
    outletId: input.outletId,
    variantId: variant.id,
    type: "COST_CHANGE",
    quantity: 0,
    balanceAfter: level?.quantity ?? 0,
    unitCostCents: input.toCents,
    ref: input.ref,
    userId: input.userId,
    note: `Average ${(input.fromCents / 100).toFixed(2)} → ${(input.toCents / 100).toFixed(2)}${input.note ? ` · ${input.note}` : ""}`,
  });
}

/** A variant's average cost and how many are in stock (all outlets) — "Change average cost" on the product page. */
export async function averageCostOf(
  tx: TenantTx,
  variantId: string,
): Promise<{ variantId: string; sku: string; label: string; type: ProductTypeValue; costCents: number; onHand: number }> {
  const variant = await loadVariant(tx, variantId);
  const levels = await tx.stockLevel.aggregate({ where: { variantId }, _sum: { quantity: true } });
  return {
    variantId: variant.id,
    sku: variant.sku,
    label: variant.label,
    type: variant.type,
    costCents: variant.costCents,
    onHand: Math.max(0, Number(levels._sum?.quantity ?? 0)),
  };
}

/** Where is this unit? Used by adjustments to stamp the right outlet on the document. */
export async function getUnitOutletId(tx: TenantTx, stockUnitId: string): Promise<string> {
  return (await loadUnit(tx, stockUnitId)).outletId;
}

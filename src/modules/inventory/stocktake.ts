/**
 * Stocktake (stock count) — pure rules, safe in client components. See docs/04-business-flows.md §22.
 *
 * Staff scan every IMEI / serial number at the outlet and count the accessories. A unit that should be in the
 * shop but was not scanned is MISSING; a scanned unit that the system does not expect there is EXTRA. The manager
 * decides what to do with each, and accessory differences are applied as they were counted.
 */
import { UNIT_STATUS_LABELS, type UnitStatus } from "./unit-state";

/** Units that should physically be in the shop (sellable, reserved for a customer, on hold, faulty) */
export const STOCKTAKE_EXPECTED_STATUSES: readonly UnitStatus[] = ["IN_STOCK", "RESERVED", "ON_HOLD", "DEFECTIVE"];

export type StocktakeScanClass =
  /** Expected at this outlet and part of this count */
  | "COUNTED"
  /** At this outlet, but not part of this count (another category / brand) */
  | "OUT_OF_SCOPE"
  | "NOT_IN_SYSTEM"
  /** The system has it at another outlet */
  | "OTHER_OUTLET"
  | "IN_TRANSIT"
  | "SOLD"
  | "WRITTEN_OFF"
  /** Sent back to the supplier */
  | "RETURNED"
  /** Marked as sent to repair */
  | "IN_REPAIR";

export const STOCKTAKE_SCAN_LABELS: Record<StocktakeScanClass, string> = {
  COUNTED: "Counted",
  OUT_OF_SCOPE: "Not part of this count",
  NOT_IN_SYSTEM: "Not in the system",
  OTHER_OUTLET: "At another outlet in the system",
  IN_TRANSIT: "On a transfer (not received)",
  SOLD: "Sold in the system",
  WRITTEN_OFF: "Written off in the system",
  RETURNED: "Returned to the supplier in the system",
  IN_REPAIR: "Marked as in repair",
};

/** green = fine, gray = ignored, amber = needs a look */
export function stocktakeScanTone(c: StocktakeScanClass): "green" | "gray" | "amber" {
  if (c === "COUNTED") return "green";
  if (c === "OUT_OF_SCOPE") return "gray";
  return "amber";
}

/** What a scanned unit means for a count at `outletId`. `null` = not in the system. */
export function classifyStocktakeScan(
  unit: { status: UnitStatus; outletId: string; inScope: boolean } | null,
  outletId: string,
): StocktakeScanClass {
  if (!unit) return "NOT_IN_SYSTEM";
  if (unit.status === "IN_TRANSIT") return "IN_TRANSIT";
  if (unit.status === "SOLD") return "SOLD";
  if (unit.status === "WRITTEN_OFF") return "WRITTEN_OFF";
  if (unit.status === "RETURNED") return "RETURNED";
  if (unit.outletId !== outletId) return "OTHER_OUTLET";
  if (unit.status === "IN_REPAIR") return "IN_REPAIR";
  return unit.inScope ? "COUNTED" : "OUT_OF_SCOPE";
}

/** Scanned units that are neither counted nor ignored: the manager looks at them when completing */
export function isStocktakeExtra(c: StocktakeScanClass): boolean {
  return c !== "COUNTED" && c !== "OUT_OF_SCOPE";
}

// ───────────── decisions when completing ─────────────

export type MissingAction = "KEEP" | "HOLD" | "WRITE_OFF";

export const MISSING_ACTION_LABELS: Record<MissingAction, string> = {
  KEEP: "Leave as it is",
  HOLD: "Put on hold (missing)",
  WRITE_OFF: "Write off (lost)",
};

/**
 * What can be done with a unit that was not found. A reserved phone belongs to a customer order (sort out the
 * order first); only a sellable phone is put on hold — the others are off sale already.
 */
export function missingActionsFor(status: UnitStatus): MissingAction[] {
  if (status === "IN_STOCK") return ["KEEP", "HOLD", "WRITE_OFF"];
  if (status === "ON_HOLD" || status === "DEFECTIVE") return ["KEEP", "WRITE_OFF"];
  return ["KEEP"];
}

export type ExtraAction = "NONE" | "ADD" | "ADD_BACK";

/** Not in the system → add it (choose the model and cost); written off → back in stock here. Others: sort out the document. */
export function extraActionsFor(c: StocktakeScanClass): ExtraAction[] {
  if (c === "NOT_IN_SYSTEM") return ["NONE", "ADD"];
  if (c === "WRITTEN_OFF") return ["NONE", "ADD_BACK"];
  return ["NONE"];
}

/** What to do about an extra unit the stocktake does not change */
export function extraHint(c: StocktakeScanClass): string {
  switch (c) {
    case "OTHER_OUTLET":
      return "Transfer it from that outlet (send + receive), so both outlets are right";
    case "IN_TRANSIT":
      return "Receive it on its transfer";
    case "SOLD":
      return "Sold to a customer — check the sale (refund it if it came back)";
    case "RETURNED":
      return "Check the supplier return (cancel or reject it if it never left)";
    case "IN_REPAIR":
      return "If it is back from repair, put it back in stock on its IMEI page";
    case "WRITTEN_OFF":
      return "Found again: add it back to stock here";
    case "NOT_IN_SYSTEM":
      return "Add it to stock (choose the model and its cost)";
    default:
      return "";
  }
}

export const STOCKTAKE_ACTION_LABELS: Record<string, string> = {
  WRITTEN_OFF: "Written off",
  ON_HOLD: "Put on hold",
  KEPT: "Left as it was",
  ADDED: "Added to stock",
  ADDED_BACK: "Back in stock",
  ADJUSTED: "Stock adjusted",
  NONE: "No change",
};

/** Accessory count: what is added (+) or removed (−) at completion */
export function quantityDifference(count: { countedQty: number; systemQty: number }): number {
  return count.countedQty - count.systemQty;
}

/** "IMEI items · Phones · Apple" */
export function stocktakeScopeLabel(scope: {
  countSerialized: boolean;
  countQuantity: boolean;
  categoryName?: string | null;
  brandName?: string | null;
}): string {
  const what = scope.countSerialized && scope.countQuantity ? "Everything" : scope.countSerialized ? "IMEI items" : "Accessories";
  return [what, scope.categoryName, scope.brandName].filter(Boolean).join(" · ");
}

export type StocktakeSummary = {
  expectedUnits: number;
  countedUnits: number;
  missingUnits: number;
  writtenOff: number;
  putOnHold: number;
  extraUnits: number;
  addedUnits: number;
  quantityCounted: number;
  quantityAdjusted: number;
  /** Stock value removed (written off / fewer accessories), positive number */
  valueOutCents: number;
  /** Stock value added (found units / more accessories) */
  valueInCents: number;
};

export function unitStatusLabel(status: UnitStatus): string {
  return UNIT_STATUS_LABELS[status];
}

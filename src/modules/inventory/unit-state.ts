/**
 * IMEI / serial unit state machine. See docs/03-inventory-states.md.
 * Pure module (also used by the UI for labels).
 */

export type UnitStatus =
  | "IN_STOCK"
  | "IN_TRANSIT"
  | "SOLD"
  | "DEFECTIVE"
  | "WRITTEN_OFF"
  | "RESERVED"
  | "IN_REPAIR"
  | "ON_HOLD"
  | "RETURNED";

export const UNIT_STATUSES: readonly UnitStatus[] = [
  "IN_STOCK",
  "RESERVED",
  "IN_REPAIR",
  "ON_HOLD",
  "IN_TRANSIT",
  "DEFECTIVE",
  "SOLD",
  "RETURNED",
  "WRITTEN_OFF",
];

/** Allowed transitions: from → to[] */
export const UNIT_TRANSITIONS: Record<UnitStatus, readonly UnitStatus[]> = {
  IN_STOCK: ["IN_TRANSIT", "SOLD", "DEFECTIVE", "WRITTEN_OFF", "RESERVED", "IN_REPAIR", "ON_HOLD", "RETURNED"],
  /** received (or returned to the sender) → IN_STOCK; lost on the way → WRITTEN_OFF */
  IN_TRANSIT: ["IN_STOCK", "WRITTEN_OFF"],
  SOLD: ["IN_STOCK", "DEFECTIVE"],
  DEFECTIVE: ["IN_STOCK", "WRITTEN_OFF", "IN_REPAIR", "RETURNED"],
  WRITTEN_OFF: ["IN_STOCK"],
  /** released (order cancelled, or released just before the order's sale) */
  RESERVED: ["IN_STOCK"],
  /** repaired → back on sale; cannot be fixed → defective */
  IN_REPAIR: ["IN_STOCK", "DEFECTIVE"],
  /** released; found faulty; seized / lost; sent back to the supplier */
  ON_HOLD: ["IN_STOCK", "DEFECTIVE", "WRITTEN_OFF", "RETURNED"],
  /** the supplier rejected the return: back to how it was (re-receiving the same IMEI later also works) */
  RETURNED: ["IN_STOCK", "DEFECTIVE", "ON_HOLD"],
};

/** Units physically at the outlet and still ours, but not for sale */
export const NOT_FOR_SALE: readonly UnitStatus[] = ["RESERVED", "IN_REPAIR", "ON_HOLD", "DEFECTIVE"];

/**
 * Units still ours at an outlet whose cost may be corrected (wrong cost received, supplier price protection).
 * Not after they are sold / written off / returned to the supplier, and not while in transit (transfers only).
 */
export const COST_CHANGEABLE: readonly UnitStatus[] = ["IN_STOCK", ...NOT_FOR_SALE];

/** Why a unit is on hold (StockUnit.statusNote starts with the label) */
export const HOLD_REASONS = [
  { value: "INSPECTION", label: "Waiting for inspection / testing" },
  { value: "DATA_WIPE", label: "Waiting for data wipe / account removal" },
  { value: "DISPLAY", label: "Display / demo unit" },
  { value: "POLICE", label: "Police hold" },
  { value: "DISPUTE", label: "Customer dispute" },
  { value: "OTHER", label: "Other" },
] as const;

export function canTransition(from: UnitStatus, to: UnitStatus): boolean {
  return UNIT_TRANSITIONS[from].includes(to);
}

/** Counts as sellable on-hand stock (StockLevel) */
export function isSellable(status: UnitStatus): boolean {
  return status === "IN_STOCK";
}

/** Units that may be bought back / re-received under the same IMEI (no longer ours) */
export function canBeReacquired(status: UnitStatus): boolean {
  return status === "SOLD" || status === "WRITTEN_OFF" || status === "RETURNED";
}

export const UNIT_STATUS_LABELS: Record<UnitStatus, string> = {
  IN_STOCK: "In stock",
  IN_TRANSIT: "In transit",
  SOLD: "Sold",
  DEFECTIVE: "Defective",
  WRITTEN_OFF: "Written off",
  RESERVED: "Reserved",
  IN_REPAIR: "In repair",
  ON_HOLD: "On hold",
  RETURNED: "Returned to supplier",
};

/** "In repair (Ah Seng Repair)" */
export function unitStatusText(status: UnitStatus, statusNote?: string | null): string {
  return statusNote && status !== "IN_STOCK" ? `${UNIT_STATUS_LABELS[status]} (${statusNote})` : UNIT_STATUS_LABELS[status];
}

/** Stock ledger line types, as staff read them */
export const MOVEMENT_TYPE_LABELS: Record<string, string> = {
  PURCHASE_RECEIPT: "Purchase receipt",
  SALE: "Sale",
  SALE_RETURN: "Customer return",
  TRANSFER_OUT: "Transfer out",
  TRANSFER_IN: "Transfer in",
  TRANSFER_RETURN: "Transfer returned",
  TRADE_IN: "Trade-in",
  ADJUSTMENT_IN: "Adjustment +",
  ADJUSTMENT_OUT: "Adjustment −",
  HOLD: "Off sale (reserved / repair / hold)",
  RELEASE: "Back on sale",
  REPAIR_PART: "Used in repair",
  REPAIR_PART_RETURN: "Repair part returned",
  SUPPLIER_RETURN: "Returned to supplier",
  SUPPLIER_RETURN_CANCEL: "Supplier return undone",
  SUPPLIER_REPLACEMENT: "Supplier replacement",
  SKU_CHANGE: "Model / condition changed",
  COST_CHANGE: "Cost changed",
};

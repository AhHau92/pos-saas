/**
 * Supplier returns (SR-…): labels and pure helpers. Client-safe.
 * See docs/04-business-flows.md §16.
 */

export const SUPPLIER_RETURN_REASONS = ["DEFECTIVE", "DOA", "WRONG_ITEM", "EXCESS", "OTHER"] as const;
export type SupplierReturnReasonValue = (typeof SUPPLIER_RETURN_REASONS)[number];

export const SUPPLIER_RETURN_REASON_LABELS: Record<SupplierReturnReasonValue, string> = {
  DEFECTIVE: "Defective",
  DOA: "Dead on arrival (DOA)",
  WRONG_ITEM: "Wrong item delivered",
  EXCESS: "Excess / not ordered",
  OTHER: "Other",
};

export type SupplierReturnStatusValue = "SENT" | "SETTLED" | "CANCELLED";

export const SUPPLIER_RETURN_STATUS_LABELS: Record<SupplierReturnStatusValue, string> = {
  SENT: "Waiting for supplier",
  SETTLED: "Settled",
  CANCELLED: "Cancelled",
};

/** The supplier's answer for one line. REJECTED: the goods come back into our stock. */
export const SUPPLIER_RETURN_OUTCOMES = ["CREDIT", "REPLACEMENT", "REJECTED"] as const;
export type SupplierReturnOutcomeValue = (typeof SUPPLIER_RETURN_OUTCOMES)[number];

export const SUPPLIER_RETURN_OUTCOME_LABELS: Record<SupplierReturnOutcomeValue, string> = {
  CREDIT: "Credit note / refund",
  REPLACEMENT: "Replaced",
  REJECTED: "Rejected — came back",
};

/** IMEI units that can be sent back: in stock, on hold or defective (at the outlet sending them). */
export const RETURNABLE_UNIT_STATUSES = ["IN_STOCK", "ON_HOLD", "DEFECTIVE"] as const;

/** Money expected back for the lines settled as credit (quantity × credit per piece). */
export function expectedCreditFor(lines: { quantity: number; creditCents: number; outcome: SupplierReturnOutcomeValue | null }[]): number {
  return lines.filter((l) => l.outcome === "CREDIT").reduce((sum, l) => sum + l.quantity * l.creditCents, 0);
}

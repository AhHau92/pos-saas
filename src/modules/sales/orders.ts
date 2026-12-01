/**
 * Customer orders (deposits / reservations). Pure module (used by the order pages, the POS and tests).
 * See docs/04-business-flows.md §12.
 */

export type OrderStatusValue = "OPEN" | "COMPLETED" | "CANCELLED";

export const ORDER_STATUS_LABELS: Record<OrderStatusValue, string> = {
  OPEN: "Open",
  COMPLETED: "Collected",
  CANCELLED: "Cancelled",
};

/**
 * GST included in a deposit. A deposit that is part payment is taxed when received (IRAS), at the
 * outlet's rate; amounts received are always treated as GST-inclusive.
 */
export function depositTax(amountCents: number, taxRateBps: number): number {
  if (amountCents <= 0 || taxRateBps <= 0) return 0;
  return Math.round((amountCents * taxRateBps) / (10000 + taxRateBps));
}

/** Deposits received minus refunds. */
export function netDeposit(payments: { kind: "DEPOSIT" | "REFUND"; amountCents: number }[]): number {
  return payments.reduce((s, p) => s + (p.kind === "DEPOSIT" ? p.amountCents : -p.amountCents), 0);
}

/** Days past the hold date (0 = not overdue / no date). */
export function overdueDays(holdUntil: Date | string | null, now: Date = new Date()): number {
  if (!holdUntil) return 0;
  const end = typeof holdUntil === "string" ? new Date(holdUntil) : holdUntil;
  const days = Math.floor((now.getTime() - end.getTime()) / 86400000);
  return days > 0 ? days : 0;
}

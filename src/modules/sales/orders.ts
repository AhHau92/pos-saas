/**
 * Customer orders (deposits / reservations). Pure module (used by the order pages, the POS and tests).
 * See docs/04-business-flows.md §12.
 */

export type OrderStatusValue = "OPEN" | "COMPLETED" | "CANCELLED";

/** Reservation = items in stock set aside now; pre-order = items not in stock yet. Separate pages and numbers. */
export type OrderKindValue = "RESERVE" | "PREORDER";

export const ORDER_KIND_LABELS: Record<OrderKindValue, string> = { RESERVE: "Reservation", PREORDER: "Pre-order" };
export const ORDER_KIND_PLURAL: Record<OrderKindValue, string> = { RESERVE: "Reservations", PREORDER: "Pre-orders" };
export const ORDER_KIND_PATHS: Record<OrderKindValue, string> = { RESERVE: "/reservations", PREORDER: "/pre-orders" };

/** Page of an order, e.g. /reservations/abc or /pre-orders/abc */
export function orderHref(kind: OrderKindValue, id: string): string {
  return `${ORDER_KIND_PATHS[kind]}/${id}`;
}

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

export type OrderItemValue = {
  description: string;
  quantity: number;
  unitPriceCents: number;
  /** IMEI / serial products */
  serialized: boolean;
  stockUnitId: string | null;
  reservedQuantity: number;
};

/** Agreed price of the order = sum of its items. */
export function orderTotal(items: { quantity: number; unitPriceCents: number }[]): number {
  return items.reduce((s, i) => s + i.quantity * i.unitPriceCents, 0);
}

/** One line for lists: "iPhone 16 Pro 256GB + 2 more", "Clear case × 2". */
export function orderSummary(items: { description: string; quantity: number }[]): string {
  if (items.length === 0) return "—";
  const first = items[0].quantity > 1 ? `${items[0].description} × ${items[0].quantity}` : items[0].description;
  const text = items.length > 1 ? `${first} + ${items.length - 1} more` : first;
  return text.length > 300 ? `${text.slice(0, 297)}...` : text;
}

/** The item is ready to collect: its phone is reserved / its quantity is held from stock. */
export function orderItemReady(item: Pick<OrderItemValue, "serialized" | "stockUnitId" | "quantity" | "reservedQuantity">): boolean {
  return item.serialized ? Boolean(item.stockUnitId) : item.reservedQuantity >= item.quantity;
}

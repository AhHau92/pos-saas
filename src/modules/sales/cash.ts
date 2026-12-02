/**
 * Cash drawer rules. Pure module (used by the cash pages, the POS and tests).
 * See docs/04-business-flows.md §7.
 */

export type CashMovementType = "CASH_IN" | "CASH_OUT";

export const CASH_IN_CATEGORIES = [
  { value: "FLOAT_TOP_UP", label: "Float top-up (more change)" },
  { value: "OWNER_DEPOSIT", label: "Owner put money in" },
  { value: "OTHER_IN", label: "Other cash in" },
] as const;

/** Shop expenses are recorded in Expenses (cash ones come out of the drawer there), not as a plain cash out. */
export const CASH_OUT_CATEGORIES = [
  { value: "SUPPLIER", label: "Paid a supplier" },
  { value: "BANK_DEPOSIT", label: "Bank deposit" },
  { value: "OWNER_DRAWING", label: "Owner took cash" },
  { value: "OTHER_OUT", label: "Other cash out" },
] as const;

export type CashCategory = (typeof CASH_IN_CATEGORIES)[number]["value"] | (typeof CASH_OUT_CATEGORIES)[number]["value"];

/** Written by Expenses (cash expense taken out / voided expense put back) and older rows */
const SYSTEM_CATEGORIES = [
  { value: "EXPENSE", label: "Expense" },
  { value: "DELIVERY", label: "Delivery / transport" },
  { value: "EXPENSE_VOIDED", label: "Expense voided (cash back)" },
] as const;

export const CASH_CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  [...CASH_IN_CATEGORIES, ...CASH_OUT_CATEGORIES, ...SYSTEM_CATEGORIES].map((c) => [c.value, c.label]),
);

export function isCategoryFor(type: CashMovementType, category: string): boolean {
  const list: readonly { value: string }[] = type === "CASH_IN" ? CASH_IN_CATEGORIES : CASH_OUT_CATEGORIES;
  return list.some((c) => c.value === category);
}

/** Notes and coins in circulation (value in cents), largest first. Unknown currency → count the total only. */
const DENOMINATIONS: Record<string, readonly number[]> = {
  SGD: [10000, 5000, 1000, 500, 200, 100, 50, 20, 10, 5],
  MYR: [10000, 5000, 2000, 1000, 500, 100, 50, 20, 10, 5],
  USD: [10000, 5000, 2000, 1000, 500, 100, 25, 10, 5, 1],
  AUD: [10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5],
};

export function denominationsFor(currency: string): readonly number[] {
  return DENOMINATIONS[currency.toUpperCase()] ?? [];
}

/** "$100", "50¢" … (short labels for the counting table) */
export function denominationLabel(cents: number, currency: string): string {
  if (cents < 100) return `${cents}¢`;
  const symbol = currency.toUpperCase() === "MYR" ? "RM" : "$";
  return `${symbol}${cents / 100}`;
}

/** Total of a notes / coins count: { "10000": 2, "500": 3 } → 21500 */
export function denominationTotal(counts: Record<string, number>): number {
  return Object.entries(counts).reduce((sum, [value, pieces]) => {
    const cents = Number(value);
    const n = Math.floor(Number(pieces));
    if (!Number.isInteger(cents) || cents <= 0 || !Number.isFinite(n) || n <= 0) return sum;
    return sum + cents * n;
  }, 0);
}

export type CashTotals = {
  openingCents: number;
  /** Cash received for sales (after change) */
  cashSalesCents: number;
  /** Refunds paid in cash */
  cashRefundsCents: number;
  /** Buy-backs (trade-ins) paid in cash */
  cashPayoutsCents: number;
  /** Deposits for customer orders received in cash */
  cashDepositsCents: number;
  /** Deposits refunded in cash (cancelled orders) */
  cashDepositRefundsCents: number;
  /** Company customers paying their invoices in cash */
  cashInvoicePaymentsCents: number;
  cashInCents: number;
  cashOutCents: number;
};

/** Cash that should be in the drawer. */
export function expectedCash(t: CashTotals): number {
  return (
    t.openingCents +
    t.cashSalesCents -
    t.cashRefundsCents -
    t.cashPayoutsCents +
    t.cashDepositsCents -
    t.cashDepositRefundsCents +
    t.cashInvoicePaymentsCents +
    t.cashInCents -
    t.cashOutCents
  );
}

/** "Over $5.00" / "Short $12.30" / "Balanced" */
export function differenceLabel(differenceCents: number, format: (cents: number) => string): string {
  if (differenceCents === 0) return "Balanced";
  return differenceCents > 0 ? `Over ${format(differenceCents)}` : `Short ${format(-differenceCents)}`;
}

/** One non-cash payment method at closing: what the system took vs what the terminal / bank says. */
export type SettlementLine = {
  paymentMethodId: string;
  methodName: string;
  /** Sales + deposits − refunds with this method while the drawer was open */
  expectedCents: number;
  count: number;
  /** null until entered */
  reportedCents: number | null;
};

/** Total difference (reported − expected) of the lines entered; 0 = all settled. */
export function settlementDifference(lines: readonly { expectedCents: number; reportedCents: number | null }[]): number {
  return lines.reduce((sum, l) => sum + (l.reportedCents === null ? 0 : l.reportedCents - l.expectedCents), 0);
}

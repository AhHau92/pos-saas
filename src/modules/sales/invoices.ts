/**
 * B2B invoices — pure rules (safe in client components). See docs/04-business-flows.md §20.
 * An invoice is a Sale of kind INVOICE (INV-…) to a company customer; what is not paid at once is "on account"
 * and is paid later with customer payments (PR-…). Credit notes are refunds of the invoice.
 */

export type InvoiceStatusValue = "PAID" | "UNPAID" | "PARTLY_PAID" | "OVERDUE";

export const INVOICE_STATUS_LABELS: Record<InvoiceStatusValue, string> = {
  PAID: "Paid",
  UNPAID: "Unpaid",
  PARTLY_PAID: "Partly paid",
  OVERDUE: "Overdue",
};

/** Paid / unpaid / partly paid / overdue from what is still owed and the due date. */
export function invoiceStatus(
  invoice: { balanceCents: number; creditCents: number; dueDate: Date | string | null },
  now: Date = new Date(),
): InvoiceStatusValue {
  if (invoice.balanceCents <= 0) return "PAID";
  // due date = the last day to pay: overdue from the next day
  if (daysOverdue(invoice.dueDate, now) > 0) return "OVERDUE";
  return invoice.balanceCents < invoice.creditCents ? "PARTLY_PAID" : "UNPAID";
}

/** Whole days past the due date (0 = not due yet / due today). */
export function daysOverdue(dueDate: Date | string | null, now: Date = new Date()): number {
  if (!dueDate) return 0;
  const days = Math.floor((now.getTime() - new Date(dueDate).getTime()) / 86400000);
  return Math.max(0, days);
}

export const AGING_BUCKETS = ["Not due", "1–30 days", "31–60 days", "61–90 days", "Over 90 days"] as const;
export type AgingBucketName = (typeof AGING_BUCKETS)[number];

/** Aging bucket of an amount still owed, by days past its due date. */
export function agingBucket(dueDate: Date | string | null, now: Date = new Date()): AgingBucketName {
  const days = daysOverdue(dueDate, now);
  if (days === 0) return "Not due";
  if (days <= 30) return "1–30 days";
  if (days <= 60) return "31–60 days";
  if (days <= 90) return "61–90 days";
  return "Over 90 days";
}

/**
 * Spreads a payment over the invoices it pays: the ones named first (in the given amounts), then the oldest
 * still owing. Never more than an invoice owes. Returns the allocations and what could not be placed.
 */
export function allocateCustomerPayment(
  amountCents: number,
  invoices: readonly { id: string; balanceCents: number; dueDate: Date | string | null; createdAt: Date | string }[],
  requested: readonly { saleId: string; amountCents: number }[] = [],
): { allocations: { saleId: string; amountCents: number }[]; leftCents: number } {
  const owing = new Map(invoices.map((i) => [i.id, i.balanceCents]));
  const result = new Map<string, number>();
  let left = amountCents;
  const take = (id: string, wanted: number) => {
    const can = Math.min(wanted, owing.get(id) ?? 0, left);
    if (can <= 0) return;
    owing.set(id, (owing.get(id) ?? 0) - can);
    result.set(id, (result.get(id) ?? 0) + can);
    left -= can;
  };
  for (const r of requested) take(r.saleId, r.amountCents);
  if (requested.length === 0) {
    const oldest = [...invoices].sort(
      (a, b) =>
        new Date(a.dueDate ?? a.createdAt).getTime() - new Date(b.dueDate ?? b.createdAt).getTime() ||
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
    for (const i of oldest) take(i.id, Number.MAX_SAFE_INTEGER);
  }
  return { allocations: [...result.entries()].map(([saleId, cents]) => ({ saleId, amountCents: cents })), leftCents: left };
}

/** Company details printed on an invoice (snapshot kept on the invoice). */
export type BillTo = {
  name: string;
  contactName: string | null;
  uen: string | null;
  gstRegNo: string | null;
  address: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
};

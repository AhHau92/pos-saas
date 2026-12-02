import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { outletCondition, type OutletFilter } from "@/lib/outlet-filter";
import { formatDate } from "@/lib/time";
import { parseReceiptHeader, type ReceiptHeader } from "./receipt";
import { AGING_BUCKETS, agingBucket, daysOverdue, invoiceStatus, type AgingBucketName, type BillTo, type InvoiceStatusValue } from "./invoices";

export type CompanyCustomer = {
  id: string;
  name: string;
  contactName: string | null;
  uen: string | null;
  gstRegNo: string | null;
  address: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  creditTermDays: number;
  creditLimitCents: number | null;
  notes: string | null;
  /** Still owed on all invoices */
  owedCents: number;
  overdueCents: number;
};

export async function listCompanyCustomers(db: TenantTx, options: { q?: string } = {}): Promise<CompanyCustomer[]> {
  const q = options.q?.trim();
  const rows = await db.customer.findMany({
    where: {
      isBusiness: true,
      ...(q
        ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { uen: { contains: q, mode: "insensitive" } }, { contactName: { contains: q, mode: "insensitive" } }] }
        : {}),
    },
    include: { sales: { where: { kind: "INVOICE", balanceCents: { gt: 0 } }, select: { balanceCents: true, dueDate: true } } },
    orderBy: { name: "asc" },
  });
  const now = new Date();
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    contactName: c.contactName,
    uen: c.uen,
    gstRegNo: c.gstRegNo,
    address: c.address,
    country: c.country,
    phone: c.phone,
    email: c.email,
    creditTermDays: c.creditTermDays,
    creditLimitCents: c.creditLimitCents,
    notes: c.notes,
    owedCents: c.sales.reduce((s, i) => s + i.balanceCents, 0),
    overdueCents: c.sales.filter((i) => daysOverdue(i.dueDate, now) > 0).reduce((s, i) => s + i.balanceCents, 0),
  }));
}

export async function getCompanyCustomer(db: TenantTx, id: string): Promise<CompanyCustomer> {
  const all = await db.customer.findUnique({ where: { id }, select: { isBusiness: true, name: true } });
  if (!all || !all.isBusiness) throw new NotFoundError("Company customer not found");
  const found = (await listCompanyCustomers(db, { q: all.name })).find((c) => c.id === id);
  if (!found) throw new NotFoundError("Company customer not found");
  return found;
}

export type InvoiceListItem = {
  id: string;
  number: string;
  outletCode: string;
  customerId: string | null;
  customerName: string;
  createdAt: string;
  dueDate: string | null;
  totalCents: number;
  creditCents: number;
  balanceCents: number;
  refundedCents: number;
  status: InvoiceStatusValue;
  daysOverdue: number;
  zeroRated: boolean;
};

export type InvoiceFilter = OutletFilter & {
  customerId?: string;
  /** open = still owed (incl. overdue) */
  status?: "open" | "overdue" | "paid";
  q?: string;
  from?: Date;
  to?: Date;
  take?: number;
};

export async function listInvoices(db: TenantTx, filter: InvoiceFilter = {}): Promise<InvoiceListItem[]> {
  const now = new Date();
  const q = filter.q?.trim();
  const rows = await db.sale.findMany({
    where: {
      kind: "INVOICE",
      outletId: outletCondition(filter),
      customerId: filter.customerId,
      createdAt: filter.from || filter.to ? { gte: filter.from, lt: filter.to } : undefined,
      ...(filter.status === "paid" ? { balanceCents: 0 } : {}),
      ...(filter.status === "open" ? { balanceCents: { gt: 0 } } : {}),
      ...(filter.status === "overdue" ? { balanceCents: { gt: 0 }, dueDate: { lte: new Date(now.getTime() - 86400000) } } : {}),
      ...(q
        ? {
            OR: [
              { number: { contains: q, mode: "insensitive" } },
              { customerRef: { contains: q, mode: "insensitive" } },
              { customer: { is: { name: { contains: q, mode: "insensitive" } } } },
              { items: { some: { imei: { contains: q } } } },
            ],
          }
        : {}),
    },
    include: { outlet: { select: { code: true } }, customer: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: filter.take ?? 500,
  });
  return rows.map((s) => ({
    id: s.id,
    number: s.number,
    outletCode: s.outlet.code,
    customerId: s.customerId,
    customerName: (s.billTo as BillTo | null)?.name ?? s.customer?.name ?? "—",
    createdAt: s.createdAt.toISOString(),
    dueDate: s.dueDate?.toISOString() ?? null,
    totalCents: s.totalCents,
    creditCents: s.creditCents,
    balanceCents: s.balanceCents,
    refundedCents: s.refundedCents,
    status: invoiceStatus(s, now),
    daysOverdue: s.balanceCents > 0 ? daysOverdue(s.dueDate, now) : 0,
    zeroRated: s.zeroRated,
  }));
}

export type ReceivablesRow = {
  customerId: string;
  name: string;
  creditLimitCents: number | null;
  owedCents: number;
  buckets: Record<AgingBucketName, number>;
  invoices: number;
  oldestDue: string | null;
};

/** What every company customer owes, by how late it is (aging). */
export async function getReceivables(db: TenantTx, filter: OutletFilter = {}): Promise<{ rows: ReceivablesRow[]; totals: Record<AgingBucketName, number>; owedCents: number }> {
  const now = new Date();
  const open = await db.sale.findMany({
    where: { kind: "INVOICE", balanceCents: { gt: 0 }, outletId: outletCondition(filter) },
    select: { customerId: true, balanceCents: true, dueDate: true, customer: { select: { name: true, creditLimitCents: true } } },
  });
  const empty = () => Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucketName, number>;
  const byCustomer = new Map<string, ReceivablesRow>();
  const totals = empty();
  for (const s of open) {
    const id = s.customerId ?? "none";
    const row =
      byCustomer.get(id) ??
      ({ customerId: id, name: s.customer?.name ?? "—", creditLimitCents: s.customer?.creditLimitCents ?? null, owedCents: 0, buckets: empty(), invoices: 0, oldestDue: null } as ReceivablesRow);
    const bucket = agingBucket(s.dueDate, now);
    row.buckets[bucket] += s.balanceCents;
    totals[bucket] += s.balanceCents;
    row.owedCents += s.balanceCents;
    row.invoices += 1;
    const due = s.dueDate?.toISOString() ?? null;
    if (due && (!row.oldestDue || due < row.oldestDue)) row.oldestDue = due;
    byCustomer.set(id, row);
  }
  const rows = [...byCustomer.values()].sort((a, b) => b.owedCents - a.owedCents);
  return { rows, totals, owedCents: rows.reduce((s, r) => s + r.owedCents, 0) };
}

export type StatementEntry = {
  at: string;
  kind: "Invoice" | "Payment" | "Credit note";
  number: string;
  /** Invoice the entry belongs to (payments: the invoices they paid) */
  detail: string;
  /** + owed more, − owed less */
  amountCents: number;
  balanceCents: number;
  href: string | null;
};

/**
 * Statement of account: what the company was invoiced on account, paid, and credited, with the running balance.
 * Only the "on account" part counts (an invoice paid at once does not change what they owe).
 */
export async function getCustomerStatement(
  db: TenantTx,
  customerId: string,
  period: { from?: Date; to?: Date } = {},
): Promise<{ customer: CompanyCustomer; openingCents: number; entries: StatementEntry[]; closingCents: number; open: InvoiceListItem[]; aging: Record<AgingBucketName, number> }> {
  const customer = await getCompanyCustomer(db, customerId);
  const [invoices, payments, credits] = await Promise.all([
    db.sale.findMany({ where: { customerId, kind: "INVOICE", creditCents: { gt: 0 } }, select: { id: true, number: true, createdAt: true, creditCents: true, dueDate: true } }),
    db.customerPayment.findMany({
      where: { customerId, voidedAt: null },
      include: { allocations: { include: { sale: { select: { number: true } } } } },
    }),
    db.refund.findMany({
      where: { sale: { customerId, kind: "INVOICE" }, paymentMethod: { isCredit: true } },
      include: { sale: { select: { id: true, number: true } } },
    }),
  ]);
  const all: Omit<StatementEntry, "balanceCents">[] = [
    ...invoices.map((i) => ({
      at: i.createdAt.toISOString(),
      kind: "Invoice" as const,
      number: i.number,
      detail: i.dueDate ? `Due ${formatDate(i.dueDate)}` : "",
      amountCents: i.creditCents,
      href: `/sales/${i.id}`,
    })),
    ...payments.map((p) => ({
      at: p.receivedAt.toISOString(),
      kind: "Payment" as const,
      number: p.number,
      detail: `${p.methodName}${p.reference ? ` ${p.reference}` : ""} · ${p.allocations.map((a) => a.sale.number).join(", ")}`,
      amountCents: -p.amountCents,
      href: `/invoices/payments/${p.id}`,
    })),
    ...credits.map((r) => ({
      at: r.createdAt.toISOString(),
      kind: "Credit note" as const,
      number: r.number,
      detail: r.sale.number,
      amountCents: -r.totalCents,
      href: `/sales/${r.sale.id}`,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const from = period.from?.toISOString();
  const to = period.to?.toISOString();
  let balance = 0;
  let openingCents = 0;
  const entries: StatementEntry[] = [];
  for (const e of all) {
    balance += e.amountCents;
    if (from && e.at < from) {
      openingCents = balance;
      continue;
    }
    if (to && e.at >= to) continue;
    entries.push({ ...e, balanceCents: balance });
  }
  const closingCents = entries.length > 0 ? entries[entries.length - 1].balanceCents : openingCents;
  const open = await listInvoices(db, { customerId, status: "open" });
  const aging = Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) as Record<AgingBucketName, number>;
  for (const i of open) aging[agingBucket(i.dueDate)] += i.balanceCents;
  return { customer, openingCents, entries, closingCents, open, aging };
}

export type InvoiceInfo = {
  billTo: BillTo | null;
  deliverTo: string | null;
  customerRef: string | null;
  dueDate: string | null;
  zeroRated: boolean;
  creditCents: number;
  balanceCents: number;
  status: InvoiceStatusValue;
  daysOverdue: number;
  received: { paymentId: string; number: string; receivedAt: string; methodName: string; reference: string | null; amountCents: number; voided: boolean }[];
};

/** The B2B part of an invoice: who it is billed to, terms, what is still owed, payments received. */
export async function getInvoiceInfo(db: TenantTx, saleId: string): Promise<InvoiceInfo | null> {
  const s = await db.sale.findUnique({
    where: { id: saleId },
    include: { paymentAllocations: { include: { payment: true } } },
  });
  if (!s || s.kind !== "INVOICE") return null;
  return {
    billTo: (s.billTo as BillTo | null) ?? null,
    deliverTo: s.deliverTo,
    customerRef: s.customerRef,
    dueDate: s.dueDate?.toISOString() ?? null,
    zeroRated: s.zeroRated,
    creditCents: s.creditCents,
    balanceCents: s.balanceCents,
    status: invoiceStatus(s),
    daysOverdue: s.balanceCents > 0 ? daysOverdue(s.dueDate) : 0,
    received: s.paymentAllocations
      .map((a) => ({
        paymentId: a.paymentId,
        number: a.payment.number,
        receivedAt: a.payment.receivedAt.toISOString(),
        methodName: a.payment.methodName,
        reference: a.payment.reference,
        amountCents: a.amountCents,
        voided: a.payment.voidedAt !== null,
      }))
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)),
  };
}

export type CustomerPaymentDetail = {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  outletId: string;
  outletCode: string;
  amountCents: number;
  methodName: string;
  isCash: boolean;
  reference: string | null;
  receivedAt: string;
  createdBy: string;
  drawer: { id: string; number: string; open: boolean } | null;
  voidedAt: string | null;
  voidedBy: string | null;
  voidReason: string | null;
  allocations: { saleId: string; number: string; amountCents: number }[];
};

export async function getCustomerPaymentDetail(db: TenantTx, id: string): Promise<CustomerPaymentDetail> {
  const p = await db.customerPayment.findUnique({
    where: { id },
    include: {
      customer: true,
      outlet: true,
      paymentMethod: true,
      createdBy: true,
      voidedBy: true,
      cashSession: true,
      allocations: { include: { sale: { select: { number: true } } } },
    },
  });
  if (!p) throw new NotFoundError("Payment not found");
  return {
    id: p.id,
    number: p.number,
    customerId: p.customerId,
    customerName: p.customer.name,
    outletId: p.outletId,
    outletCode: p.outlet.code,
    amountCents: p.amountCents,
    methodName: p.methodName,
    isCash: p.paymentMethod.isCash,
    reference: p.reference,
    receivedAt: p.receivedAt.toISOString(),
    createdBy: p.createdBy.name,
    drawer: p.cashSession ? { id: p.cashSession.id, number: p.cashSession.number, open: p.cashSession.status === "OPEN" } : null,
    voidedAt: p.voidedAt?.toISOString() ?? null,
    voidedBy: p.voidedBy?.name ?? null,
    voidReason: p.voidReason,
    allocations: p.allocations.map((a) => ({ saleId: a.saleId, number: a.sale.number, amountCents: a.amountCents })),
  };
}

/** "Issued from" remembers the outlet of the user's last invoice. */
export async function lastInvoiceOutletId(db: TenantTx, userId: string): Promise<string | null> {
  const last = await db.sale.findFirst({ where: { kind: "INVOICE", cashierId: userId }, orderBy: { createdAt: "desc" }, select: { outletId: true } });
  return last?.outletId ?? null;
}

/** The system "On account" method, if the shop has issued an invoice on credit (for credit notes). */
export async function findCreditPaymentMethod(db: TenantTx): Promise<{ id: string; name: string } | null> {
  const m = await db.paymentMethod.findFirst({ where: { isCredit: true }, select: { id: true, name: true } });
  return m ?? null;
}

export type InvoiceDocument = {
  id: string;
  number: string;
  outletId: string;
  issuedAt: string;
  dueDate: string | null;
  header: ReceiptHeader | null;
  billTo: BillTo | null;
  deliverTo: string | null;
  customerRef: string | null;
  notes: string | null;
  currency: string;
  taxName: string;
  taxRateBps: number;
  taxInclusive: boolean;
  zeroRated: boolean;
  /** One row per product and price; IMEIs listed under it */
  lines: { description: string; sku: string; quantity: number; unitPriceCents: number; amountCents: number; imeis: string[] }[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  /** Paid at issue + payments received since */
  paidCents: number;
  creditedCents: number;
  balanceCents: number;
  soldBy: string;
};

/** Everything printed on the A4 tax invoice / delivery order — from the invoice's own snapshot. */
export async function getInvoiceDocument(db: TenantTx, saleId: string): Promise<InvoiceDocument> {
  const s = await db.sale.findUnique({
    where: { id: saleId },
    include: {
      items: { include: { salesperson: { select: { name: true } } }, orderBy: { id: "asc" } },
      payments: { include: { paymentMethod: { select: { isCredit: true } } } },
      paymentAllocations: { include: { payment: { select: { voidedAt: true } } } },
      refunds: { include: { paymentMethod: { select: { isCredit: true } } } },
      cashier: { select: { name: true } },
    },
  });
  if (!s || s.kind !== "INVOICE") throw new NotFoundError("Invoice not found");
  const groups = new Map<string, InvoiceDocument["lines"][number]>();
  for (const item of s.items) {
    const key = `${item.variantId}|${item.unitPriceCents}|${item.discountCents}|${item.description}`;
    const amount = s.taxInclusive ? item.totalCents : item.totalCents - item.taxCents;
    const g = groups.get(key) ?? { description: item.description, sku: item.sku, quantity: 0, unitPriceCents: item.unitPriceCents, amountCents: 0, imeis: [] };
    g.quantity += item.quantity;
    g.amountCents += amount;
    if (item.imei) g.imeis.push(item.imei);
    groups.set(key, g);
  }
  const paidAtIssue = s.payments.filter((p) => !p.paymentMethod.isCredit).reduce((a, p) => a + p.amountCents, 0);
  const received = s.paymentAllocations.filter((a) => !a.payment.voidedAt).reduce((a, x) => a + x.amountCents, 0);
  const credited = s.refunds.reduce((a, r) => a + r.totalCents, 0);
  const sellers = [...new Set(s.items.map((i) => i.salesperson?.name ?? s.cashier.name))];
  return {
    id: s.id,
    number: s.number,
    outletId: s.outletId,
    issuedAt: s.createdAt.toISOString(),
    dueDate: s.dueDate?.toISOString() ?? null,
    header: parseReceiptHeader(s.receiptHeader),
    billTo: (s.billTo as BillTo | null) ?? null,
    deliverTo: s.deliverTo,
    customerRef: s.customerRef,
    notes: s.notes,
    currency: s.currency,
    taxName: s.taxName,
    taxRateBps: s.taxRateBps,
    taxInclusive: s.taxInclusive,
    zeroRated: s.zeroRated,
    lines: [...groups.values()],
    subtotalCents: s.totalCents - s.taxCents,
    taxCents: s.taxCents,
    totalCents: s.totalCents,
    paidCents: paidAtIssue + received,
    creditedCents: credited,
    balanceCents: s.balanceCents,
    soldBy: sellers.join(", "),
  };
}

export type CreditNoteDocument = {
  number: string;
  issuedAt: string;
  invoice: InvoiceDocument;
  reason: string | null;
  methodName: string;
  againstBalance: boolean;
  lines: { description: string; sku: string; imei: string | null; quantity: number; amountCents: number }[];
  totalCents: number;
  taxCents: number;
};

/** A refund of a company invoice, printed as a credit note. */
export async function getCreditNoteDocument(db: TenantTx, refundId: string): Promise<CreditNoteDocument> {
  const r = await db.refund.findUnique({
    where: { id: refundId },
    include: { paymentMethod: { select: { isCredit: true } }, items: { include: { saleItem: true } } },
  });
  if (!r) throw new NotFoundError("Credit note not found");
  const invoice = await getInvoiceDocument(db, r.saleId);
  const share = (amount: number, line: { totalCents: number; taxCents: number }) =>
    line.totalCents > 0 && line.taxCents > 0 ? Math.round((amount * line.taxCents) / line.totalCents) : 0;
  return {
    number: r.number,
    issuedAt: r.createdAt.toISOString(),
    invoice,
    reason: r.reason,
    methodName: r.methodName,
    againstBalance: r.paymentMethod.isCredit,
    lines: r.items.map((i) => ({ description: i.saleItem.description, sku: i.saleItem.sku, imei: i.saleItem.imei, quantity: i.quantity, amountCents: i.amountCents })),
    totalCents: r.totalCents,
    taxCents: r.items.reduce((a, i) => a + share(i.amountCents, i.saleItem), 0),
  };
}

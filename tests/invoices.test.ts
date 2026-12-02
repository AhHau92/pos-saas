/**
 * Company invoices (B2B): status, aging and how a payment is spread over invoices. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { agingBucket, allocateCustomerPayment, daysOverdue, invoiceStatus } from "../src/modules/sales/invoices";

// due dates are the start of the last day to pay (Singapore midnight = 16:00 UTC the day before)
const due = new Date("2026-11-30T16:00:00Z"); // 1 Dec 2026, 00:00 in Singapore
const at = (iso: string) => new Date(iso);

test("invoices: status from what is still owed and the due date", () => {
  const onDueDay = at("2026-12-01T10:00:00Z"); // 1 Dec, 6 pm Singapore
  assert.equal(invoiceStatus({ balanceCents: 0, creditCents: 5000, dueDate: due }, at("2027-03-01T00:00:00Z")), "PAID");
  assert.equal(invoiceStatus({ balanceCents: 5000, creditCents: 5000, dueDate: due }, onDueDay), "UNPAID");
  assert.equal(invoiceStatus({ balanceCents: 2000, creditCents: 5000, dueDate: due }, onDueDay), "PARTLY_PAID");
  // the due date is the last day to pay: overdue from the next day
  assert.equal(invoiceStatus({ balanceCents: 2000, creditCents: 5000, dueDate: due }, at("2026-12-01T16:00:00Z")), "OVERDUE");
  assert.equal(invoiceStatus({ balanceCents: 5000, creditCents: 5000, dueDate: null }, at("2030-01-01T00:00:00Z")), "UNPAID");
  // ISO strings work too (client components get JSON)
  assert.equal(invoiceStatus({ balanceCents: 1, creditCents: 5000, dueDate: due.toISOString() }, at("2026-12-05T00:00:00Z")), "OVERDUE");
});

test("invoices: days late and aging buckets", () => {
  assert.equal(daysOverdue(null), 0);
  assert.equal(daysOverdue(due, at("2026-11-20T00:00:00Z")), 0);
  assert.equal(daysOverdue(due, at("2026-12-01T15:59:00Z")), 0);
  assert.equal(daysOverdue(due, at("2026-12-01T16:00:00Z")), 1);
  assert.equal(agingBucket(due, at("2026-11-20T00:00:00Z")), "Not due");
  assert.equal(agingBucket(due, at("2026-12-01T16:00:00Z")), "1–30 days");
  assert.equal(agingBucket(due, at("2026-12-30T16:00:00Z")), "1–30 days"); // 30 days
  assert.equal(agingBucket(due, at("2026-12-31T16:00:00Z")), "31–60 days"); // 31 days
  assert.equal(agingBucket(due, at("2027-02-28T16:00:00Z")), "61–90 days"); // 90 days
  assert.equal(agingBucket(due, at("2027-03-01T16:00:00Z")), "Over 90 days"); // 91 days
  assert.equal(agingBucket(null), "Not due");
});

test("invoices: a payment goes to the oldest due first, never more than an invoice owes", () => {
  const invoices = [
    { id: "b", balanceCents: 30000, dueDate: at("2026-12-15T16:00:00Z"), createdAt: at("2026-11-15T03:00:00Z") },
    { id: "a", balanceCents: 10000, dueDate: at("2026-11-30T16:00:00Z"), createdAt: at("2026-11-01T03:00:00Z") },
    { id: "c", balanceCents: 5000, dueDate: null, createdAt: at("2026-11-20T03:00:00Z") },
  ];
  assert.deepEqual(allocateCustomerPayment(25000, invoices.slice(0, 2)), {
    allocations: [
      { saleId: "a", amountCents: 10000 },
      { saleId: "b", amountCents: 15000 },
    ],
    leftCents: 0,
  });
  // no due date: by the day it was issued (c: 20 Nov, before a is due)
  assert.deepEqual(allocateCustomerPayment(45000, invoices).allocations, [
    { saleId: "c", amountCents: 5000 },
    { saleId: "a", amountCents: 10000 },
    { saleId: "b", amountCents: 30000 },
  ]);
  // more than they owe: the rest is left over (the service refuses it)
  assert.equal(allocateCustomerPayment(50000, invoices).leftCents, 5000);
});

test("invoices: a payment for chosen invoices pays only those", () => {
  const invoices = [
    { id: "a", balanceCents: 10000, dueDate: null, createdAt: at("2026-11-01T03:00:00Z") },
    { id: "b", balanceCents: 30000, dueDate: null, createdAt: at("2026-11-15T03:00:00Z") },
  ];
  assert.deepEqual(allocateCustomerPayment(20000, invoices, [{ saleId: "b", amountCents: 20000 }]), {
    allocations: [{ saleId: "b", amountCents: 20000 }],
    leftCents: 0,
  });
  // asking for more than an invoice owes, or an unknown invoice: what cannot be placed is left over
  assert.deepEqual(allocateCustomerPayment(20000, invoices, [{ saleId: "a", amountCents: 15000 }, { saleId: "x", amountCents: 5000 }]), {
    allocations: [{ saleId: "a", amountCents: 10000 }],
    leftCents: 10000,
  });
  // the same invoice twice adds up, still capped
  assert.deepEqual(allocateCustomerPayment(12000, invoices, [{ saleId: "a", amountCents: 6000 }, { saleId: "a", amountCents: 6000 }]).allocations, [
    { saleId: "a", amountCents: 10000 },
  ]);
});

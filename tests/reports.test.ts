import assert from "node:assert/strict";
import { test } from "node:test";
import type { TenantTx } from "../src/lib/db/tenant";
import { getSalesReport, refundTaxShare } from "../src/modules/reports/sales-report";
import { daysBetween } from "../src/lib/time";

process.env.TZ = "Asia/Singapore";

const product = (
  category: string | null,
  brand: string | null,
  type: "SERIALIZED" | "NON_SERIALIZED" | "SERVICE" = "NON_SERIALIZED",
  condition: "NEW" | "USED" | "REFURBISHED" = "NEW",
) => ({
  condition,
  product: { type, category: category ? { name: category } : null, brand: brand ? { name: brand } : null },
});

// $1,090 phone (GST 9/109 = $90, cost $800) + $35 charger (GST ≈ $2.89, cost $10) on 1 Dec,
// a $50 case on 2 Dec at TPY; the charger is refunded (back to stock) on 2 Dec.
const phoneLine = { variantId: "v-phone", description: "iPhone 16 128GB", sku: "IP16-128", quantity: 1, totalCents: 109000, taxCents: 9000, unitCostCents: 80000, variant: product("Phones", "Apple", "SERIALIZED") };
const chargerLine = { variantId: "v-chg", description: "20W charger", sku: "CHG-20", quantity: 1, totalCents: 3500, taxCents: 289, unitCostCents: 1000, variant: product("Accessories", null) };
const caseLine = { variantId: "v-case", description: "Clear case", sku: "CASE-1", quantity: 2, totalCents: 5000, taxCents: 413, unitCostCents: 500, variant: product("Accessories", null) };

const fakeDb = {
  sale: {
    findMany: async () => [
      { id: "s1", outletId: "o-hq", createdAt: new Date("2026-12-01T03:00:00Z"), discountCents: 5000, cashier: { name: "Alice" }, items: [phoneLine, chargerLine] },
      { id: "s2", outletId: "o-tpy", createdAt: new Date("2026-12-02T15:30:00Z"), discountCents: 0, cashier: { name: "Bob" }, items: [caseLine] },
    ],
  },
  refund: {
    findMany: async () => [
      {
        outletId: "o-hq",
        createdAt: new Date("2026-12-02T02:00:00Z"),
        methodName: "Cash",
        totalCents: 3500,
        exchangeCents: 0,
        sale: { cashier: { name: "Alice" } },
        items: [{ quantity: 1, amountCents: 3500, disposition: "RESTOCK", saleItem: chargerLine }],
      },
    ],
  },
  payment: {
    findMany: async () => [
      { methodName: "NETS", amountCents: 100000 },
      { methodName: "Cash", amountCents: 12500 },
      { methodName: "Cash", amountCents: 5000 },
    ],
  },
  outlet: { findMany: async () => [{ id: "o-hq", code: "HQ", name: "Headquarters" }, { id: "o-tpy", code: "TPY", name: "Toa Payoh" }] },
  // a $300 deposit taken and a $100 deposit refunded in the period; an order collected using a $500 deposit
  orderPayment: {
    findMany: async () => [
      { kind: "DEPOSIT", methodName: "Cash", amountCents: 30000, taxCents: 2477 },
      { kind: "REFUND", methodName: "Cash", amountCents: 10000, taxCents: 826 },
    ],
  },
  customerOrder: {
    findMany: async ({ where }: { where: { status: string } }) =>
      where.status === "COMPLETED"
        ? [{ payments: [{ kind: "DEPOSIT", amountCents: 50000, taxCents: 4128 }] }]
        : [{ forfeitedCents: 5000 }],
  },
} as unknown as TenantTx;

test("sales report: totals, GST, profit with a restocked refund", async () => {
  const r = await getSalesReport(fakeDb, { from: new Date("2026-12-01T00:00:00+08:00"), to: new Date("2026-12-03T00:00:00+08:00") });
  assert.equal(r.total.salesCount, 2);
  assert.equal(r.total.salesCents, 109000 + 3500 + 5000);
  assert.equal(r.total.refundsCents, 3500);
  assert.equal(r.total.netCents, 109000 + 5000);
  // GST: 9000 + 289 + 413 − 289 (refund share of the charger)
  assert.equal(r.total.taxCents, 9000 + 413);
  assert.equal(r.total.revenueCents, (109000 - 9000) + (5000 - 413));
  // cost: phone 800 + cases 2×5 (the charger went back to stock)
  assert.equal(r.total.costCents, 80000 + 1000);
  assert.equal(r.total.profitCents, r.total.revenueCents - r.total.costCents);
  assert.equal(r.total.quantity, 1 + 2);
  assert.equal(r.total.discountCents, 5000);
  assert.equal(r.total.averageSaleCents, Math.round((109000 + 3500 + 5000) / 2));
  // deposits: GST is due when a deposit is received; a collected deposit's GST was reported then
  assert.deepEqual(
    { ...r.deposits, byMethod: undefined },
    {
      receivedCents: 30000,
      receivedTaxCents: 2477,
      refundedCents: 10000,
      refundedTaxCents: 826,
      appliedCents: 50000,
      appliedTaxCents: 4128,
      forfeitedCents: 5000,
      byMethod: undefined,
    },
  );
  assert.equal(r.gstToReportCents, r.total.taxCents + 2477 - 826 - 4128);
});

test("sales report: by day uses the Singapore date, by outlet / staff / product / payments", async () => {
  const r = await getSalesReport(fakeDb, { from: new Date(0), to: new Date("2027-01-01") });
  // 2 Dec 15:30 UTC is 2 Dec 23:30 in Singapore
  assert.deepEqual(r.byDay.map((d) => d.date), ["2026-12-01", "2026-12-02"]);
  assert.equal(r.byDay[1].netCents, 5000 - 3500);
  const hq = r.byOutlet.find((o) => o.outletCode === "HQ");
  assert.equal(hq?.netCents, 109000);
  assert.equal(r.byStaff.find((s) => s.name === "Alice")?.salesCount, 1);
  assert.equal(r.byStaff.find((s) => s.name === "Alice")?.netCents, 109000);
  const charger = r.byProduct.find((p) => p.variantId === "v-chg");
  assert.equal(charger?.quantity, 0);
  assert.equal(charger?.profitCents, 0);
  assert.equal(r.byProduct[0].variantId, "v-phone");
  assert.equal(r.byCategory.find((c) => c.category === "Accessories")?.netCents, 5000);
  assert.ok(r.byBrand.some((b) => b.brand === "No brand"));
  const cash = r.payments.find((p) => p.methodName === "Cash");
  assert.deepEqual(cash, { methodName: "Cash", receivedCents: 17500, refundedCents: 3500, netCents: 14000 });
});

test("refund GST share and stock age", () => {
  assert.equal(refundTaxShare(54500, { totalCents: 109000, taxCents: 9000 }), 4500);
  assert.equal(refundTaxShare(1000, { totalCents: 1000, taxCents: 0 }), 0);
  assert.equal(daysBetween(new Date("2026-11-01T10:00:00Z"), new Date("2026-12-01T09:00:00Z")), 29);
  assert.equal(daysBetween(new Date("2026-12-02"), new Date("2026-12-01")), 0);
});

test("sales report: by type — devices new / used, accessories, repairs, services", async () => {
  const line = (sku: string, totalCents: number, taxCents: number, unitCostCents: number, variant: ReturnType<typeof product>) => ({
    variantId: `v-${sku}`,
    description: sku,
    sku,
    quantity: 1,
    totalCents,
    taxCents,
    unitCostCents,
    variant,
  });
  const usedPhone = line("IP13-USED", 54500, 4500, 40000, product("Phones", "Apple", "SERIALIZED", "USED"));
  const newPhone = line("IP16", 109000, 9000, 80000, product("Phones", "Apple", "SERIALIZED"));
  const caseLine2 = line("CASE", 2180, 180, 300, product("Accessories", null));
  const repair = line("SVC-REPAIR", 21800, 1800, 9000, product("Repairs", null, "SERVICE"));
  const setup = line("SETUP", 1090, 90, 0, product("Services", null, "SERVICE"));
  const db = {
    sale: {
      findMany: async () => [
        { id: "s1", outletId: "o-hq", createdAt: new Date("2026-12-01T03:00:00Z"), discountCents: 0, cashier: { name: "Alice" }, items: [usedPhone, newPhone, caseLine2] },
        { id: "s2", outletId: "o-hq", createdAt: new Date("2026-12-01T04:00:00Z"), discountCents: 0, cashier: { name: "Alice" }, items: [repair, setup] },
      ],
    },
    refund: { findMany: async () => [] },
    payment: { findMany: async () => [] },
    outlet: { findMany: async () => [{ id: "o-hq", code: "HQ", name: "Headquarters" }] },
    orderPayment: { findMany: async () => [] },
    customerOrder: { findMany: async () => [] },
  } as unknown as TenantTx;
  const r = await getSalesReport(db, { from: new Date(0), to: new Date("2027-01-01") });
  assert.deepEqual(
    r.byType.map((t) => [t.type, t.netCents, t.profitCents]),
    [
      ["DEVICE_NEW", 109000, 100000 - 80000],
      ["DEVICE_USED", 54500, 50000 - 40000],
      ["ACCESSORY", 2180, 2000 - 300],
      ["REPAIR", 21800, 20000 - 9000],
      ["SERVICE", 1090, 1000],
    ],
  );
  assert.equal(r.byType.find((t) => t.type === "REPAIR")?.label, "Repairs");
  // the groups add up to the total
  assert.equal(r.byType.reduce((s, t) => s + t.netCents, 0), r.total.netCents);
  assert.equal(r.byType.reduce((s, t) => s + t.profitCents, 0), r.total.profitCents);
});

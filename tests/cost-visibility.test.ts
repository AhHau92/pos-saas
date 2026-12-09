/**
 * Who receives costs from searches and lookups (product search, IMEI lookup, units at an outlet, invoice lookup).
 * Run: npm test
 */
import assert from "node:assert/strict";
import test from "node:test";
import { accessOf, canSeeCosts, DEFAULT_ROLES, OWNER_ACCESS, withoutCosts } from "../src/lib/auth/permissions";

const roleAccess = (legacy: "OWNER" | "MANAGER" | "CASHIER") => accessOf(DEFAULT_ROLES.find((r) => r.legacy === legacy));
const rows = [
  { id: "a", costCents: 12345, priceCents: 20000 },
  { id: "b", costCents: 500, priceCents: 900 },
];

test("the default cashier gets no costs", () => {
  const cashier = roleAccess("CASHIER");
  assert.equal(canSeeCosts(cashier), false);
  const out = withoutCosts(cashier, rows);
  assert.deepEqual(
    out.map((r) => r.costCents),
    [0, 0],
  );
  // everything else stays as it was
  assert.deepEqual(
    out.map((r) => [r.id, r.priceCents]),
    [
      ["a", 20000],
      ["b", 900],
    ],
  );
  // the rows passed in are not changed
  assert.equal(rows[0].costCents, 12345);
});

test("owner and manager get costs", () => {
  assert.equal(canSeeCosts(OWNER_ACCESS), true);
  assert.equal(canSeeCosts(roleAccess("MANAGER")), true);
  assert.equal(withoutCosts(roleAccess("MANAGER"), rows), rows);
});

test("any work that shows costs is enough: reports, purchasing, adjustments, repair costs", () => {
  for (const p of ["reports.view", "purchasing.view", "purchasing.manage", "inventory.adjust", "repairs.viewCost"]) {
    assert.equal(canSeeCosts(accessOf({ isOwner: false, permissions: ["pos.sell", p] })), true, p);
  }
  for (const p of ["pos.sell", "products.manage", "transfers.manage", "invoices.manage", "inventory.count"]) {
    assert.equal(canSeeCosts(accessOf({ isOwner: false, permissions: [p] })), false, p);
  }
  assert.equal(canSeeCosts(null), false);
});

/**
 * Stocktake rules, warranty on sales and which IMEI units may get a new cost. Run: npm test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyStocktakeScan,
  extraActionsFor,
  isStocktakeExtra,
  missingActionsFor,
  quantityDifference,
  stocktakeScopeLabel,
} from "../src/modules/inventory/stocktake";
import { COST_CHANGEABLE, UNIT_STATUSES, type UnitStatus } from "../src/modules/inventory/unit-state";
import { DEFAULT_WARRANTY, warrantyDaysFor, warrantyState, warrantyText, warrantyUntil } from "../src/modules/sales/warranty";

const HQ = "hq";

test("stocktake: what a scanned unit means", () => {
  const at = (status: UnitStatus, outletId = HQ, inScope = true) => classifyStocktakeScan({ status, outletId, inScope }, HQ);
  assert.equal(classifyStocktakeScan(null, HQ), "NOT_IN_SYSTEM");
  assert.equal(at("IN_STOCK"), "COUNTED");
  assert.equal(at("RESERVED"), "COUNTED");
  assert.equal(at("ON_HOLD"), "COUNTED");
  assert.equal(at("DEFECTIVE"), "COUNTED");
  assert.equal(at("IN_STOCK", HQ, false), "OUT_OF_SCOPE");
  assert.equal(at("IN_STOCK", "tpy"), "OTHER_OUTLET");
  assert.equal(at("IN_REPAIR"), "IN_REPAIR");
  assert.equal(at("IN_REPAIR", "tpy"), "OTHER_OUTLET");
  assert.equal(at("IN_TRANSIT"), "IN_TRANSIT");
  assert.equal(at("SOLD"), "SOLD");
  assert.equal(at("WRITTEN_OFF", "tpy"), "WRITTEN_OFF");
  assert.equal(at("RETURNED"), "RETURNED");
  assert.equal(isStocktakeExtra("COUNTED"), false);
  assert.equal(isStocktakeExtra("OUT_OF_SCOPE"), false);
  assert.equal(isStocktakeExtra("SOLD"), true);
});

test("stocktake: what can be done with units not found / not expected", () => {
  assert.deepEqual(missingActionsFor("IN_STOCK"), ["KEEP", "HOLD", "WRITE_OFF"]);
  assert.deepEqual(missingActionsFor("ON_HOLD"), ["KEEP", "WRITE_OFF"]);
  assert.deepEqual(missingActionsFor("DEFECTIVE"), ["KEEP", "WRITE_OFF"]);
  // a reserved phone belongs to a customer order: sort out the order first
  assert.deepEqual(missingActionsFor("RESERVED"), ["KEEP"]);
  assert.deepEqual(extraActionsFor("NOT_IN_SYSTEM"), ["NONE", "ADD"]);
  assert.deepEqual(extraActionsFor("WRITTEN_OFF"), ["NONE", "ADD_BACK"]);
  assert.deepEqual(extraActionsFor("OTHER_OUTLET"), ["NONE"]);
  assert.deepEqual(extraActionsFor("SOLD"), ["NONE"]);
});

test("stocktake: accessory difference is counted against the stock at the moment of counting", () => {
  assert.equal(quantityDifference({ countedQty: 8, systemQty: 10 }), -2);
  assert.equal(quantityDifference({ countedQty: 3, systemQty: 0 }), 3);
  assert.equal(stocktakeScopeLabel({ countSerialized: true, countQuantity: true }), "Everything");
  assert.equal(stocktakeScopeLabel({ countSerialized: true, countQuantity: false, categoryName: "Phones", brandName: "Apple" }), "IMEI items · Phones · Apple");
  assert.equal(stocktakeScopeLabel({ countSerialized: false, countQuantity: true }), "Accessories");
});

test("warranty: days by condition, product override, none for services", () => {
  const phone = { type: "SERIALIZED", warrantyDays: null };
  assert.equal(warrantyDaysFor(phone, "NEW", DEFAULT_WARRANTY), 365);
  assert.equal(warrantyDaysFor(phone, "USED", DEFAULT_WARRANTY), 30);
  assert.equal(warrantyDaysFor(phone, "REFURBISHED", DEFAULT_WARRANTY), 90);
  assert.equal(warrantyDaysFor({ type: "NON_SERIALIZED", warrantyDays: null }, "NEW", DEFAULT_WARRANTY), null, "accessories: none by default");
  assert.equal(warrantyDaysFor({ type: "NON_SERIALIZED", warrantyDays: 7 }, "NEW", DEFAULT_WARRANTY), 7, "own warranty");
  assert.equal(warrantyDaysFor({ type: "SERIALIZED", warrantyDays: 0 }, "USED", DEFAULT_WARRANTY), null, "0 = none");
  assert.equal(warrantyDaysFor({ type: "SERVICE", warrantyDays: 90 }, "NEW", DEFAULT_WARRANTY), null);
  assert.equal(warrantyDaysFor({ type: "SERIALIZED", warrantyDays: null, isSystem: true }, "NEW", DEFAULT_WARRANTY), null);
});

test("warranty: the last day, and the state on a given day (Singapore time)", () => {
  // sold 2 Dec 2026, 3 pm Singapore, 30 days → until 1 Jan 2027 (start of that day = 31 Dec 16:00 UTC)
  const sold = new Date("2026-12-02T07:00:00Z");
  const until = warrantyUntil(sold, 30);
  assert.equal(until.toISOString(), "2026-12-31T16:00:00.000Z");
  assert.deepEqual(warrantyState(until, new Date("2026-12-30T04:00:00Z")), { state: "ACTIVE", daysLeft: 2, daysAgo: 0 });
  assert.equal(warrantyText(warrantyState(until, new Date("2027-01-01T15:00:00Z"))), "Last day of warranty");
  assert.deepEqual(warrantyState(until, new Date("2027-01-01T16:30:00Z")), { state: "EXPIRED", daysLeft: 0, daysAgo: 1 });
  assert.equal(warrantyText(warrantyState(until, new Date("2027-01-04T04:00:00Z"))), "Warranty ended 3 days ago");
  assert.equal(warrantyText(warrantyState(null)), "No warranty");
  assert.equal(warrantyText(warrantyState(until.toISOString(), new Date("2026-12-31T04:00:00Z"))), "In warranty · 1 day left");
});

test("change cost: only stock we still have (not sold, written off, returned or in transit)", () => {
  assert.deepEqual([...COST_CHANGEABLE].sort(), ["DEFECTIVE", "IN_REPAIR", "IN_STOCK", "ON_HOLD", "RESERVED"]);
  const gone: UnitStatus[] = ["SOLD", "WRITTEN_OFF", "RETURNED", "IN_TRANSIT"];
  assert.deepEqual(
    UNIT_STATUSES.filter((s) => !COST_CHANGEABLE.includes(s)).sort(),
    [...gone].sort(),
  );
});

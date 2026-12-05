/**
 * "Enter invoice costs" on a goods receipt: how much of a delivery of accessories is still in stock, and the average
 * cost once that part is re-valued. Run: npm test
 */
import assert from "node:assert/strict";
import test from "node:test";
import { deliveryStillInStock, revaluedAverage } from "../src/modules/inventory/costing";

test("delivery still in stock: first in, first out", () => {
  // 20 came, nothing else since, 35 on hand → all 20 of them are still here
  assert.equal(deliveryStillInStock({ received: 20, onHand: 35, laterIncoming: 0 }), 20);
  // 20 came, 15 sold → 5 on hand, all from this delivery
  assert.equal(deliveryStillInStock({ received: 20, onHand: 5, laterIncoming: 0 }), 5);
  // 20 came, 15 sold, then 50 more came → 55 on hand, only 5 of them are from this delivery
  assert.equal(deliveryStillInStock({ received: 20, onHand: 55, laterIncoming: 50 }), 5);
  // everything sold, or more came later than is on hand
  assert.equal(deliveryStillInStock({ received: 20, onHand: 0, laterIncoming: 0 }), 0);
  assert.equal(deliveryStillInStock({ received: 20, onHand: 30, laterIncoming: 40 }), 0);
});

test("re-valued average cost", () => {
  // 5 at 0.00 + 50 at 12.00 → 10.91; the 5 really cost 12.00 → 12.00
  const average = Math.round((5 * 0 + 50 * 1200) / 55);
  assert.equal(revaluedAverage({ averageCents: average, onHand: 55, quantity: 5, deltaCents: 1200 }), 1200);
  // a cost typed too high comes down, never below 0
  assert.equal(revaluedAverage({ averageCents: 1500, onHand: 10, quantity: 10, deltaCents: -300 }), 1200);
  assert.equal(revaluedAverage({ averageCents: 100, onHand: 10, quantity: 10, deltaCents: -500 }), 0);
  // nothing in stock / nothing of the delivery left: the average stays
  assert.equal(revaluedAverage({ averageCents: 800, onHand: 0, quantity: 0, deltaCents: 400 }), 800);
  assert.equal(revaluedAverage({ averageCents: 800, onHand: 12, quantity: 0, deltaCents: 400 }), 800);
});

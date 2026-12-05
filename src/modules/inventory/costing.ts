/**
 * Cost corrections of quantity items ("Enter invoice costs" on a goods receipt). Pure — unit tested.
 * Quantity items have one average cost per product variant; which pieces of a delivery were sold is not known,
 * so the part of a delivery still in stock is estimated first-in-first-out.
 */

/** How many of a delivery are (estimated) still in stock: what is on hand now, minus what came in after it, at most what it brought. */
export function deliveryStillInStock(input: { received: number; onHand: number; laterIncoming: number }): number {
  return Math.max(0, Math.min(input.received, input.onHand - input.laterIncoming));
}

/** The average cost when `quantity` of the `onHand` pieces turn out to cost `deltaCents` more (or less) each. */
export function revaluedAverage(input: { averageCents: number; onHand: number; quantity: number; deltaCents: number }): number {
  if (input.onHand <= 0 || input.quantity <= 0) return input.averageCents;
  return Math.max(0, Math.round((input.onHand * input.averageCents + input.quantity * input.deltaCents) / input.onHand));
}

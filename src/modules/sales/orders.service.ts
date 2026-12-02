/**
 * Customer orders with a deposit — two separate kinds (own pages and numbers):
 *  - RESERVE (reservation, RSV-…): items in stock, set aside now — a phone by its IMEI (RESERVED, only this order can
 *    sell it), a quantity product (case, charger …) taken off sale (HOLD);
 *  - PREORDER (pre-order, PRE-…): models not in stock yet — when one arrives its phone is assigned (IMEI) or its
 *    quantity set aside, on the pre-order.
 * All items are collected together at the POS, where the deposit is a payment on the sale. While the order is open,
 * items can be added / removed / re-priced and the keep-until date changed — the deposits stay (OrderChange log).
 * Cancelling (manager) refunds the deposit or keeps it — the manager decides.
 * GST on a part-payment deposit is accounted when it is received (IRAS): each payment stores its GST share.
 * See docs/04-business-flows.md §12.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { formatMoney } from "@/lib/money";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { formatDate, parseDateInput, startOfDay } from "@/lib/time";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput } from "@/lib/validation";
import { findUnitByIdentifier, holdStock, releaseStock, setUnitStatus, UNIT_STATUS_LABELS, type DocumentRef } from "@/modules/inventory";
import { getOutletTax } from "@/modules/outlets";
import { variantLabel } from "@/modules/products";
import { getBusinessProfile } from "@/modules/settings";
import { cashSessionFor } from "./cash.service";
import { resolveSaleCustomer, saleCustomerSchema } from "./customers.service";
import { depositTax, netDeposit, ORDER_KIND_LABELS, orderSummary, orderTotal, type OrderKindValue } from "./orders";
import { loadTenderMethod } from "./payment-methods.service";

const paymentSchema = z.object({
  paymentMethodId: idSchema,
  amountCents: centsSchema.refine((v) => v > 0, "Enter the deposit amount"),
  reference: optionalText(80),
});

/** Reservation: a phone in stock — reserve this IMEI / serial now. */
const unitItemSchema = z.object({ kind: z.literal("unit"), identifier: z.string().trim().min(1).max(40), unitPriceCents: centsSchema });
/**
 * A product. Reservation: a quantity product, set aside from stock now. Pre-order: any model (phones get their IMEI
 * when they arrive, one line per phone; quantity products are set aside when they arrive).
 */
const variantItemSchema = z.object({
  kind: z.literal("variant"),
  variantId: idSchema,
  quantity: z.number().int().min(1).max(99),
  unitPriceCents: centsSchema,
});
/** Change order: an item already on the order (new price / quantity) */
const existingItemSchema = z.object({
  kind: z.literal("existing"),
  id: idSchema,
  quantity: z.number().int().min(1).max(99),
  unitPriceCents: centsSchema,
});

const newItemSchema = z.discriminatedUnion("kind", [unitItemSchema, variantItemSchema]);
type NewItem = z.infer<typeof newItemSchema>;

const createSchema = z.object({
  kind: z.enum(["RESERVE", "PREORDER"]),
  customer: saleCustomerSchema,
  items: z.array(newItemSchema).min(1, "Add at least one item").max(30, "At most 30 items per order"),
  holdUntil: optionalText(10),
  notes: optionalText(500),
  deposit: paymentSchema,
});

const orderRef = (order: { id: string; number: string }): DocumentRef => ({ refType: "RESERVATION", refId: order.id, refNo: order.number });

async function lockOrder(tx: TenantTx, id: string) {
  await tx.$queryRaw`SELECT id FROM "CustomerOrder" WHERE id = ${id} FOR UPDATE`;
  const order = await tx.customerOrder.findUnique({
    where: { id },
    include: {
      payments: true,
      customer: true,
      items: {
        include: { stockUnit: true, variant: { include: { product: true } } },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      },
    },
  });
  if (!order) throw new NotFoundError("Order not found");
  return order;
}

type LockedOrder = Awaited<ReturnType<typeof lockOrder>>;
type OrderItemRow = LockedOrder["items"][number];

const kindName = (kind: OrderKindValue) => ORDER_KIND_LABELS[kind].toLowerCase();

function assertOpenHere(ctx: ServiceContext, order: { number: string; kind: OrderKindValue; status: string; outletId: string }, action: string) {
  if (order.status !== "OPEN") throw new ConflictError(`${order.number} is ${order.status === "COMPLETED" ? "collected" : "cancelled"}`);
  if (order.outletId !== ctx.outletId) throw new ValidationError(`Switch to the ${kindName(order.kind)}'s outlet to ${action}`);
}

function readHoldUntil(value: string | null | undefined): Date | null {
  if (!emptyToNull(value)) return null;
  const date = parseDateInput(value!);
  if (!date) throw new ValidationError("Keep until: choose a valid date");
  return date;
}

function assertNotPast(date: Date | null) {
  if (date && date < startOfDay(new Date())) throw new ValidationError("Keep until: choose today or a later date");
}

async function recordDeposit(
  tx: TenantTx,
  ctx: ServiceContext,
  order: { id: string; outletId: string },
  payment: z.infer<typeof paymentSchema>,
  kind: "DEPOSIT" | "REFUND",
) {
  const method = await loadTenderMethod(tx, payment.paymentMethodId);
  const profile = await getBusinessProfile(tx);
  const tax = await getOutletTax(tx, order.outletId, profile);
  // cash in / out goes through this outlet's open drawer
  const cashSessionId = await cashSessionFor(tx, order.outletId, { kind: kind === "DEPOSIT" ? "deposit" : "refund", isCash: method.isCash });
  await tx.orderPayment.create({
    data: {
      orderId: order.id,
      kind,
      paymentMethodId: method.id,
      methodName: method.name,
      amountCents: payment.amountCents,
      taxCents: depositTax(payment.amountCents, tax.taxRateBps),
      reference: emptyToNull(payment.reference),
      cashSessionId,
      createdById: ctx.userId,
    },
  });
}

// ───────────────────────── items ─────────────────────────

/** A new item, checked but not reserved yet. */
type ResolvedItem = {
  variantId: string;
  /** phone to reserve now */
  stockUnitId: string | null;
  identifier: string | null;
  serialized: boolean;
  quantity: number;
  /** quantity products: how many to set aside now */
  reserve: number;
  description: string;
  unitPriceCents: number;
};

function itemText(item: { description: string; serialized: boolean; identifier: string | null; quantity: number; reserved: number }): string {
  if (item.serialized) return `${item.description} (${item.identifier ?? "pre-order"})`;
  return `${item.description} × ${item.quantity}${item.reserved > 0 ? "" : " (pre-order)"}`;
}

function rowText(item: OrderItemRow): string {
  return itemText({
    description: item.description,
    serialized: item.variant.product.type === "SERIALIZED",
    identifier: item.stockUnit ? (item.stockUnit.imei ?? item.stockUnit.serialNumber) : null,
    quantity: item.quantity,
    reserved: item.reservedQuantity,
  });
}

/**
 * Checks new items. Reservation: phones by IMEI, in stock at the order's outlet; quantity products set aside now.
 * Pre-order: models only (nothing is taken from stock now). Products must be active and not services.
 */
async function resolveItems(tx: TenantTx, outletId: string, kind: OrderKindValue, inputs: NewItem[], taken: Set<string>): Promise<ResolvedItem[]> {
  const out: ResolvedItem[] = [];
  for (const input of inputs) {
    if (input.kind === "unit") {
      if (kind === "PREORDER") {
        throw new ValidationError("A pre-order is for items not in stock yet — to keep a phone that is here, make a reservation");
      }
      const unit = await findUnitByIdentifier(tx, input.identifier);
      if (!unit) throw new NotFoundError(`${input.identifier} was not found`);
      const name = unit.imei ?? unit.serialNumber ?? input.identifier;
      if (taken.has(unit.id)) throw new ValidationError(`${name} is on the order twice`);
      if (unit.status !== "IN_STOCK") {
        throw new ConflictError(`${name} is ${UNIT_STATUS_LABELS[unit.status].toLowerCase()}${unit.statusNote ? ` (${unit.statusNote})` : ""} — it cannot be reserved`);
      }
      if (unit.outletId !== outletId) throw new ConflictError(`${name} is at ${unit.outlet.code} — reserve it there, or transfer it first`);
      if (!unit.variant.isActive || !unit.variant.product.isActive) throw new ValidationError(`${name}: this product is inactive`);
      if (unit.variant.product.priceAtSale && input.unitPriceCents === 0) throw new ValidationError(`${name}: enter its price (no fixed price)`);
      taken.add(unit.id);
      out.push({
        variantId: unit.variantId,
        stockUnitId: unit.id,
        identifier: name,
        serialized: true,
        quantity: 1,
        reserve: 0,
        description: variantLabel(unit.variant.product.name, unit.variant),
        unitPriceCents: input.unitPriceCents,
      });
      continue;
    }
    const variant = await tx.productVariant.findUnique({ where: { id: input.variantId }, include: { product: true } });
    if (!variant || !variant.isActive || !variant.product.isActive) throw new ValidationError("Choose an active product");
    if (variant.product.type === "SERVICE" || variant.product.isSystem) throw new ValidationError(`${variant.product.name}: services cannot be ordered with a deposit`);
    const description = variantLabel(variant.product.name, variant);
    if (variant.product.priceAtSale && input.unitPriceCents === 0) throw new ValidationError(`${description}: enter its price (no fixed price)`);
    if (variant.product.type === "SERIALIZED") {
      if (kind === "RESERVE") throw new ValidationError(`${description}: scan or choose the phone (IMEI) to reserve — or make a pre-order`);
      // one line per phone — each gets its IMEI when it arrives
      for (let i = 0; i < input.quantity; i++) {
        out.push({ variantId: variant.id, stockUnitId: null, identifier: null, serialized: true, quantity: 1, reserve: 0, description, unitPriceCents: input.unitPriceCents });
      }
    } else {
      out.push({
        variantId: variant.id,
        stockUnitId: null,
        identifier: null,
        serialized: false,
        quantity: input.quantity,
        // a reservation takes the quantity off sale now; a pre-order when it arrives
        reserve: kind === "RESERVE" ? input.quantity : 0,
        description,
        unitPriceCents: input.unitPriceCents,
      });
    }
  }
  return out;
}

/** Saves new items: reserves their phones / sets their quantities aside (stock changes in the same transaction). */
async function addItems(
  tx: TenantTx,
  ctx: ServiceContext,
  order: { id: string; number: string; outletId: string },
  customerName: string,
  items: ResolvedItem[],
  firstSortOrder: number,
): Promise<void> {
  let sortOrder = firstSortOrder;
  for (const item of items) {
    if (item.stockUnitId) {
      await setUnitStatus(tx, {
        stockUnitId: item.stockUnitId,
        to: "RESERVED",
        from: ["IN_STOCK"],
        outletId: order.outletId,
        statusNote: `${order.number} · ${customerName}`,
        ref: orderRef(order),
        userId: ctx.userId,
        note: `Reserved for ${customerName}`,
      });
    }
    if (item.reserve > 0) {
      await holdStock(tx, {
        outletId: order.outletId,
        variantId: item.variantId,
        quantity: item.reserve,
        ref: orderRef(order),
        userId: ctx.userId,
        note: `Set aside for ${customerName} (${order.number})`,
      });
    }
    await tx.customerOrderItem.create({
      data: {
        orderId: order.id,
        variantId: item.variantId,
        stockUnitId: item.stockUnitId,
        quantity: item.quantity,
        reservedQuantity: item.reserve,
        description: item.description,
        unitPriceCents: item.unitPriceCents,
        sortOrder: sortOrder++,
      },
    });
  }
}

/** Puts an item's reserved phone / set-aside quantity back on sale. */
async function releaseItem(tx: TenantTx, ctx: ServiceContext, order: LockedOrder, item: OrderItemRow, note: string): Promise<void> {
  if (item.stockUnitId) {
    await setUnitStatus(tx, { stockUnitId: item.stockUnitId, to: "IN_STOCK", from: ["RESERVED"], ref: orderRef(order), userId: ctx.userId, note });
  }
  if (item.reservedQuantity > 0) {
    await releaseStock(tx, { outletId: order.outletId, variantId: item.variantId, quantity: item.reservedQuantity, ref: orderRef(order), userId: ctx.userId, note });
  }
}

// ───────────────────────── create ─────────────────────────

export async function createOrder(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "orders.create");
  const data = parseInput(createSchema, input);
  const holdUntil = readHoldUntil(data.holdUntil);
  assertNotPast(holdUntil);
  const total = orderTotal(data.items.map((i) => ({ quantity: i.kind === "unit" ? 1 : i.quantity, unitPriceCents: i.unitPriceCents })));
  if (data.deposit.amountCents > total) throw new ValidationError("The deposit is more than the price");

  return ctx.db.$transaction(
    async (tx) => {
      const outlet = await tx.outlet.findUnique({ where: { id: ctx.outletId } });
      if (!outlet || !outlet.isActive) throw new ValidationError("Current outlet is not active");
      const customerId = await resolveSaleCustomer(tx, data.customer);
      if (!customerId) throw new ValidationError("Enter the customer's name and phone number");
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });
      if (!customer.phone) throw new ValidationError("Enter the customer's phone number — needed to contact them when the order is ready");

      const items = await resolveItems(tx, outlet.id, data.kind, data.items, new Set());
      const number = await nextDocumentNumber(tx, data.kind === "PREORDER" ? "PRE" : "RSV");
      const order = await tx.customerOrder.create({
        data: {
          number,
          kind: data.kind,
          outletId: outlet.id,
          customerId,
          description: orderSummary(items),
          priceCents: orderTotal(items),
          holdUntil,
          notes: emptyToNull(data.notes),
          createdById: ctx.userId,
        },
      });
      await addItems(tx, ctx, order, customer.name, items, 0);
      await recordDeposit(tx, ctx, order, data.deposit, "DEPOSIT");
      return { id: order.id, number };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

/** Another deposit payment (the total stays ≤ the price). */
export async function addOrderDeposit(ctx: ServiceContext, orderId: string, input: unknown): Promise<{ ok: true }> {
  assertCan(ctx, "orders.create");
  const data = parseInput(paymentSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertOpenHere(ctx, order, "take a deposit");
    if (netDeposit(order.payments) + data.amountCents > order.priceCents) throw new ValidationError("The deposits would be more than the price");
    await recordDeposit(tx, ctx, order, data, "DEPOSIT");
    return { ok: true as const };
  });
}

// ───────────────────────── item arrived ─────────────────────────

const assignSchema = z.object({ itemId: idSchema, identifier: optionalText(40) });

/** An ordered item has arrived: reserve its phone (scan the IMEI) or set its quantity aside from stock. */
export async function assignOrderItem(ctx: ServiceContext, orderId: string, input: unknown): Promise<{ ok: true }> {
  assertCan(ctx, "orders.create");
  const data = parseInput(assignSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertOpenHere(ctx, order, "do this");
    if (order.kind !== "PREORDER") throw new ValidationError("Only pre-order items arrive later");
    const item = order.items.find((i) => i.id === data.itemId);
    if (!item) throw new NotFoundError("Item not found on this order");
    let summary: string;
    if (item.variant.product.type === "SERIALIZED") {
      if (item.stockUnitId) throw new ConflictError(`A phone is already reserved for ${item.description}`);
      const identifier = emptyToNull(data.identifier);
      if (!identifier) throw new ValidationError("Scan the IMEI / serial of the phone that arrived");
      const unit = await findUnitByIdentifier(tx, identifier);
      if (!unit) throw new NotFoundError(`${identifier} was not found`);
      const name = unit.imei ?? unit.serialNumber ?? identifier;
      if (unit.variantId !== item.variantId) {
        throw new ValidationError(`${name} is a ${variantLabel(unit.variant.product.name, unit.variant)}, not ${item.description}`);
      }
      await setUnitStatus(tx, {
        stockUnitId: unit.id,
        to: "RESERVED",
        from: ["IN_STOCK"],
        outletId: order.outletId,
        statusNote: `${order.number} · ${order.customer.name}`,
        ref: orderRef(order),
        userId: ctx.userId,
        note: `Reserved for ${order.customer.name} (arrived)`,
      });
      await tx.customerOrderItem.update({ where: { id: item.id }, data: { stockUnitId: unit.id } });
      summary = `Phone assigned: ${item.description} (${name})`;
    } else {
      const missing = item.quantity - item.reservedQuantity;
      if (missing <= 0) throw new ConflictError(`${item.description} is already set aside`);
      await holdStock(tx, {
        outletId: order.outletId,
        variantId: item.variantId,
        quantity: missing,
        ref: orderRef(order),
        userId: ctx.userId,
        note: `Set aside for ${order.customer.name} (${order.number})`,
      });
      await tx.customerOrderItem.update({ where: { id: item.id }, data: { reservedQuantity: item.quantity } });
      summary = `Set aside from stock: ${item.description} × ${missing}`;
    }
    await tx.orderChange.create({ data: { orderId: order.id, summary, userId: ctx.userId } });
    return { ok: true as const };
  });
}

// ───────────────────────── change ─────────────────────────

const changeSchema = z.object({
  /** The order's items after the change: existing ones (new price / quantity) and new ones; missing ones are removed */
  items: z
    .array(z.discriminatedUnion("kind", [existingItemSchema, unitItemSchema, variantItemSchema]))
    .min(1, "An order needs at least one item — cancel it instead")
    .max(30, "At most 30 items per order"),
  holdUntil: optionalText(10),
  notes: optionalText(500),
});

/**
 * Change an open order — the deposits stay on it (no refund + new deposit, same order number): add / remove items
 * (a removed phone or set-aside quantity goes back on sale), change prices and quantities, keep-until date, notes.
 * Every change is logged in OrderChange (who / when / what).
 */
export async function changeOrder(ctx: ServiceContext, orderId: string, input: unknown): Promise<{ changed: boolean; reprint: boolean }> {
  assertCan(ctx, "orders.create");
  const data = parseInput(changeSchema, input);
  const holdUntil = readHoldUntil(data.holdUntil);

  return ctx.db.$transaction(
    async (tx) => {
      const order = await lockOrder(tx, orderId);
      assertOpenHere(ctx, order, "change it");
      const profile = await getBusinessProfile(tx);
      const money = (c: number) => formatMoney(c, profile.currency);
      const changes: string[] = [];

      const keep = new Map<string, z.infer<typeof existingItemSchema>>();
      const newInputs: NewItem[] = [];
      for (const line of data.items) {
        if (line.kind !== "existing") {
          newInputs.push(line);
          continue;
        }
        if (keep.has(line.id)) throw new ValidationError("An item is listed twice");
        if (!order.items.some((i) => i.id === line.id)) throw new NotFoundError("Item not found on this order");
        keep.set(line.id, line);
      }

      // the deposits must still fit the new total — checked before anything changes
      const newTotal = orderTotal([...keep.values(), ...newInputs.map((i) => ({ quantity: i.kind === "unit" ? 1 : i.quantity, unitPriceCents: i.unitPriceCents }))]);
      const deposit = netDeposit(order.payments);
      if (deposit > newTotal) {
        throw new ValidationError(`The deposit paid (${money(deposit)}) is more than the new total (${money(newTotal)}) — cancel the order and refund instead`);
      }

      // 1. removed items go back on sale
      for (const item of order.items) {
        if (keep.has(item.id)) continue;
        await releaseItem(tx, ctx, order, item, `Removed from order ${order.number}`);
        await tx.customerOrderItem.delete({ where: { id: item.id } });
        changes.push(`Removed: ${rowText(item)}`);
      }

      // 2. items that stay: quantity / price
      for (const item of order.items) {
        const next = keep.get(item.id);
        if (!next) continue;
        const patch: { quantity?: number; reservedQuantity?: number; unitPriceCents?: number } = {};
        if (next.quantity !== item.quantity) {
          if (item.variant.product.type === "SERIALIZED") throw new ValidationError(`${item.description}: one line per phone — add or remove lines instead`);
          patch.quantity = next.quantity;
          if (item.reservedQuantity > 0) {
            // keep the set-aside quantity equal to the ordered quantity
            const diff = next.quantity - item.reservedQuantity;
            const common = { outletId: order.outletId, variantId: item.variantId, ref: orderRef(order), userId: ctx.userId };
            if (diff > 0) await holdStock(tx, { ...common, quantity: diff, note: `Set aside for ${order.customer.name} (${order.number})` });
            if (diff < 0) await releaseStock(tx, { ...common, quantity: -diff, note: `Order ${order.number}: quantity changed` });
            patch.reservedQuantity = next.quantity;
          }
          changes.push(`${item.description}: quantity ${item.quantity} → ${next.quantity}`);
        }
        if (next.unitPriceCents !== item.unitPriceCents) {
          patch.unitPriceCents = next.unitPriceCents;
          changes.push(`${item.description}: price ${money(item.unitPriceCents)} → ${money(next.unitPriceCents)}`);
        }
        if (Object.keys(patch).length > 0) await tx.customerOrderItem.update({ where: { id: item.id }, data: patch });
      }

      // 3. new items
      const taken = new Set(order.items.filter((i) => keep.has(i.id) && i.stockUnitId).map((i) => i.stockUnitId!));
      const added = await resolveItems(tx, order.outletId, order.kind, newInputs, taken);
      const nextSort = order.items.reduce((m, i) => Math.max(m, i.sortOrder), -1) + 1;
      await addItems(tx, ctx, order, order.customer.name, added, nextSort);
      for (const item of added) changes.push(`Added: ${itemText({ ...item, reserved: item.reserve })}`);

      const items = await tx.customerOrderItem.findMany({ where: { orderId: order.id }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
      const total = orderTotal(items);
      if (total !== order.priceCents) changes.push(`Total: ${money(order.priceCents)} → ${money(total)}`);

      // keep until
      if ((holdUntil?.getTime() ?? null) !== (order.holdUntil?.getTime() ?? null)) {
        assertNotPast(holdUntil);
        changes.push(`Keep until: ${order.holdUntil ? formatDate(order.holdUntil) : "no date"} → ${holdUntil ? formatDate(holdUntil) : "no date"}`);
      }
      // notes
      const notes = emptyToNull(data.notes);
      const notesChanged = notes !== order.notes;
      if (notesChanged) changes.push(notes ? `Notes: ${notes}` : "Notes removed");

      if (changes.length === 0) return { changed: false, reprint: false };
      await tx.customerOrder.update({
        where: { id: order.id },
        data: { description: orderSummary(items), priceCents: total, holdUntil, notes },
      });
      await tx.orderChange.create({ data: { orderId: order.id, summary: changes.join(" · ").slice(0, 2000), userId: ctx.userId } });
      // the deposit receipt shows the items, prices and date — give the customer a new one (not for a notes-only change)
      return { changed: true, reprint: changes.length > (notesChanged ? 1 : 0) };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

// ───────────────────────── cancel ─────────────────────────

const cancelSchema = z.object({
  /** Amount given back (0 = the shop keeps the whole deposit) */
  refundCents: centsSchema,
  paymentMethodId: idSchema.optional().nullable(),
  reference: optionalText(80),
  reason: z.string().trim().min(1, "Required").max(300),
});

/** Cancel: the manager decides how much of the deposit goes back. Reserved phones / set-aside items go back on sale. */
export async function cancelOrder(ctx: ServiceContext, orderId: string, input: unknown): Promise<{ refundedCents: number; forfeitedCents: number }> {
  assertCan(ctx, "orders.cancel");
  const data = parseInput(cancelSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    assertOpenHere(ctx, order, "cancel it");
    const deposit = netDeposit(order.payments);
    if (data.refundCents > deposit) throw new ValidationError("The refund is more than the deposit");
    if (data.refundCents > 0) {
      if (!data.paymentMethodId) throw new ValidationError("Choose how the deposit is given back");
      await recordDeposit(tx, ctx, order, { paymentMethodId: data.paymentMethodId, amountCents: data.refundCents, reference: data.reference }, "REFUND");
    }
    for (const item of order.items) await releaseItem(tx, ctx, order, item, `Order ${order.number} cancelled`);
    const forfeitedCents = deposit - data.refundCents;
    await tx.customerOrder.update({
      where: { id: order.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: ctx.userId, cancelReason: data.reason, forfeitedCents },
    });
    return { refundedCents: data.refundCents, forfeitedCents };
  });
}

// ───────────────────────── collect (POS) ─────────────────────────

/**
 * At checkout (inside the sale's transaction): checks every item of the order is in the cart, puts the reserved
 * phones / set-aside quantities back on sale so the sale lines can sell them, and returns the deposit to apply.
 */
export async function prepareOrderCollection(
  tx: TenantTx,
  ctx: ServiceContext,
  orderId: string,
  lines: { variantId: string; stockUnitId?: string | null; quantity: number }[],
): Promise<{ id: string; number: string; depositCents: number; customerId: string }> {
  const order = await lockOrder(tx, orderId);
  if (order.status !== "OPEN") throw new ConflictError(`${order.number} is ${order.status === "COMPLETED" ? "already collected" : "cancelled"}`);
  if (order.outletId !== ctx.outletId) throw new ValidationError(`${order.number} is collected at its own outlet — switch outlet first`);
  if (order.items.length === 0) throw new ValidationError(`${order.number} has no items`);

  const inCart = new Map<string, number>();
  for (const l of lines) if (!l.stockUnitId) inCart.set(l.variantId, (inCart.get(l.variantId) ?? 0) + l.quantity);
  const needed = new Map<string, { quantity: number; description: string }>();
  for (const item of order.items) {
    if (item.variant.product.type === "SERIALIZED") {
      if (!item.stockUnitId) throw new ValidationError(`${order.number}: assign the phone for ${item.description} first (it has not arrived yet)`);
      if (!lines.some((l) => l.stockUnitId === item.stockUnitId)) throw new ValidationError(`${rowText(item)} of ${order.number} is not in the cart`);
    } else {
      const n = needed.get(item.variantId);
      needed.set(item.variantId, { quantity: (n?.quantity ?? 0) + item.quantity, description: item.description });
    }
  }
  for (const [variantId, n] of needed) {
    if ((inCart.get(variantId) ?? 0) < n.quantity) throw new ValidationError(`${n.description} × ${n.quantity} of ${order.number} is not in the cart`);
  }
  for (const item of order.items) await releaseItem(tx, ctx, order, item, `Collected — order ${order.number}`);
  return { id: order.id, number: order.number, depositCents: netDeposit(order.payments), customerId: order.customerId };
}

export async function completeOrderCollection(tx: TenantTx, orderId: string, saleId: string): Promise<void> {
  await tx.customerOrder.update({ where: { id: orderId }, data: { status: "COMPLETED", saleId, completedAt: new Date() } });
}

// ───────────────────────── old data ─────────────────────────

/**
 * Orders made before orders had several items stored their one item on the order itself.
 * Copies it into CustomerOrderItem (run by `npm run tenants:sync`; safe to run again). Returns how many were copied.
 */
export async function backfillOrderItems(db: TenantTx): Promise<number> {
  const legacy = await db.customerOrder.findMany({
    where: { variantId: { not: null }, items: { none: {} } },
    select: { id: true, variantId: true, stockUnitId: true, description: true, priceCents: true },
  });
  for (const o of legacy) {
    await db.customerOrderItem.create({
      data: { orderId: o.id, variantId: o.variantId!, stockUnitId: o.stockUnitId, quantity: 1, reservedQuantity: 0, description: o.description, unitPriceCents: o.priceCents },
    });
  }
  return legacy.length;
}

/**
 * Orders made before reservations and pre-orders were separate all became RESERVE: the ones still waiting for an item
 * are pre-orders. (A reservation never has a waiting item, so this is safe to run again.) Returns how many changed.
 */
export async function classifyOrderKinds(db: TenantTx): Promise<number> {
  const rows = await db.customerOrder.findMany({
    where: { kind: "RESERVE" },
    select: {
      id: true,
      items: { select: { stockUnitId: true, quantity: true, reservedQuantity: true, variant: { select: { product: { select: { type: true } } } } } },
    },
  });
  const waiting = rows.filter((o) =>
    o.items.some((i) => (i.variant.product.type === "SERIALIZED" ? !i.stockUnitId : i.reservedQuantity < i.quantity)),
  );
  for (const o of waiting) await db.customerOrder.update({ where: { id: o.id }, data: { kind: "PREORDER" } });
  return waiting.length;
}

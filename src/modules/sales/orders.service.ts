/**
 * Customer orders: a deposit for one item — a phone in stock (reserved: RESERVED, only this order can sell it)
 * or a SKU not in stock yet (pre-order; assign the phone when it arrives). Collected at the POS, where the
 * deposit is a payment on the sale. Cancelling (manager) refunds the deposit or keeps it — the manager decides.
 * GST on a part-payment deposit is accounted when it is received (IRAS): each payment stores its GST share.
 * See docs/04-business-flows.md §12.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { formatMoney } from "@/lib/money";
import { formatDate, parseDateInput, startOfDay } from "@/lib/time";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput, requiredText } from "@/lib/validation";
import { findUnitByIdentifier, setUnitStatus, type DocumentRef } from "@/modules/inventory";
import { getOutletTax } from "@/modules/outlets";
import { variantLabel } from "@/modules/products";
import { getBusinessProfile } from "@/modules/settings";
import { cashSessionFor } from "./cash.service";
import { resolveSaleCustomer, saleCustomerSchema } from "./customers.service";
import { depositTax, netDeposit } from "./orders";
import { loadTenderMethod } from "./payment-methods.service";

const paymentSchema = z.object({
  paymentMethodId: idSchema,
  amountCents: centsSchema.refine((v) => v > 0, "Enter the deposit amount"),
  reference: optionalText(80),
});

const createSchema = z.object({
  customer: saleCustomerSchema,
  /** Reserve this phone (IMEI / serial) … */
  identifier: optionalText(40),
  /** … or pre-order this SKU */
  variantId: idSchema.optional().nullable(),
  priceCents: centsSchema,
  holdUntil: optionalText(10),
  notes: optionalText(500),
  deposit: paymentSchema,
});

const ref = (order: { id: string; number: string }): DocumentRef => ({ refType: "RESERVATION", refId: order.id, refNo: order.number });

async function lockOrder(tx: TenantTx, id: string) {
  await tx.$queryRaw`SELECT id FROM "CustomerOrder" WHERE id = ${id} FOR UPDATE`;
  const order = await tx.customerOrder.findUnique({ where: { id }, include: { payments: true, customer: true, stockUnit: true } });
  if (!order) throw new NotFoundError("Order not found");
  return order;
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

export async function createOrder(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "orders.create");
  const data = parseInput(createSchema, input);
  if (!emptyToNull(data.identifier) && !data.variantId) throw new ValidationError("Scan the phone to reserve, or choose the product to pre-order");
  if (data.deposit.amountCents > data.priceCents) throw new ValidationError("The deposit is more than the price");
  const holdUntil = emptyToNull(data.holdUntil) ? parseDateInput(data.holdUntil!) : null;
  if (emptyToNull(data.holdUntil) && !holdUntil) throw new ValidationError("Keep until: choose a valid date");
  if (holdUntil && holdUntil < startOfDay(new Date())) throw new ValidationError("Keep until: choose today or a later date");

  return ctx.db.$transaction(
    async (tx) => {
      const outlet = await tx.outlet.findUnique({ where: { id: ctx.outletId } });
      if (!outlet || !outlet.isActive) throw new ValidationError("Current outlet is not active");
      const customerId = await resolveSaleCustomer(tx, data.customer);
      if (!customerId) throw new ValidationError("Enter the customer's name and phone number");
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: customerId } });
      if (!customer.phone) throw new ValidationError("Enter the customer's phone number — needed to contact them when the order is ready");

      let unit: { id: string; variantId: string } | null = null;
      let variantId = data.variantId ?? null;
      if (emptyToNull(data.identifier)) {
        const found = await findUnitByIdentifier(tx, data.identifier!);
        if (!found) throw new NotFoundError(`${data.identifier} was not found`);
        if (found.status !== "IN_STOCK") throw new ConflictError(`${found.imei ?? found.serialNumber} is not in stock (${found.status.toLowerCase().replace("_", " ")})`);
        if (found.outletId !== ctx.outletId) throw new ConflictError(`${found.imei ?? found.serialNumber} is at ${found.outlet.code} — reserve it there, or transfer it first`);
        unit = { id: found.id, variantId: found.variantId };
        variantId = found.variantId;
      }
      const variant = await tx.productVariant.findUnique({ where: { id: variantId! }, include: { product: true } });
      if (!variant || !variant.isActive || !variant.product.isActive) throw new ValidationError("Choose an active product");
      if (variant.product.type === "SERVICE") throw new ValidationError("Services cannot be ordered with a deposit");

      const number = await nextDocumentNumber(tx, "ORD");
      const order = await tx.customerOrder.create({
        data: {
          number,
          outletId: ctx.outletId,
          customerId,
          variantId: variant.id,
          stockUnitId: unit?.id ?? null,
          description: variantLabel(variant.product.name, variant),
          priceCents: data.priceCents,
          holdUntil,
          notes: emptyToNull(data.notes),
          createdById: ctx.userId,
        },
      });
      await recordDeposit(tx, ctx, order, data.deposit, "DEPOSIT");
      if (unit) {
        await setUnitStatus(tx, {
          stockUnitId: unit.id,
          to: "RESERVED",
          from: ["IN_STOCK"],
          outletId: ctx.outletId,
          statusNote: `${number} · ${customer.name}`,
          ref: ref(order),
          userId: ctx.userId,
          note: `Reserved for ${customer.name} (deposit)`,
        });
      }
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
    if (order.status !== "OPEN") throw new ConflictError(`${order.number} is ${order.status.toLowerCase()}`);
    if (order.outletId !== ctx.outletId) throw new ValidationError("Switch to the order's outlet to take a deposit");
    if (netDeposit(order.payments) + data.amountCents > order.priceCents) throw new ValidationError("The deposits would be more than the price");
    await recordDeposit(tx, ctx, order, data, "DEPOSIT");
    return { ok: true as const };
  });
}

const assignSchema = z.object({ identifier: requiredText(40) });

/** Pre-order: the phone has arrived — reserve it for this order. */
export async function assignOrderUnit(ctx: ServiceContext, orderId: string, input: unknown): Promise<{ ok: true }> {
  assertCan(ctx, "orders.create");
  const data = parseInput(assignSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (order.status !== "OPEN") throw new ConflictError(`${order.number} is ${order.status.toLowerCase()}`);
    if (order.stockUnitId) throw new ConflictError("A phone is already reserved for this order");
    if (order.outletId !== ctx.outletId) throw new ValidationError("Switch to the order's outlet to assign the phone");
    const variant = await tx.productVariant.findUniqueOrThrow({ where: { id: order.variantId }, include: { product: true } });
    if (variant.product.type !== "SERIALIZED") throw new ValidationError("This product is not tracked by IMEI — no phone to assign");
    const unit = await findUnitByIdentifier(tx, data.identifier);
    if (!unit) throw new NotFoundError(`${data.identifier} was not found`);
    if (unit.variantId !== order.variantId) {
      throw new ValidationError(`${unit.imei ?? unit.serialNumber} is a ${variantLabel(unit.variant.product.name, unit.variant)}, not ${order.description}`);
    }
    await setUnitStatus(tx, {
      stockUnitId: unit.id,
      to: "RESERVED",
      from: ["IN_STOCK"],
      outletId: order.outletId,
      statusNote: `${order.number} · ${order.customer.name}`,
      ref: ref(order),
      userId: ctx.userId,
      note: `Reserved for ${order.customer.name} (pre-order arrived)`,
    });
    await tx.customerOrder.update({ where: { id: order.id }, data: { stockUnitId: unit.id } });
    return { ok: true as const };
  });
}

const changeSchema = z.object({
  /** keep = same item; unit = reserve another phone in stock; variant = another model (pre-order, no phone yet) */
  item: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("keep") }),
      z.object({ kind: z.literal("unit"), identifier: requiredText(40) }),
      z.object({ kind: z.literal("variant"), variantId: idSchema }),
    ])
    .optional(),
  priceCents: centsSchema,
  holdUntil: optionalText(10),
  notes: optionalText(500),
});

const unitText = (unit: { imei: string | null; serialNumber: string | null } | null) => (unit ? (unit.imei ?? unit.serialNumber ?? "") : "");

/**
 * Change an open order — the deposits stay on it (no refund + new deposit, same order number):
 * another phone / model (the old phone goes back on sale, the new one is reserved), agreed price, keep-until date, notes.
 * Every change is logged in OrderChange (who / when / what).
 */
export async function changeOrder(ctx: ServiceContext, orderId: string, input: unknown): Promise<{ changed: boolean; reprint: boolean }> {
  assertCan(ctx, "orders.create");
  const data = parseInput(changeSchema, input);
  const holdUntil = emptyToNull(data.holdUntil) ? parseDateInput(data.holdUntil!) : null;
  if (emptyToNull(data.holdUntil) && !holdUntil) throw new ValidationError("Keep until: choose a valid date");

  return ctx.db.$transaction(
    async (tx) => {
      const order = await lockOrder(tx, orderId);
      if (order.status !== "OPEN") throw new ConflictError(`${order.number} is ${order.status.toLowerCase()}`);
      if (order.outletId !== ctx.outletId) throw new ValidationError("Switch to the order's outlet to change it");
      const profile = await getBusinessProfile(tx);
      const money = (c: number) => formatMoney(c, profile.currency);
      const changes: string[] = [];

      // ── item ──
      const old = { variantId: order.variantId, stockUnitId: order.stockUnitId, description: order.description, identifier: unitText(order.stockUnit) };
      let next = old;
      const item = data.item ?? { kind: "keep" as const };
      if (item.kind === "unit") {
        const unit = await findUnitByIdentifier(tx, item.identifier);
        if (!unit) throw new NotFoundError(`${item.identifier} was not found`);
        if (unit.id !== order.stockUnitId) {
          const name = unitText(unit);
          if (unit.status !== "IN_STOCK") throw new ConflictError(`${name} is not in stock (${unit.status.toLowerCase().replace("_", " ")})`);
          if (unit.outletId !== order.outletId) throw new ConflictError(`${name} is at ${unit.outlet.code} — transfer it to this outlet first`);
          if (!unit.variant.isActive || !unit.variant.product.isActive) throw new ValidationError(`${name}: this product is inactive`);
          next = { variantId: unit.variantId, stockUnitId: unit.id, description: variantLabel(unit.variant.product.name, unit.variant), identifier: name };
        }
      } else if (item.kind === "variant") {
        const variant = await tx.productVariant.findUnique({ where: { id: item.variantId }, include: { product: true } });
        if (!variant || !variant.isActive || !variant.product.isActive) throw new ValidationError("Choose an active product");
        if (variant.product.type === "SERVICE" || variant.product.isSystem) throw new ValidationError("Services cannot be ordered with a deposit");
        if (variant.id !== order.variantId || order.stockUnitId) {
          next = { variantId: variant.id, stockUnitId: null, description: variantLabel(variant.product.name, variant), identifier: "" };
        }
      }
      const itemChanged = next.variantId !== old.variantId || next.stockUnitId !== old.stockUnitId;
      if (itemChanged) {
        const ref = { refType: "RESERVATION" as const, refId: order.id, refNo: order.number };
        // the old phone goes back on sale, then the new one is reserved for this order
        if (old.stockUnitId) {
          await setUnitStatus(tx, {
            stockUnitId: old.stockUnitId,
            to: "IN_STOCK",
            from: ["RESERVED"],
            outletId: order.outletId,
            ref,
            userId: ctx.userId,
            note: `Order ${order.number} changed to ${next.description}`,
          });
        }
        if (next.stockUnitId) {
          await setUnitStatus(tx, {
            stockUnitId: next.stockUnitId,
            to: "RESERVED",
            from: ["IN_STOCK"],
            outletId: order.outletId,
            statusNote: `${order.number} · ${order.customer.name}`,
            ref,
            userId: ctx.userId,
            note: `Reserved for ${order.customer.name} (order changed)`,
          });
        }
        const describe = (i: typeof old) => `${i.description} (${i.identifier || "pre-order"})`;
        changes.push(`Item: ${describe(old)} → ${describe(next)}`);
      }

      // ── price ──
      const deposit = netDeposit(order.payments);
      if (deposit > data.priceCents) {
        throw new ValidationError(`The deposit paid (${money(deposit)}) is more than the new price — cancel the order and refund instead`);
      }
      if (data.priceCents !== order.priceCents) changes.push(`Price: ${money(order.priceCents)} → ${money(data.priceCents)}`);

      // ── keep until ──
      if ((holdUntil?.getTime() ?? null) !== (order.holdUntil?.getTime() ?? null)) {
        if (holdUntil && holdUntil < startOfDay(new Date())) throw new ValidationError("Keep until: choose today or a later date");
        changes.push(`Keep until: ${order.holdUntil ? formatDate(order.holdUntil) : "no date"} → ${holdUntil ? formatDate(holdUntil) : "no date"}`);
      }

      // ── notes ──
      const notes = emptyToNull(data.notes);
      if (notes !== order.notes) changes.push(notes ? `Notes: ${notes}` : "Notes removed");

      if (changes.length === 0) return { changed: false, reprint: false };
      await tx.customerOrder.update({
        where: { id: order.id },
        data: { variantId: next.variantId, stockUnitId: next.stockUnitId, description: next.description, priceCents: data.priceCents, holdUntil, notes },
      });
      await tx.orderChange.create({ data: { orderId: order.id, summary: changes.join(" · ").slice(0, 1000), userId: ctx.userId } });
      // the customer's deposit receipt shows the item, price and date: give them a new one
      return { changed: true, reprint: itemChanged || data.priceCents !== order.priceCents || changes.some((c) => c.startsWith("Keep until")) };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

const cancelSchema = z.object({
  /** Amount given back (0 = the shop keeps the whole deposit) */
  refundCents: centsSchema,
  paymentMethodId: idSchema.optional().nullable(),
  reference: optionalText(80),
  reason: requiredText(300),
});

/** Cancel: the manager decides how much of the deposit goes back. The reserved phone goes back on sale. */
export async function cancelOrder(ctx: ServiceContext, orderId: string, input: unknown): Promise<{ refundedCents: number; forfeitedCents: number }> {
  assertCan(ctx, "orders.cancel");
  const data = parseInput(cancelSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const order = await lockOrder(tx, orderId);
    if (order.status !== "OPEN") throw new ConflictError(`${order.number} is ${order.status.toLowerCase()}`);
    if (order.outletId !== ctx.outletId) throw new ValidationError("Switch to the order's outlet to cancel it");
    const deposit = netDeposit(order.payments);
    if (data.refundCents > deposit) throw new ValidationError("The refund is more than the deposit");
    if (data.refundCents > 0) {
      if (!data.paymentMethodId) throw new ValidationError("Choose how the deposit is given back");
      await recordDeposit(tx, ctx, order, { paymentMethodId: data.paymentMethodId, amountCents: data.refundCents, reference: data.reference }, "REFUND");
    }
    if (order.stockUnitId) {
      await setUnitStatus(tx, {
        stockUnitId: order.stockUnitId,
        to: "IN_STOCK",
        from: ["RESERVED"],
        ref: ref(order),
        userId: ctx.userId,
        note: `Order ${order.number} cancelled`,
      });
    }
    const forfeitedCents = deposit - data.refundCents;
    await tx.customerOrder.update({
      where: { id: order.id },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledById: ctx.userId, cancelReason: data.reason, forfeitedCents },
    });
    return { refundedCents: data.refundCents, forfeitedCents };
  });
}

/**
 * At checkout (inside the sale's transaction): checks the order can be collected with these cart lines,
 * releases the reserved phone so the sale can sell it, and returns the deposit to apply as a payment.
 */
export async function prepareOrderCollection(
  tx: TenantTx,
  ctx: ServiceContext,
  orderId: string,
  lines: { variantId: string; stockUnitId?: string | null }[],
): Promise<{ id: string; number: string; depositCents: number }> {
  const order = await lockOrder(tx, orderId);
  if (order.status !== "OPEN") throw new ConflictError(`Order ${order.number} is ${order.status.toLowerCase()}`);
  if (order.outletId !== ctx.outletId) throw new ValidationError(`Order ${order.number} is collected at its own outlet — switch outlet first`);
  const variant = await tx.productVariant.findUniqueOrThrow({ where: { id: order.variantId }, include: { product: true } });
  if (variant.product.type === "SERIALIZED") {
    if (!order.stockUnitId) throw new ValidationError(`Order ${order.number}: assign the phone first (it has not arrived yet)`);
    if (!lines.some((l) => l.stockUnitId === order.stockUnitId)) throw new ValidationError(`The reserved phone of order ${order.number} is not in the cart`);
    await setUnitStatus(tx, {
      stockUnitId: order.stockUnitId,
      to: "IN_STOCK",
      from: ["RESERVED"],
      outletId: ctx.outletId,
      ref: ref(order),
      userId: ctx.userId,
      note: `Collected — order ${order.number}`,
    });
  } else if (!lines.some((l) => l.variantId === order.variantId)) {
    throw new ValidationError(`${order.description} (order ${order.number}) is not in the cart`);
  }
  return { id: order.id, number: order.number, depositCents: netDeposit(order.payments) };
}

export async function completeOrderCollection(tx: TenantTx, orderId: string, saleId: string): Promise<void> {
  await tx.customerOrder.update({ where: { id: orderId }, data: { status: "COMPLETED", saleId, completedAt: new Date() } });
}

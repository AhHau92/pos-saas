/**
 * B2B invoices (INV-…): wholesale to company customers, prices with or without GST, zero-rated exports, paid now
 * and / or on account. An invoice is a Sale of kind INVOICE, so stock, reports, refunds (= credit notes) and
 * "Sold by" work as for POS sales. Money received later is a CustomerPayment (PR-…) spread over the invoices.
 * See docs/04-business-flows.md §20.
 */
import { z } from "zod";
import { canSeeCosts } from "@/lib/auth/permissions";
import { normalizeEmail } from "@/lib/contact";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, NotFoundError, ValidationError, isPrismaError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { addDays, parseDateInput, startOfDay } from "@/lib/time";
import { centsSchema, emptyToNull, idSchema, optionalEmail, optionalText, parseInput, quantitySchema, requiredText } from "@/lib/validation";
import { issueStock, type DocumentRef } from "@/modules/inventory";
import { getOutletTax } from "@/modules/outlets";
import { variantLabel } from "@/modules/products";
import { getBusinessProfile } from "@/modules/settings";
import { listSalespeople } from "@/modules/users";
import { cashSessionFor, lockOpenCashSession } from "./cash.service";
import { normalizePhone } from "./customers.service";
import { allocateCustomerPayment, type BillTo } from "./invoices";
import { warrantyDaysFor, warrantyUntil } from "./warranty";
import { ensureCreditPaymentMethod } from "./payment-methods.service";
import { priceLines } from "./pricing";
import { buildReceiptHeader } from "./receipt";
import { newReceiptToken } from "./receipt.service";

// ───────────── company customers ─────────────

const companySchema = z.object({
  name: requiredText(120),
  contactName: optionalText(80),
  uen: optionalText(30),
  gstRegNo: optionalText(30),
  address: optionalText(400),
  country: optionalText(60),
  phone: optionalText(30),
  email: optionalEmail(),
  creditTermDays: z.number().int().min(0).max(365).optional(),
  creditLimitCents: centsSchema.optional().nullable(),
  notes: optionalText(500),
});

/** Adds a company customer, or turns an existing customer into one / edits its company details. */
export async function saveCompanyCustomer(ctx: ServiceContext, id: string | null, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "invoices.manage");
  const data = parseInput(companySchema, input);
  const values = {
    name: data.name,
    isBusiness: true,
    contactName: emptyToNull(data.contactName),
    uen: emptyToNull(data.uen)?.toUpperCase() ?? null,
    gstRegNo: emptyToNull(data.gstRegNo)?.toUpperCase() ?? null,
    address: emptyToNull(data.address),
    country: emptyToNull(data.country),
    phone: normalizePhone(data.phone),
    email: data.email ? normalizeEmail(data.email) : null,
    creditTermDays: data.creditTermDays ?? 0,
    creditLimitCents: data.creditLimitCents ?? null,
    notes: emptyToNull(data.notes),
  };
  try {
    if (id) {
      const existing = await ctx.db.customer.findUnique({ where: { id } });
      if (!existing) throw new NotFoundError("Customer not found");
      await ctx.db.customer.update({ where: { id }, data: values });
      return { id };
    }
    const created = await ctx.db.customer.create({ data: values });
    return { id: created.id };
  } catch (error) {
    if (isPrismaError(error, "P2002")) throw new ConflictError("Another customer already has this phone number");
    throw error;
  }
}

function billToOf(c: {
  name: string;
  contactName: string | null;
  uen: string | null;
  gstRegNo: string | null;
  address: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
}): BillTo {
  return {
    name: c.name,
    contactName: c.contactName,
    uen: c.uen,
    gstRegNo: c.gstRegNo,
    address: c.address,
    country: c.country,
    phone: c.phone,
    email: c.email,
  };
}

// ───────────── invoices ─────────────

const invoiceSchema = z.object({
  /** Issued from (stock comes from here, the outlet's company is on the invoice). Default: current outlet */
  outletId: idSchema.optional(),
  customerId: idSchema,
  /** true: the prices typed include GST; false: GST is added on top */
  pricesIncludeTax: z.boolean(),
  /** Export: GST 0% */
  zeroRated: z.boolean().optional(),
  /** Days to pay (default: the customer's credit terms) */
  termDays: z.number().int().min(0).max(365).optional().nullable(),
  customerRef: optionalText(60),
  deliverTo: optionalText(400),
  notes: optionalText(500),
  lines: z
    .array(
      z.object({
        variantId: idSchema,
        stockUnitId: idSchema.optional().nullable(),
        quantity: quantitySchema,
        unitPriceCents: centsSchema,
        discountCents: centsSchema.optional(),
        salespersonId: idSchema.optional().nullable(),
      }),
    )
    .min(1, "Add what you are selling")
    .max(1000),
  /** Paid now; the rest goes on account */
  payments: z
    .array(z.object({ paymentMethodId: idSchema, amountCents: centsSchema.refine((v) => v > 0, "Enter the amount"), reference: optionalText(80) }))
    .max(5)
    .default([]),
});

export async function createInvoice(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string; creditCents: number }> {
  assertCan(ctx, "invoices.manage");
  const data = parseInput(invoiceSchema, input);
  const outletId = data.outletId ?? ctx.outletId;
  assertWorksAt(ctx, outletId, "the outlet this invoice is issued from");
  const unitIds = data.lines.map((l) => l.stockUnitId).filter((id): id is string => Boolean(id));
  if (new Set(unitIds).size !== unitIds.length) throw new ValidationError("An IMEI is on the invoice twice");

  return ctx.db.$transaction(
    async (tx) => {
      const [profile, outlet, customer, cashier] = await Promise.all([
        getBusinessProfile(tx),
        tx.outlet.findUnique({ where: { id: outletId } }),
        tx.customer.findUnique({ where: { id: data.customerId } }),
        tx.user.findUnique({ where: { id: ctx.userId } }),
      ]);
      if (!outlet || !outlet.isActive) throw new ValidationError("Choose an active outlet");
      if (!customer || !customer.isBusiness) throw new ValidationError("Choose a company customer (with its company details)");
      const tax = await getOutletTax(tx, outlet.id, profile);
      const taxRateBps = data.zeroRated ? 0 : tax.taxRateBps;

      const salespeople = [...new Set(data.lines.map((l) => l.salespersonId ?? ctx.userId))].filter((id) => id !== ctx.userId);
      if (salespeople.length > 0) {
        const allowed = new Set((await listSalespeople(tx, outlet.id)).map((p) => p.id));
        if (salespeople.some((id) => !allowed.has(id))) throw new ValidationError(`The salesperson does not work at ${outlet.code} — choose again`);
      }

      const variants = await tx.productVariant.findMany({ where: { id: { in: [...new Set(data.lines.map((l) => l.variantId))] } }, include: { product: true } });
      const variantById = new Map(variants.map((v) => [v.id, v]));
      data.lines.forEach((line, index) => {
        const v = variantById.get(line.variantId);
        if (!v || !v.isActive || !v.product.isActive || v.product.isSystem) throw new ValidationError(`Line ${index + 1}: product not available`);
        if (v.product.priceAtSale && line.unitPriceCents === 0) throw new ValidationError(`Line ${index + 1}: enter the price of ${v.product.name}`);
        if (v.product.type === "SERIALIZED") {
          if (!line.stockUnitId) throw new ValidationError(`Line ${index + 1}: scan the IMEI / serial number`);
          if (line.quantity !== 1) throw new ValidationError(`Line ${index + 1}: one line per IMEI`);
        } else if (line.stockUnitId) {
          throw new ValidationError(`Line ${index + 1}: this product is not tracked by IMEI`);
        }
      });

      const totals = priceLines(
        data.lines.map((l) => ({ quantity: l.quantity, unitPriceCents: l.unitPriceCents, discountCents: l.discountCents ?? 0 })),
        taxRateBps,
        data.pricesIncludeTax,
      );
      if (totals.totalCents <= 0) throw new ValidationError("The invoice total is zero");

      // paid now (no change is given on an invoice); the rest goes on account
      const methodIds = [...new Set(data.payments.map((p) => p.paymentMethodId))];
      const methods = await tx.paymentMethod.findMany({ where: { id: { in: methodIds }, isActive: true, isTradeIn: false, isDeposit: false, isCredit: false, isExchange: false } });
      if (methods.length !== methodIds.length) throw new ValidationError("Unknown or inactive payment method");
      const methodById = new Map(methods.map((m) => [m.id, m]));
      const paidNow = data.payments.reduce((s, p) => s + p.amountCents, 0);
      if (paidNow > totals.totalCents) throw new ValidationError("More is paid than the invoice total");
      const creditCents = totals.totalCents - paidNow;
      const anyCash = data.payments.some((p) => methodById.get(p.paymentMethodId)?.isCash);
      // cash paid now goes into the outlet's drawer; card / PayNow are on its settlement when a drawer is open
      const cashSessionId = anyCash
        ? await cashSessionFor(tx, outlet.id, { kind: "invoice", isCash: true })
        : ((await lockOpenCashSession(tx, outlet.id))?.id ?? null);

      const termDays = data.termDays ?? customer.creditTermDays;
      const number = await nextDocumentNumber(tx, "INV");
      const sale = await tx.sale.create({
        data: {
          number,
          kind: "INVOICE",
          outletId: outlet.id,
          cashierId: ctx.userId,
          customerId: customer.id,
          cashSessionId,
          status: "COMPLETED",
          subtotalCents: totals.subtotalCents,
          discountCents: totals.discountCents,
          taxCents: totals.taxCents,
          totalCents: totals.totalCents,
          paidCents: totals.totalCents,
          changeCents: 0,
          taxRateBps,
          taxInclusive: data.pricesIncludeTax,
          zeroRated: Boolean(data.zeroRated) && tax.gstRegistered,
          currency: profile.currency,
          taxName: profile.taxName,
          // invoice snapshot: the footer is how to pay (Settings), not the POS receipt footer
          receiptHeader: {
            ...buildReceiptHeader({ profile, outlet, cashierName: cashier?.name ?? "", legal: tax }),
            receiptFooter: profile.invoicePaymentInfo,
          },
          receiptToken: newReceiptToken(),
          billTo: billToOf(customer),
          deliverTo: emptyToNull(data.deliverTo),
          customerRef: emptyToNull(data.customerRef),
          dueDate: addDays(startOfDay(new Date()), termDays),
          creditCents,
          balanceCents: creditCents,
          notes: emptyToNull(data.notes),
        },
      });
      const ref: DocumentRef = { refType: "SALE", refId: sale.id, refNo: number };
      for (let i = 0; i < data.lines.length; i++) {
        const line = data.lines[i];
        const priced = totals.lines[i];
        const variant = variantById.get(line.variantId);
        const warrantyDays = variant ? warrantyDaysFor(variant.product, variant.condition, profile) : null;
        const issued = await issueStock(tx, {
          outletId: outlet.id,
          variantId: line.variantId,
          quantity: line.quantity,
          stockUnitId: line.stockUnitId ?? null,
          movementType: "SALE",
          unitStatus: "SOLD",
          ref,
          userId: ctx.userId,
        });
        await tx.saleItem.create({
          data: {
            saleId: sale.id,
            variantId: line.variantId,
            stockUnitId: line.stockUnitId ?? null,
            description: issued.label,
            sku: issued.sku,
            imei: issued.imei ?? issued.serialNumber,
            quantity: line.quantity,
            unitPriceCents: line.unitPriceCents,
            discountCents: priced.discountCents,
            taxCents: priced.taxCents,
            totalCents: priced.totalCents,
            unitCostCents: issued.unitCostCents,
            warrantyDays,
            warrantyUntil: warrantyDays ? warrantyUntil(sale.createdAt, warrantyDays) : null,
            salespersonId: line.salespersonId ?? ctx.userId,
          },
        });
      }
      for (const p of data.payments) {
        const method = methodById.get(p.paymentMethodId)!;
        await tx.payment.create({
          data: { saleId: sale.id, paymentMethodId: method.id, methodName: method.name, amountCents: p.amountCents, reference: emptyToNull(p.reference) },
        });
      }
      if (creditCents > 0) {
        const credit = await ensureCreditPaymentMethod(tx);
        await tx.payment.create({ data: { saleId: sale.id, paymentMethodId: credit.id, methodName: credit.name, amountCents: creditCents } });
      }
      return { id: sale.id, number, creditCents };
    },
    { timeout: 60000, maxWait: 10000 },
  );
}

// ───────────── payments received ─────────────

const paymentSchema = z.object({
  customerId: idSchema,
  amountCents: centsSchema.refine((v) => v > 0, "Enter the amount"),
  paymentMethodId: idSchema,
  reference: optionalText(80),
  /** Day received (YYYY-MM-DD); cash is always today (it goes into today's drawer) */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  /** Which invoices it pays (default: the oldest first) */
  allocations: z.array(z.object({ saleId: idSchema, amountCents: centsSchema })).max(200).optional(),
});

/** A company pays (part of) what it owes: the payment is spread over its invoices, oldest first unless chosen. */
export async function receiveCustomerPayment(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "invoices.manage");
  const data = parseInput(paymentSchema, input);
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Customer" WHERE id = ${data.customerId} FOR UPDATE`;
    const customer = await tx.customer.findUnique({ where: { id: data.customerId } });
    if (!customer) throw new NotFoundError("Customer not found");
    const method = await tx.paymentMethod.findUnique({ where: { id: data.paymentMethodId } });
    if (!method || !method.isActive || method.isTradeIn || method.isDeposit || method.isCredit || method.isExchange) throw new ValidationError("Choose how they paid");
    const open = await tx.sale.findMany({
      where: { customerId: customer.id, kind: "INVOICE", balanceCents: { gt: 0 } },
      select: { id: true, number: true, balanceCents: true, dueDate: true, createdAt: true, outletId: true },
    });
    const owed = open.reduce((s, i) => s + i.balanceCents, 0);
    if (owed === 0) throw new ValidationError(`${customer.name} does not owe anything`);
    if (data.amountCents > owed) throw new ValidationError(`They owe ${(owed / 100).toFixed(2)} — the payment is more than that`);
    const { allocations, leftCents } = allocateCustomerPayment(data.amountCents, open, data.allocations ?? []);
    if (leftCents > 0) throw new ValidationError("Spread the whole amount over the invoices (no invoice can get more than it owes)");
    // staff record payments for invoices of the outlets they work at
    for (const a of allocations) assertWorksAt(ctx, open.find((i) => i.id === a.saleId)!.outletId, "the outlet of that invoice");

    const now = new Date();
    let receivedAt = now;
    if (!method.isCash && data.date) {
      const day = parseDateInput(data.date);
      if (!day || day.getTime() > now.getTime()) throw new ValidationError("Choose a date that is not in the future");
      receivedAt = day.getTime() === startOfDay(now).getTime() ? now : day;
    }
    const cashSessionId = method.isCash
      ? await cashSessionFor(tx, ctx.outletId, { kind: "invoice", isCash: true })
      : ((await lockOpenCashSession(tx, ctx.outletId))?.id ?? null);
    const number = await nextDocumentNumber(tx, "PR");
    const payment = await tx.customerPayment.create({
      data: {
        number,
        customerId: customer.id,
        outletId: ctx.outletId,
        amountCents: data.amountCents,
        paymentMethodId: method.id,
        methodName: method.name,
        reference: emptyToNull(data.reference),
        receivedAt,
        cashSessionId,
        createdById: ctx.userId,
      },
    });
    for (const a of allocations) {
      await tx.paymentAllocation.create({ data: { paymentId: payment.id, saleId: a.saleId, amountCents: a.amountCents } });
      const updated = await tx.sale.updateMany({
        where: { id: a.saleId, balanceCents: { gte: a.amountCents } },
        data: { balanceCents: { decrement: a.amountCents } },
      });
      if (updated.count === 0) throw new ConflictError("An invoice was paid in the meantime — try again");
    }
    return { id: payment.id, number };
  });
}

const voidPaymentSchema = z.object({ reason: requiredText(300) });

/** Recorded by mistake: the invoices owe it again. Cash only while the drawer it went into is still open. */
export async function voidCustomerPayment(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "invoices.manage");
  const data = parseInput(voidPaymentSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const payment = await tx.customerPayment.findUnique({ where: { id }, include: { allocations: true, cashSession: true, paymentMethod: true } });
    if (!payment) throw new NotFoundError("Payment not found");
    assertWorksAt(ctx, payment.outletId, "the outlet where it was received");
    if (payment.voidedAt) throw new ConflictError(`${payment.number} is already voided`);
    if (payment.paymentMethod.isCash && payment.cashSession) {
      const open = await lockOpenCashSession(tx, payment.cashSession.outletId);
      if (!open || open.id !== payment.cashSession.id) {
        throw new ConflictError(`The cash went into drawer ${payment.cashSession.number}, which is closed now — it cannot be voided`);
      }
    }
    const voided = await tx.customerPayment.updateMany({
      where: { id, voidedAt: null },
      data: { voidedAt: new Date(), voidedById: ctx.userId, voidReason: data.reason },
    });
    if (voided.count === 0) throw new ConflictError(`${payment.number} is already voided`);
    for (const a of payment.allocations) {
      await tx.sale.update({ where: { id: a.saleId }, data: { balanceCents: { increment: a.amountCents } } });
    }
    return { id };
  });
}

/** For the invoice form: the IMEIs typed / pasted, with their product and outlet. */
export async function lookupInvoiceUnits(
  ctx: ServiceContext,
  input: { identifiers: string[]; outletId: string },
): Promise<{
  found: {
    stockUnitId: string;
    identifier: string;
    variantId: string;
    label: string;
    sku: string;
    priceCents: number;
    costCents: number;
    /** No fixed price: the invoice cannot have it at 0 */
    priceAtSale: boolean;
  }[];
  problems: string[];
}> {
  assertCan(ctx, "invoices.manage");
  const ids = [...new Set(input.identifiers.map((s) => s.trim()).filter(Boolean))].slice(0, 500);
  const units = await ctx.db.stockUnit.findMany({
    where: { OR: [{ imei: { in: ids } }, { serialNumber: { in: ids } }, { imei2: { in: ids } }] },
    include: { variant: { include: { product: true } }, outlet: { select: { code: true } } },
  });
  const found: Awaited<ReturnType<typeof lookupInvoiceUnits>>["found"] = [];
  const problems: string[] = [];
  for (const id of ids) {
    const unit = units.find((u) => u.imei === id || u.serialNumber === id || u.imei2 === id);
    if (!unit) problems.push(`${id}: not in the system`);
    else if (unit.outletId !== input.outletId) problems.push(`${id}: it is at ${unit.outlet.code}`);
    else if (unit.status !== "IN_STOCK") problems.push(`${id}: ${unit.status.toLowerCase().replace(/_/g, " ")}`);
    else {
      const v = unit.variant;
      found.push({
        stockUnitId: unit.id,
        identifier: unit.imei ?? unit.serialNumber ?? id,
        variantId: v.id,
        label: variantLabel(v.product.name, v),
        sku: v.sku,
        priceCents: unit.priceCents ?? v.priceCents,
        // the invoice form shows profit only to people who see costs
        costCents: canSeeCosts(ctx.access) ? unit.costCents : 0,
        priceAtSale: v.product.priceAtSale,
      });
    }
  }
  return { found, problems };
}


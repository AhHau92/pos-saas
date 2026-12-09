import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextSaleNumber } from "@/lib/doc-number";
import { ValidationError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { normalizeEmail } from "@/lib/contact";
import { centsSchema, emptyToNull, idSchema, optionalEmail, optionalText, parseInput, quantitySchema } from "@/lib/validation";
import { issueStock, type DocumentRef } from "@/modules/inventory";
import { getOutletTax, listOutlets } from "@/modules/outlets";
import { getBusinessProfile } from "@/modules/settings";
import { listSalespeople } from "@/modules/users";
import { cashSessionFor } from "./cash.service";
import { resolveSaleCustomer, saleCustomerSchema } from "./customers.service";
import { completeOrderCollection, prepareOrderCollection } from "./orders.service";
import { exchangeInputSchema, prepareExchange, recordExchangeRefund } from "./exchange.service";
import { ensureDepositPaymentMethod, ensureExchangePaymentMethod, ensureTradeInPaymentMethod, loadTenderMethod } from "./payment-methods.service";
import { completeRepairCollection, prepareRepairCollection } from "./repairs.service";
import { allocatePayments, priceLines } from "./pricing";
import { buildReceiptHeader, receiptOutlets } from "./receipt";
import { newReceiptToken } from "./receipt.service";
import { tradeInTotal } from "./tradein";
import { recordTradeIn, tradeInInputSchema } from "./tradein.service";
import { warrantyDaysFor, warrantyUntil } from "./warranty";

const checkoutSchema = z.object({
  lines: z
    .array(
      z.object({
        variantId: idSchema,
        stockUnitId: idSchema.optional().nullable(),
        quantity: quantitySchema,
        unitPriceCents: centsSchema,
        discountCents: centsSchema.optional(),
        /** Who gets the credit for this line (sales by staff). Default: the cashier. */
        salespersonId: idSchema.optional().nullable(),
      }),
    )
    .min(1, "The cart is empty")
    .max(200),
  payments: z
    .array(
      z.object({
        paymentMethodId: idSchema,
        amountCents: z.number().int().min(1).max(1_000_000_000),
        reference: optionalText(80),
      }),
    )
    .max(10),
  customer: saleCustomerSchema.optional().nullable(),
  /** Optional: where to email the e-receipt (also saved to the customer if they have no email yet) */
  receiptEmail: optionalEmail(),
  /** Optional: the customer's old device(s) as part payment (换购). GST is still on the full sale price. */
  tradeIn: tradeInInputSchema.optional().nullable(),
  /** Optional: collect a customer order — its deposit is applied as a payment, the reserved phone is sold */
  orderId: idSchema.optional().nullable(),
  /** Optional: collect a repair job — its "Repair service" line is sold at the job's charge */
  repairId: idSchema.optional().nullable(),
  /** Optional: exchange — what the customer brings back pays for this sale (warranty / change of mind) */
  exchange: exchangeInputSchema.optional().nullable(),
  notes: optionalText(500),
});

export type CheckoutResult = {
  id: string;
  number: string;
  tradeIn: { id: string; number: string } | null;
  /** Exchange: the refund of what was brought back, and what was paid back to the customer */
  exchange: { refundNumber: string; creditCents: number; paidBackCents: number; paidBackMethod: string | null } | null;
};

/**
 * POS checkout. One transaction: validate → price → allocate payments → number → stock out → save.
 * See docs/04-business-flows.md §3.
 */
export async function checkout(ctx: ServiceContext, input: unknown): Promise<CheckoutResult> {
  assertCan(ctx, "pos.sell");
  const data = parseInput(checkoutSchema, input);
  if (data.tradeIn) assertCan(ctx, "tradeins.create");
  if (data.exchange) {
    assertCan(ctx, "sales.refund");
    if (data.tradeIn || data.orderId || data.repairId) {
      throw new ValidationError("Do the exchange on its own sale (without a trade-in, order or repair)");
    }
  }
  const tradeInCredit = data.tradeIn ? tradeInTotal(data.tradeIn.devices) : 0;

  const unitIds = data.lines.map((l) => l.stockUnitId).filter((id): id is string => Boolean(id));
  if (new Set(unitIds).size !== unitIds.length) throw new ValidationError("The same IMEI is in the cart twice");

  return ctx.db.$transaction(
    async (tx) => {
      const profile = await getBusinessProfile(tx);
      const outlet = await tx.outlet.findUnique({ where: { id: ctx.outletId } });
      if (!outlet || !outlet.isActive) throw new ValidationError("Current outlet is not active");
      const cashier = await tx.user.findUnique({ where: { id: ctx.userId }, select: { name: true } });
      // GST depends on the company this outlet trades as (not registered → no GST)
      const tax = await getOutletTax(tx, outlet.id, profile);
      // The outlet's open cash drawer (required to sell unless turned off in Settings)
      const cashSessionId = await cashSessionFor(tx, outlet.id, { kind: "sale", isCash: true });

      // the salesperson of a line must be active staff of this outlet
      const others = [...new Set(data.lines.map((l) => l.salespersonId ?? ctx.userId))].filter((id) => id !== ctx.userId);
      if (others.length > 0) {
        const allowed = new Set((await listSalespeople(tx, outlet.id)).map((p) => p.id));
        if (others.some((id) => !allowed.has(id))) {
          throw new ValidationError(`The salesperson does not work at ${outlet.code} (or is inactive) — choose again`);
        }
      }

      // exchange: what is brought back and what it is worth (refund rules), checked before pricing
      const exchange = data.exchange ? await prepareExchange(tx, ctx, data.exchange) : null;
      if (exchange && unitIds.some((id) => exchange.stockUnitIds.includes(id))) {
        throw new ValidationError("A phone that is brought back cannot be the replacement too");
      }

      const variantIds = [...new Set(data.lines.map((l) => l.variantId))];
      const variants = await tx.productVariant.findMany({
        where: { id: { in: variantIds } },
        include: { product: true },
      });
      const variantById = new Map(variants.map((v) => [v.id, v]));
      // collecting a repair: its line is the system "Repair service" product at the job's charge
      const repair = data.repairId ? await prepareRepairCollection(tx, ctx, data.repairId, data.lines) : null;
      data.lines.forEach((line, index) => {
        const v = variantById.get(line.variantId);
        if (!v || !v.isActive || !v.product.isActive) throw new ValidationError(`Line ${index + 1}: product not available`);
        if (v.product.isSystem && v.id !== repair?.variantId) {
          throw new ValidationError(`Line ${index + 1}: ${v.product.name} is sold only through its repair job (Repairs → Collect at POS)`);
        }
        // no fixed price: the cashier must type it (an order being collected keeps its agreed prices)
        if (v.product.priceAtSale && line.unitPriceCents === 0 && !data.orderId) {
          throw new ValidationError(`Line ${index + 1}: enter the price of ${v.product.name}`);
        }
        if (v.product.type === "SERIALIZED") {
          if (!line.stockUnitId) throw new ValidationError(`Line ${index + 1}: choose the IMEI / serial number`);
          if (line.quantity !== 1) throw new ValidationError(`Line ${index + 1}: one line per IMEI`);
        } else if (line.stockUnitId) {
          throw new ValidationError(`Line ${index + 1}: this product is not tracked by IMEI`);
        }
      });

      const totals = priceLines(
        data.lines.map((l) => ({ quantity: l.quantity, unitPriceCents: l.unitPriceCents, discountCents: l.discountCents ?? 0 })),
        tax.taxRateBps,
        tax.taxInclusive,
      );

      // trade-in credit pays part of the sale; the rest is paid with the tenders
      if (tradeInCredit > totals.totalCents) {
        throw new ValidationError("The trade-in is worth more than this sale — record it as a buy-back (Trade-ins) instead");
      }
      // collecting an order: put its reserved phones / set-aside items back on sale (so the lines below sell them) and use its deposit
      const order = data.orderId ? await prepareOrderCollection(tx, ctx, data.orderId, data.lines) : null;
      const depositCredit = order?.depositCents ?? 0;
      if (tradeInCredit + depositCredit > totals.totalCents) {
        throw new ValidationError("The deposit and trade-in are more than this sale — check the prices, or cancel the order and refund");
      }
      // exchange credit pays what is left; a cheaper replacement → the rest goes back to the customer
      const beforeExchange = totals.totalCents - tradeInCredit - depositCredit;
      const exchangeUsed = exchange ? Math.min(exchange.creditCents, beforeExchange) : 0;
      const exchangePaidBack = exchange ? exchange.creditCents - exchangeUsed : 0;
      if (exchangePaidBack > 0 && !data.exchange?.refundMethodId) throw new ValidationError("Choose how the difference is paid back to the customer");
      const payBack = exchangePaidBack > 0 ? await loadTenderMethod(tx, data.exchange!.refundMethodId!) : null;
      if (exchangePaidBack > 0 && data.payments.length > 0) throw new ValidationError("Nothing is due — the difference goes back to the customer");
      const dueCents = beforeExchange - exchangeUsed;

      const methodIds = [...new Set(data.payments.map((p) => p.paymentMethodId))];
      const methods = await tx.paymentMethod.findMany({ where: { id: { in: methodIds }, isActive: true, isTradeIn: false, isDeposit: false, isCredit: false, isExchange: false } });
      const methodById = new Map(methods.map((m) => [m.id, m]));
      if (methods.length !== methodIds.length) throw new ValidationError("Unknown or inactive payment method");
      const allocation =
        dueCents === 0 && data.payments.length === 0
          ? { payments: [], paidCents: 0, changeCents: 0 }
          : allocatePayments(
              dueCents,
              data.payments.map((p) => {
                const method = methodById.get(p.paymentMethodId)!;
                return {
                  paymentMethodId: method.id,
                  methodName: method.name,
                  isCash: method.isCash,
                  amountCents: p.amountCents,
                  reference: p.reference,
                };
              }),
            );

      const receiptEmail = data.receiptEmail ? normalizeEmail(data.receiptEmail) : null;
      const customerId =
        (await resolveSaleCustomer(tx, data.customer, receiptEmail)) ??
        order?.customerId ??
        repair?.customerId ??
        exchange?.customerId ??
        null;
      const number = await nextSaleNumber(tx, outlet.code);
      const sale = await tx.sale.create({
        data: {
          number,
          outletId: outlet.id,
          cashierId: ctx.userId,
          customerId,
          cashSessionId,
          status: "COMPLETED",
          subtotalCents: totals.subtotalCents,
          discountCents: totals.discountCents,
          taxCents: totals.taxCents,
          totalCents: totals.totalCents,
          paidCents: allocation.paidCents + tradeInCredit + depositCredit + exchangeUsed,
          changeCents: allocation.changeCents,
          taxRateBps: tax.taxRateBps,
          taxInclusive: tax.taxInclusive,
          // receipt snapshot: later changes to settings / outlet / user do not change this receipt
          currency: profile.currency,
          taxName: profile.taxName,
          receiptHeader: buildReceiptHeader({
            profile,
            outlet,
            cashierName: cashier?.name ?? "",
            legal: tax,
            outlets: profile.receiptListOutlets ? receiptOutlets(await listOutlets(tx)) : [],
          }),
          receiptToken: newReceiptToken(),
          receiptEmail,
          notes: emptyToNull(data.notes),
        },
      });
      const ref: DocumentRef = { refType: "SALE", refId: sale.id, refNo: number };

      // the goods come back first (an accessory brought back can be sold again in this sale)
      const exchangeRefund =
        exchange && data.exchange
          ? await recordExchangeRefund(tx, ctx, data.exchange, { prepared: exchange, usedCents: exchangeUsed, payBack, newSale: { id: sale.id, number } })
          : null;

      for (let i = 0; i < data.lines.length; i++) {
        const line = data.lines[i];
        const priced = totals.lines[i];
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
        // the repair line keeps the job's text and its real cost (parts + outside repairer) for profit reports
        const repairLine = repair !== null && line.variantId === repair.variantId;
        const variant = variantById.get(line.variantId)!;
        const warrantyDays = repairLine ? null : warrantyDaysFor(variant.product, variant.condition, profile);
        await tx.saleItem.create({
          data: {
            saleId: sale.id,
            variantId: line.variantId,
            stockUnitId: line.stockUnitId ?? null,
            description: repairLine ? repair.description : issued.label,
            sku: issued.sku,
            imei: issued.imei ?? issued.serialNumber,
            quantity: line.quantity,
            unitPriceCents: line.unitPriceCents,
            discountCents: priced.discountCents,
            taxCents: priced.taxCents,
            totalCents: priced.totalCents,
            unitCostCents: repairLine ? repair.costCents : issued.unitCostCents,
            warrantyDays,
            warrantyUntil: warrantyDays ? warrantyUntil(sale.createdAt, warrantyDays) : null,
            salespersonId: line.salespersonId ?? ctx.userId,
          },
        });
      }
      if (repair) await completeRepairCollection(tx, ctx, repair.id, { id: sale.id, number });

      let tradeIn: { id: string; number: string } | null = null;
      if (data.tradeIn) {
        const recorded = await recordTradeIn(tx, ctx, data.tradeIn, { kind: "SALE_CREDIT", saleId: sale.id, customerId, cashSessionId });
        const traded = await tx.tradeInItem.findMany({ where: { tradeInId: recorded.id }, select: { stockUnitId: true } });
        if (traded.some((t) => unitIds.includes(t.stockUnitId))) {
          throw new ValidationError("A device cannot be sold and traded in in the same sale");
        }
        tradeIn = { id: recorded.id, number: recorded.number };
        if (tradeInCredit > 0) {
          const method = await ensureTradeInPaymentMethod(tx);
          await tx.payment.create({
            data: {
              saleId: sale.id,
              paymentMethodId: method.id,
              methodName: method.name,
              amountCents: tradeInCredit,
              tenderedCents: null,
              reference: recorded.number,
            },
          });
        }
      }

      if (order) {
        if (depositCredit > 0) {
          const method = await ensureDepositPaymentMethod(tx);
          await tx.payment.create({
            data: {
              saleId: sale.id,
              paymentMethodId: method.id,
              methodName: method.name,
              amountCents: depositCredit,
              tenderedCents: null,
              reference: order.number,
            },
          });
        }
        await completeOrderCollection(tx, order.id, sale.id);
      }

      if (exchange && exchangeRefund && exchangeUsed > 0) {
        const method = await ensureExchangePaymentMethod(tx);
        await tx.payment.create({
          data: {
            saleId: sale.id,
            paymentMethodId: method.id,
            methodName: method.name,
            amountCents: exchangeUsed,
            tenderedCents: null,
            reference: `${exchangeRefund.number} · ${exchange.saleNumber}`,
          },
        });
      }

      if (allocation.payments.length > 0) {
        await tx.payment.createMany({
          data: allocation.payments.map((p) => ({
            saleId: sale.id,
            paymentMethodId: p.paymentMethodId,
            methodName: p.methodName,
            amountCents: p.amountCents,
            tenderedCents: p.tenderedCents,
            reference: p.reference,
          })),
        });
      }
      return {
        id: sale.id,
        number,
        tradeIn,
        exchange:
          exchange && exchangeRefund
            ? { refundNumber: exchangeRefund.number, creditCents: exchange.creditCents, paidBackCents: exchangeRefund.paidBackCents, paidBackMethod: payBack?.name ?? null }
            : null,
      };
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

/**
 * Dec 2026: sale lines have a salesperson ("Sold by"). Older lines are credited to the sale's cashier.
 * Safe to run again (only lines without a salesperson are touched). Run by tenants:sync.
 */
export async function backfillSalespeople(db: TenantTx): Promise<number> {
  const cashiers = await db.sale.findMany({
    where: { items: { some: { salespersonId: null } } },
    distinct: ["cashierId"],
    select: { cashierId: true },
  });
  let updated = 0;
  for (const { cashierId } of cashiers) {
    const result = await db.saleItem.updateMany({
      where: { salespersonId: null, sale: { cashierId } },
      data: { salespersonId: cashierId },
    });
    updated += result.count;
  }
  return updated;
}

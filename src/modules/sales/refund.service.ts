import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { emptyToNull, idSchema, optionalText, parseInput, quantitySchema } from "@/lib/validation";
import { returnStock, type DocumentRef } from "@/modules/inventory";
import { refundAmountForLine } from "./pricing";
import { cashSessionFor } from "./cash.service";

export const refundLineSchema = z.object({
  saleItemId: idSchema,
  quantity: quantitySchema,
  /** RESTOCK = sellable again; DEFECTIVE = faulty, not back into sellable stock */
  disposition: z.enum(["RESTOCK", "DEFECTIVE"]),
});
export type RefundLineInput = z.infer<typeof refundLineSchema>;

const refundSchema = z.object({
  items: z.array(refundLineSchema).min(1, "Choose at least one item to refund"),
  paymentMethodId: idSchema,
  reason: optionalText(300),
});

/** Full or partial refund. Returned goods go to the CURRENT outlet. See docs/04-business-flows.md §4. */
export async function refundSale(
  ctx: ServiceContext,
  saleId: string,
  input: unknown,
): Promise<{ id: string; number: string; totalCents: number }> {
  assertCan(ctx, "sales.refund");
  const data = parseInput(refundSchema, input);
  return ctx.db.$transaction(
    async (tx) => {
      const method = await tx.paymentMethod.findUnique({ where: { id: data.paymentMethodId } });
      if (!method || !method.isActive) throw new ValidationError("Unknown or inactive refund method");
      if (method.isTradeIn || method.isDeposit || method.isExchange) throw new ValidationError("Choose how the money goes back to the customer (cash, card, PayNow …)");
      return refundSaleTx(tx, ctx, saleId, { items: data.items, method, reason: emptyToNull(data.reason) });
    },
    { timeout: 30000, maxWait: 10000 },
  );
}

/**
 * A refund inside the caller's transaction (refunds, and exchanges at the POS). The caller checks permissions
 * and chooses the method. `exchangeCents` = the part of the refund used to pay for a replacement (no money moves
 * for it); the rest goes back to the customer with `method`.
 */
export async function refundSaleTx(
  tx: TenantTx,
  ctx: ServiceContext,
  saleId: string,
  input: {
    items: RefundLineInput[];
    method: { id: string; name: string; isCash: boolean; isCredit: boolean };
    reason: string | null;
    exchangeCents?: number;
  },
): Promise<{ id: string; number: string; totalCents: number }> {
  const ids = input.items.map((i) => i.saleItemId);
  if (new Set(ids).size !== ids.length) throw new ValidationError("The same line appears twice");
  // One refund at a time per sale
  await tx.$queryRaw`SELECT id FROM "Sale" WHERE id = ${saleId} FOR UPDATE`;
  const sale = await tx.sale.findUnique({ where: { id: saleId }, include: { items: true } });
  if (!sale) throw new NotFoundError("Sale not found");
  // refunds are done by the outlets the sale belongs to (returned goods go into the current outlet)
  assertWorksAt(ctx, sale.outletId, "the outlet of this sale");
  if (sale.status === "REFUNDED") throw new ConflictError("This sale is already fully refunded");
  const method = input.method;
  // B2B invoice: a credit note can take the amount off what the company still owes ("On account")
  if (method.isCredit && sale.kind !== "INVOICE") throw new ValidationError("Choose how the money goes back to the customer (cash, card, PayNow …)");

  const itemById = new Map(sale.items.map((i) => [i.id, i]));
  const lines = input.items.map((line) => {
    const item = itemById.get(line.saleItemId);
    if (!item) throw new ValidationError("Line does not belong to this sale");
    return { line, item, amountCents: refundAmountForLine(item, line.quantity) };
  });
  const totalCents = lines.reduce((s, l) => s + l.amountCents, 0);
  const exchangeCents = input.exchangeCents ?? 0;
  if (exchangeCents < 0 || exchangeCents > totalCents) throw new ValidationError("The exchange is worth more than what is brought back");
  const paidBackCents = totalCents - exchangeCents;
  if (method.isCredit && totalCents > sale.balanceCents) {
    throw new ValidationError(
      `They owe ${(sale.balanceCents / 100).toFixed(2)} on this invoice — take that off the balance and pay the rest back another way, or refund it all another way`,
    );
  }
  // A cash refund comes out of this outlet's open drawer
  const cashSessionId = await cashSessionFor(tx, ctx.outletId, { kind: "refund", isCash: method.isCash && paidBackCents > 0 });

  const number = await nextDocumentNumber(tx, "RF");
  const refund = await tx.refund.create({
    data: {
      number,
      saleId: sale.id,
      outletId: ctx.outletId,
      cashSessionId,
      paymentMethodId: method.id,
      methodName: method.name,
      totalCents,
      exchangeCents,
      reason: input.reason,
      createdById: ctx.userId,
    },
  });
  const ref: DocumentRef = { refType: "REFUND", refId: refund.id, refNo: number };

  for (const { line, item, amountCents } of lines) {
    await returnStock(tx, {
      outletId: ctx.outletId,
      variantId: item.variantId,
      quantity: line.quantity,
      stockUnitId: item.stockUnitId,
      disposition: line.disposition,
      unitCostCents: item.unitCostCents,
      ref,
      userId: ctx.userId,
      note: input.reason,
    });
    await tx.refundItem.create({
      data: {
        refundId: refund.id,
        saleItemId: item.id,
        quantity: line.quantity,
        amountCents,
        disposition: line.disposition,
      },
    });
    await tx.saleItem.update({
      where: { id: item.id },
      data: { refundedQuantity: { increment: line.quantity }, refundedCents: { increment: amountCents } },
    });
  }

  const refundedQty = new Map(lines.map((l) => [l.item.id, l.line.quantity]));
  const fullyRefunded = sale.items.every((i) => i.refundedQuantity + (refundedQty.get(i.id) ?? 0) >= i.quantity);
  await tx.sale.update({
    where: { id: sale.id },
    data: {
      refundedCents: { increment: totalCents },
      status: fullyRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED",
      ...(method.isCredit ? { balanceCents: { decrement: totalCents } } : {}),
    },
  });
  return { id: refund.id, number, totalCents };
}

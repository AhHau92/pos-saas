/**
 * Exchange (换机) at the POS, in ONE transaction with the new sale (see docs/04-business-flows.md §23):
 * what the customer brings back is refunded with the system "Exchange" method and that value pays for the
 * replacement. A dearer replacement → the customer pays the difference; a cheaper one → the difference is paid
 * back (cash / PayNow …) on the same refund. GST: the old sale is reversed, the new sale is charged in full.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { idSchema, optionalText } from "@/lib/validation";
import { ensureExchangePaymentMethod } from "./payment-methods.service";
import { refundAmountForLine } from "./pricing";
import { refundLineSchema, refundSaleTx } from "./refund.service";

export const exchangeInputSchema = z.object({
  /** The sale of what is brought back */
  saleId: idSchema,
  items: z.array(refundLineSchema).min(1, "Choose what the customer brings back").max(50),
  reason: optionalText(300),
  /** When the replacement costs less: how the difference is paid back (cash, PayNow …) */
  refundMethodId: idSchema.optional().nullable(),
});
export type ExchangeInput = z.infer<typeof exchangeInputSchema>;

export type PreparedExchange = {
  saleId: string;
  saleNumber: string;
  customerId: string | null;
  /** Value of what is brought back (what was paid for it) */
  creditCents: number;
  /** Units brought back (they cannot be sold again in the same exchange) */
  stockUnitIds: string[];
};

/** Checks what is brought back and what it is worth, before the new sale is priced (locks the old sale). */
export async function prepareExchange(tx: TenantTx, ctx: ServiceContext, input: ExchangeInput): Promise<PreparedExchange> {
  await tx.$queryRaw`SELECT id FROM "Sale" WHERE id = ${input.saleId} FOR UPDATE`;
  const sale = await tx.sale.findUnique({ where: { id: input.saleId }, include: { items: true } });
  if (!sale) throw new NotFoundError("The sale of what is brought back was not found");
  if (sale.kind !== "RETAIL") throw new ValidationError("A company invoice is not exchanged at the POS — issue a credit note and a new invoice");
  assertWorksAt(ctx, sale.outletId, "the outlet of that sale");
  if (sale.status === "REFUNDED") throw new ConflictError(`${sale.number} is already fully refunded`);
  const ids = input.items.map((i) => i.saleItemId);
  if (new Set(ids).size !== ids.length) throw new ValidationError("The same line appears twice");
  let creditCents = 0;
  const stockUnitIds: string[] = [];
  for (const line of input.items) {
    const item = sale.items.find((i) => i.id === line.saleItemId);
    if (!item) throw new ValidationError(`That item is not on ${sale.number}`);
    creditCents += refundAmountForLine(item, line.quantity);
    if (item.stockUnitId) stockUnitIds.push(item.stockUnitId);
  }
  return { saleId: sale.id, saleNumber: sale.number, customerId: sale.customerId, creditCents, stockUnitIds };
}

/**
 * The refund of what was brought back, linked to the new sale. `usedCents` pays for the replacement; the rest
 * (if any) goes back to the customer with `payBack`.
 */
export async function recordExchangeRefund(
  tx: TenantTx,
  ctx: ServiceContext,
  input: ExchangeInput,
  args: {
    prepared: PreparedExchange;
    usedCents: number;
    payBack: { id: string; name: string; isCash: boolean } | null;
    newSale: { id: string; number: string };
  },
): Promise<{ id: string; number: string; totalCents: number; paidBackCents: number }> {
  const paidBackCents = args.prepared.creditCents - args.usedCents;
  if (paidBackCents > 0 && !args.payBack) throw new ValidationError("Choose how the difference is paid back to the customer");
  const exchangeMethod = await ensureExchangePaymentMethod(tx);
  const method =
    paidBackCents > 0 && args.payBack
      ? { ...args.payBack, isCredit: false }
      : { id: exchangeMethod.id, name: exchangeMethod.name, isCash: false, isCredit: false };
  const refund = await refundSaleTx(tx, ctx, args.prepared.saleId, {
    items: input.items,
    method,
    reason: input.reason?.trim() ? `${input.reason.trim()} · exchanged on ${args.newSale.number}` : `Exchanged on ${args.newSale.number}`,
    exchangeCents: args.usedCents,
  });
  if (refund.totalCents !== args.prepared.creditCents) throw new ConflictError("The old sale changed meanwhile — please try again");
  await tx.refund.update({ where: { id: refund.id }, data: { exchangeSaleId: args.newSale.id } });
  return { ...refund, paidBackCents };
}

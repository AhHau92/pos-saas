import { z } from "zod";
import type { TenantDb, TenantTx } from "@/lib/db/tenant";
import { ConflictError, NotFoundError, ValidationError, isPrismaError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { parseInput, requiredText } from "@/lib/validation";

export type PaymentMethodDTO = {
  id: string;
  name: string;
  isCash: boolean;
  isActive: boolean;
  /** Non-cash: checked against the terminal / bank when the drawer is closed */
  settleAtClose: boolean;
  sortOrder: number;
};

/** Singapore-friendly defaults; tenants can rename / add / disable them. */
export const DEFAULT_PAYMENT_METHODS: { name: string; isCash: boolean }[] = [
  { name: "Cash", isCash: true },
  { name: "NETS", isCash: false },
  { name: "Credit / Debit Card", isCash: false },
  { name: "PayNow", isCash: false },
  { name: "E-Wallet", isCash: false },
  { name: "Atome / BNPL", isCash: false },
  { name: "Bank Transfer", isCash: false },
];

/** Tender methods (Cash, NETS, PayNow …). The system "Trade-in" method is never listed: it is only used by trade-ins. */
export async function listPaymentMethods(db: TenantTx, options: { includeInactive?: boolean } = {}): Promise<PaymentMethodDTO[]> {
  const rows = await db.paymentMethod.findMany({
    where: options.includeInactive
      ? { isTradeIn: false, isDeposit: false, isCredit: false, isExchange: false }
      : { isActive: true, isTradeIn: false, isDeposit: false, isCredit: false, isExchange: false },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, name: r.name, isCash: r.isCash, isActive: r.isActive, settleAtClose: r.settleAtClose, sortOrder: r.sortOrder }));
}

const schema = z.object({
  name: requiredText(40),
  isCash: z.boolean(),
  isActive: z.boolean().optional(),
  settleAtClose: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

export async function createPaymentMethod(ctx: ServiceContext, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "settings.manage");
  const data = parseInput(schema, input);
  try {
    const row = await ctx.db.paymentMethod.create({
      data: {
        name: data.name,
        isCash: data.isCash,
        isActive: data.isActive ?? true,
        settleAtClose: data.settleAtClose ?? true,
        sortOrder: data.sortOrder ?? 100,
      },
    });
    return { id: row.id };
  } catch (error) {
    if (isPrismaError(error, "P2002")) throw new ConflictError(`Payment method "${data.name}" already exists`);
    throw error;
  }
}

export async function updatePaymentMethod(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "settings.manage");
  const data = parseInput(schema.partial(), input);
  const existing = await ctx.db.paymentMethod.findUnique({ where: { id } });
  if (!existing || existing.isTradeIn || existing.isDeposit || existing.isCredit || existing.isExchange) throw new NotFoundError("Payment method not found");
  try {
    await ctx.db.paymentMethod.update({
      where: { id },
      data: { name: data.name, isCash: data.isCash, isActive: data.isActive, settleAtClose: data.settleAtClose, sortOrder: data.sortOrder },
    });
    return { id };
  } catch (error) {
    if (isPrismaError(error, "P2002")) throw new ConflictError(`Payment method "${data.name ?? ""}" already exists`);
    throw error;
  }
}

export async function seedDefaultPaymentMethods(db: TenantDb): Promise<void> {
  await db.paymentMethod.createMany({
    data: DEFAULT_PAYMENT_METHODS.map((m, index) => ({ name: m.name, isCash: m.isCash, sortOrder: (index + 1) * 10 })),
    skipDuplicates: true,
  });
}

/**
 * The system payment method that records trade-in credit on a sale ("paid with a trade-in").
 * Created on first use; an existing method called "Trade-in" is taken over.
 */
export async function ensureTradeInPaymentMethod(tx: TenantTx): Promise<{ id: string; name: string }> {
  const existing = await tx.paymentMethod.findFirst({ where: { isTradeIn: true } });
  if (existing) return { id: existing.id, name: existing.name };
  const row = await tx.paymentMethod.upsert({
    where: { name: "Trade-in" },
    create: { name: "Trade-in", isCash: false, isTradeIn: true, isActive: true, sortOrder: 999 },
    update: { isTradeIn: true, isCash: false, isActive: true },
  });
  return { id: row.id, name: row.name };
}

/** The system "Deposit" method: a customer order's deposit used as payment on the sale (hidden from tenders). */
export async function ensureDepositPaymentMethod(tx: TenantTx): Promise<{ id: string; name: string }> {
  const existing = await tx.paymentMethod.findFirst({ where: { isDeposit: true } });
  if (existing) return { id: existing.id, name: existing.name };
  const row = await tx.paymentMethod.upsert({
    where: { name: "Deposit" },
    create: { name: "Deposit", isCash: false, isDeposit: true, isActive: true, sortOrder: 998 },
    update: { isDeposit: true, isTradeIn: false, isCash: false, isActive: true },
  });
  return { id: row.id, name: row.name };
}

/** The system "On account" method: the part of a B2B invoice the company pays later (hidden from tenders). */
export async function ensureCreditPaymentMethod(tx: TenantTx): Promise<{ id: string; name: string }> {
  const existing = await tx.paymentMethod.findFirst({ where: { isCredit: true } });
  if (existing) return { id: existing.id, name: existing.name };
  const row = await tx.paymentMethod.upsert({
    where: { name: "On account" },
    create: { name: "On account", isCash: false, isCredit: true, isActive: true, sortOrder: 997 },
    update: { isCredit: true, isDeposit: false, isTradeIn: false, isCash: false, isActive: true },
  });
  return { id: row.id, name: row.name };
}

/** The system "Exchange" method: the value of goods brought back, used to pay for their replacement (hidden from tenders). */
export const EXCHANGE_METHOD_NAME = "Exchange";

export async function ensureExchangePaymentMethod(tx: TenantTx): Promise<{ id: string; name: string }> {
  const existing = await tx.paymentMethod.findFirst({ where: { isExchange: true } });
  if (existing) return { id: existing.id, name: existing.name };
  const row = await tx.paymentMethod.upsert({
    where: { name: EXCHANGE_METHOD_NAME },
    create: { name: EXCHANGE_METHOD_NAME, isCash: false, isExchange: true, isActive: true, sortOrder: 996 },
    update: { isExchange: true, isCredit: false, isDeposit: false, isTradeIn: false, isCash: false, isActive: true },
  });
  return { id: row.id, name: row.name };
}

/** A method customers can pay with / be paid back with (not the system trade-in / deposit / on-account methods). */
export async function loadTenderMethod(tx: TenantTx, id: string): Promise<{ id: string; name: string; isCash: boolean }> {
  const method = await tx.paymentMethod.findUnique({ where: { id } });
  if (!method || !method.isActive || method.isTradeIn || method.isDeposit || method.isCredit || method.isExchange) throw new ValidationError("Choose a payment method");
  return { id: method.id, name: method.name, isCash: method.isCash };
}


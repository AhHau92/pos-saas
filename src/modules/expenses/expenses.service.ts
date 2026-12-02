/**
 * Shop expenses (EXP-…): Lalamove, stationery, food … paid in cash (taken out of the outlet's open drawer in the
 * same transaction) or by PayNow / card / bank transfer (no drawer). Receipt photos are kept with the expense.
 * Owned by the expenses module; cash goes through the sales module's drawer functions. See docs/04 §19.
 */
import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError, isPrismaError } from "@/lib/errors";
import { assertCan, assertWorksAt, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput, requiredText } from "@/lib/validation";
import { addDays, parseDateInput, startOfDay } from "@/lib/time";
import { can } from "@/lib/auth/permissions";
import { putBackExpenseCashTx, takeCashForExpenseTx } from "@/modules/sales";
import {
  CASH_CATEGORY_TO_EXPENSE,
  DEFAULT_EXPENSE_CATEGORIES,
  MAX_RECEIPT_BYTES,
  MAX_RECEIPTS_PER_EXPENSE,
  categoryKey,
  detectImageType,
} from "./expenses";

const createSchema = z.object({
  /** Default: the current outlet */
  outletId: idSchema.optional(),
  categoryId: idSchema,
  description: requiredText(300),
  payee: optionalText(100),
  amountCents: centsSchema.refine((v) => v > 0, "Enter the amount"),
  paymentMethodId: idSchema,
  /** Day it was paid (YYYY-MM-DD) — not for cash, which comes out of today's drawer */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

async function activeCategory(tx: TenantTx, id: string) {
  const category = await tx.expenseCategory.findUnique({ where: { id } });
  if (!category || !category.isActive) throw new ValidationError("Choose a category");
  return category;
}

export async function createExpense(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "expenses.record");
  const data = parseInput(createSchema, input);
  const outletId = data.outletId ?? ctx.outletId;
  assertWorksAt(ctx, outletId, "this outlet");

  return ctx.db.$transaction(async (tx) => {
    const outlet = await tx.outlet.findUnique({ where: { id: outletId } });
    if (!outlet || !outlet.isActive) throw new ValidationError("Choose an active outlet");
    const category = await activeCategory(tx, data.categoryId);
    const method = await tx.paymentMethod.findUnique({ where: { id: data.paymentMethodId } });
    if (!method || !method.isActive || method.isTradeIn || method.isDeposit || method.isCredit || method.isExchange) throw new ValidationError("Choose how it was paid");

    const now = new Date();
    let spentAt = now;
    if (!method.isCash && data.date) {
      const day = parseDateInput(data.date);
      if (!day) throw new ValidationError("Choose the date");
      if (day.getTime() > now.getTime()) throw new ValidationError("The date cannot be in the future");
      if (day.getTime() < addDays(startOfDay(now), -366).getTime()) throw new ValidationError("The date is more than a year ago");
      // today: the time it was recorded; an earlier day: that day
      spentAt = day.getTime() === startOfDay(now).getTime() ? now : day;
    }

    const number = await nextDocumentNumber(tx, "EXP");
    let cashMovementId: string | null = null;
    if (method.isCash) {
      const taken = await takeCashForExpenseTx(tx, {
        outletId,
        amountCents: data.amountCents,
        reason: `${number} · ${category.name} · ${data.description}`,
        userId: ctx.userId,
      });
      cashMovementId = taken.movementId;
    }
    const expense = await tx.expense.create({
      data: {
        number,
        outletId,
        categoryId: category.id,
        description: data.description,
        payee: emptyToNull(data.payee),
        amountCents: data.amountCents,
        paymentMethodId: method.id,
        methodName: method.name,
        cashMovementId,
        spentAt,
        createdById: ctx.userId,
      },
    });
    return { id: expense.id, number };
  });
}

const updateSchema = z.object({
  categoryId: idSchema.optional(),
  description: requiredText(300).optional(),
  payee: optionalText(100),
});

/** Fix the details (category, description, paid to). The amount / payment method / outlet: void it and record it again. */
export async function updateExpense(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "expenses.manage");
  const data = parseInput(updateSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const expense = await tx.expense.findUnique({ where: { id }, include: { outlet: true } });
    if (!expense) throw new NotFoundError("Expense not found");
    assertWorksAt(ctx, expense.outletId, expense.outlet.code);
    if (expense.voidedAt) throw new ConflictError(`${expense.number} is voided`);
    if (data.categoryId) await activeCategory(tx, data.categoryId);
    await tx.expense.update({
      where: { id },
      data: {
        categoryId: data.categoryId,
        description: data.description,
        payee: data.payee === undefined ? undefined : emptyToNull(data.payee),
      },
    });
    return { id };
  });
}

const voidSchema = z.object({ reason: requiredText(300) });

/**
 * Recorded by mistake: the expense is kept (struck out) and left out of totals. A cash expense puts the money back
 * into the same drawer — only while that drawer is still open.
 */
export async function voidExpense(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "expenses.manage");
  const data = parseInput(voidSchema, input);
  return ctx.db.$transaction(async (tx) => {
    const expense = await tx.expense.findUnique({ where: { id }, include: { outlet: true } });
    if (!expense) throw new NotFoundError("Expense not found");
    assertWorksAt(ctx, expense.outletId, expense.outlet.code);
    const voided = await tx.expense.updateMany({
      where: { id, voidedAt: null },
      data: { voidedAt: new Date(), voidedById: ctx.userId, voidReason: data.reason },
    });
    if (voided.count === 0) throw new ConflictError(`${expense.number} is already voided`);
    if (expense.cashMovementId) {
      await putBackExpenseCashTx(tx, {
        movementId: expense.cashMovementId,
        reason: `${expense.number} voided · ${data.reason}`,
        userId: ctx.userId,
      });
    }
    return { id };
  });
}

/** Adds a receipt photo (JPEG / PNG / WebP, checked by its bytes). */
export async function addExpenseReceipt(ctx: ServiceContext, expenseId: string, bytes: Uint8Array): Promise<{ id: string }> {
  assertCan(ctx, "expenses.record");
  if (bytes.length === 0) throw new ValidationError("The photo is empty");
  if (bytes.length > MAX_RECEIPT_BYTES) throw new ValidationError("The photo is too large");
  const mimeType = detectImageType(bytes);
  if (!mimeType) throw new ValidationError("Use a JPG, PNG or WebP photo");
  return ctx.db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Expense" WHERE id = ${expenseId} FOR UPDATE`;
    const expense = await tx.expense.findUnique({ where: { id: expenseId }, include: { outlet: true, _count: { select: { receipts: true } } } });
    if (!expense) throw new NotFoundError("Expense not found");
    assertWorksAt(ctx, expense.outletId, expense.outlet.code);
    if (expense.voidedAt) throw new ConflictError(`${expense.number} is voided`);
    if (expense._count.receipts >= MAX_RECEIPTS_PER_EXPENSE) {
      throw new ValidationError(`At most ${MAX_RECEIPTS_PER_EXPENSE} photos per expense`);
    }
    const receipt = await tx.expenseReceipt.create({
      // a copy on its own ArrayBuffer (Prisma's Bytes type)
      data: { expenseId, mimeType, sizeBytes: bytes.length, data: new Uint8Array(bytes), createdById: ctx.userId },
    });
    return { id: receipt.id };
  });
}

/** Removes a photo: whoever added it, or a manager. */
export async function deleteExpenseReceipt(ctx: ServiceContext, expenseId: string, receiptId: string): Promise<{ ok: true }> {
  assertCan(ctx, "expenses.record");
  return ctx.db.$transaction(async (tx) => {
    const receipt = await tx.expenseReceipt.findUnique({ where: { id: receiptId }, include: { expense: { include: { outlet: true } } } });
    if (!receipt || receipt.expenseId !== expenseId) throw new NotFoundError("Photo not found");
    assertWorksAt(ctx, receipt.expense.outletId, receipt.expense.outlet.code);
    if (receipt.createdById !== ctx.userId && !can(ctx.access, "expenses.manage")) {
      throw new ForbiddenError("Only the person who added this photo, or a manager, can remove it");
    }
    await tx.expenseReceipt.delete({ where: { id: receiptId } });
    return { ok: true as const };
  });
}

// ───────────── categories ─────────────

const categorySchema = z.object({ name: requiredText(60), isActive: z.boolean().optional() });

async function assertCategoryNameFree(tx: TenantTx, name: string, exceptId: string | null) {
  const all = await tx.expenseCategory.findMany({ select: { id: true, name: true } });
  const clash = all.find((c) => c.id !== exceptId && categoryKey(c.name) === categoryKey(name));
  if (clash) throw new ConflictError(`There is already a category "${clash.name}"`);
}

export async function createExpenseCategory(ctx: ServiceContext, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "expenses.manage");
  const data = parseInput(categorySchema, input);
  const name = data.name.replace(/\s+/g, " ");
  return ctx.db.$transaction(async (tx) => {
    await assertCategoryNameFree(tx, name, null);
    const last = await tx.expenseCategory.findFirst({ orderBy: { sortOrder: "desc" } });
    try {
      const row = await tx.expenseCategory.create({ data: { name, sortOrder: (last?.sortOrder ?? 0) + 10 } });
      return { id: row.id };
    } catch (error) {
      if (isPrismaError(error, "P2002")) throw new ConflictError(`There is already a category "${name}"`);
      throw error;
    }
  });
}

/** Rename, or hide (isActive false: no longer offered; old expenses keep it). */
export async function updateExpenseCategory(ctx: ServiceContext, id: string, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "expenses.manage");
  const data = parseInput(categorySchema.partial(), input);
  const name = data.name?.replace(/\s+/g, " ");
  return ctx.db.$transaction(async (tx) => {
    const row = await tx.expenseCategory.findUnique({ where: { id } });
    if (!row) throw new NotFoundError("Category not found");
    if (name) await assertCategoryNameFree(tx, name, id);
    if (data.isActive === false && (await tx.expenseCategory.count({ where: { isActive: true, id: { not: id } } })) === 0) {
      throw new ValidationError("Keep at least one category");
    }
    await tx.expenseCategory.update({ where: { id }, data: { name, isActive: data.isActive } });
    return { id };
  });
}

/** Only a category no expense uses can be deleted (otherwise hide it). */
export async function deleteExpenseCategory(ctx: ServiceContext, id: string): Promise<{ ok: true }> {
  assertCan(ctx, "expenses.manage");
  return ctx.db.$transaction(async (tx) => {
    const row = await tx.expenseCategory.findUnique({ where: { id }, include: { _count: { select: { expenses: true } } } });
    if (!row) throw new NotFoundError("Category not found");
    if (row._count.expenses > 0) throw new ConflictError(`${row._count.expenses} expense(s) use "${row.name}" — hide it instead`);
    if ((await tx.expenseCategory.count({ where: { isActive: true, id: { not: id } } })) === 0) {
      throw new ValidationError("Keep at least one category");
    }
    await tx.expenseCategory.delete({ where: { id } });
    return { ok: true as const };
  });
}

/** New shops (and shops from before expenses existed) get the starting categories. Safe to run again. */
export async function ensureExpenseCategories(tx: TenantTx): Promise<number> {
  if ((await tx.expenseCategory.count()) > 0) return 0;
  const result = await tx.expenseCategory.createMany({
    data: DEFAULT_EXPENSE_CATEGORIES.map((name, index) => ({ name, sortOrder: (index + 1) * 10 })),
    skipDuplicates: true,
  });
  return result.count;
}

/**
 * Dec 2026: expenses used to be a plain "Cash out" in the drawer (Shop expense / Delivery). Each of those becomes an
 * expense paid in cash, linked to its cash movement, so the Expenses list has the history. Safe to run again.
 */
export async function migrateCashExpenses(tx: TenantTx): Promise<number> {
  await ensureExpenseCategories(tx);
  const moves = await tx.cashMovement.findMany({
    where: { type: "CASH_OUT", category: { in: Object.keys(CASH_CATEGORY_TO_EXPENSE) }, expense: { is: null } },
    include: { session: true },
    orderBy: { createdAt: "asc" },
  });
  if (moves.length === 0) return 0;
  const cash = await tx.paymentMethod.findFirst({ where: { isCash: true }, orderBy: [{ isActive: "desc" }, { sortOrder: "asc" }] });
  if (!cash) return 0;
  const categories = await tx.expenseCategory.findMany();
  const categoryFor = async (name: string) => {
    const found = categories.find((c) => categoryKey(c.name) === categoryKey(name));
    if (found) return found.id;
    const created = await tx.expenseCategory.create({ data: { name, sortOrder: 1000 } });
    categories.push(created);
    return created.id;
  };
  for (const m of moves) {
    await tx.expense.create({
      data: {
        number: await nextDocumentNumber(tx, "EXP", m.createdAt),
        outletId: m.session.outletId,
        categoryId: await categoryFor(CASH_CATEGORY_TO_EXPENSE[m.category] ?? "Other"),
        description: m.reason,
        amountCents: m.amountCents,
        paymentMethodId: cash.id,
        methodName: cash.name,
        cashMovementId: m.id,
        spentAt: m.createdAt,
        createdById: m.createdById,
        createdAt: m.createdAt,
      },
    });
  }
  return moves.length;
}

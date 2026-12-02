import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { outletCondition, type OutletFilter } from "@/lib/outlet-filter";

export type ExpenseCategoryDTO = { id: string; name: string; isActive: boolean; sortOrder: number; usedCount: number };

export async function listExpenseCategories(db: TenantTx, options: { includeInactive?: boolean } = {}): Promise<ExpenseCategoryDTO[]> {
  const rows = await db.expenseCategory.findMany({
    where: options.includeInactive ? {} : { isActive: true },
    include: { _count: { select: { expenses: true } } },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive, sortOrder: r.sortOrder, usedCount: r._count.expenses }));
}

export type ExpenseFilter = OutletFilter & {
  from?: Date;
  to?: Date;
  categoryId?: string;
  paymentMethodId?: string;
  q?: string;
  /** Include voided ones in the list (never in the totals) */
  includeVoided?: boolean;
  take?: number;
};

export type ExpenseListItem = {
  id: string;
  number: string;
  outletCode: string;
  category: string;
  description: string;
  payee: string | null;
  amountCents: number;
  methodName: string;
  isCash: boolean;
  spentAt: string;
  createdBy: string;
  receipts: number;
  voided: boolean;
};

export type ExpenseList = {
  rows: ExpenseListItem[];
  /** Totals of the expenses that are not voided */
  totalCents: number;
  count: number;
  byCategory: { name: string; amountCents: number; count: number }[];
  byMethod: { name: string; amountCents: number; count: number }[];
  byOutlet: { code: string; amountCents: number; count: number }[];
};

export async function listExpenses(db: TenantTx, filter: ExpenseFilter = {}): Promise<ExpenseList> {
  const q = filter.q?.trim();
  const rows = await db.expense.findMany({
    where: {
      outletId: outletCondition(filter),
      spentAt: filter.from || filter.to ? { gte: filter.from, lt: filter.to } : undefined,
      categoryId: filter.categoryId,
      paymentMethodId: filter.paymentMethodId,
      ...(q
        ? {
            OR: [
              { number: { contains: q, mode: "insensitive" } },
              { description: { contains: q, mode: "insensitive" } },
              { payee: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      outlet: { select: { code: true } },
      category: { select: { name: true } },
      paymentMethod: { select: { isCash: true } },
      createdBy: { select: { name: true } },
      _count: { select: { receipts: true } },
    },
    orderBy: [{ spentAt: "desc" }, { createdAt: "desc" }],
  });
  const live = rows.filter((r) => !r.voidedAt);
  const group = (key: (r: (typeof rows)[number]) => string) => {
    const map = new Map<string, { amountCents: number; count: number }>();
    for (const r of live) {
      const row = map.get(key(r)) ?? { amountCents: 0, count: 0 };
      row.amountCents += r.amountCents;
      row.count += 1;
      map.set(key(r), row);
    }
    return [...map.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amountCents - a.amountCents);
  };
  const listed = filter.includeVoided ? rows : live;
  return {
    rows: listed.slice(0, filter.take ?? 500).map((r) => ({
      id: r.id,
      number: r.number,
      outletCode: r.outlet.code,
      category: r.category.name,
      description: r.description,
      payee: r.payee,
      amountCents: r.amountCents,
      methodName: r.methodName,
      isCash: r.paymentMethod.isCash,
      spentAt: r.spentAt.toISOString(),
      createdBy: r.createdBy.name,
      receipts: r._count.receipts,
      voided: r.voidedAt !== null,
    })),
    totalCents: live.reduce((s, r) => s + r.amountCents, 0),
    count: live.length,
    byCategory: group((r) => r.category.name),
    byMethod: group((r) => r.methodName),
    byOutlet: group((r) => r.outlet.code).map((g) => ({ code: g.name, amountCents: g.amountCents, count: g.count })),
  };
}

export type ExpenseDetail = {
  id: string;
  number: string;
  outletId: string;
  outletCode: string;
  outletName: string;
  categoryId: string;
  category: string;
  description: string;
  payee: string | null;
  amountCents: number;
  methodName: string;
  isCash: boolean;
  /** Cash: the drawer it was paid from, and whether it is still open (then it can be voided) */
  drawer: { id: string; number: string; open: boolean } | null;
  spentAt: string;
  createdBy: string;
  createdById: string;
  createdAt: string;
  voidedAt: string | null;
  voidedBy: string | null;
  voidReason: string | null;
  receipts: { id: string; mimeType: string; sizeBytes: number; createdBy: string; createdById: string; createdAt: string }[];
};

export async function getExpenseDetail(db: TenantTx, id: string): Promise<ExpenseDetail> {
  const e = await db.expense.findUnique({
    where: { id },
    include: {
      outlet: true,
      category: true,
      paymentMethod: true,
      createdBy: true,
      voidedBy: true,
      cashMovement: { include: { session: true } },
      receipts: { select: { id: true, mimeType: true, sizeBytes: true, createdAt: true, createdById: true, createdBy: { select: { name: true } } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!e) throw new NotFoundError("Expense not found");
  const session = e.cashMovement?.session ?? null;
  return {
    id: e.id,
    number: e.number,
    outletId: e.outletId,
    outletCode: e.outlet.code,
    outletName: e.outlet.name,
    categoryId: e.categoryId,
    category: e.category.name,
    description: e.description,
    payee: e.payee,
    amountCents: e.amountCents,
    methodName: e.methodName,
    isCash: e.paymentMethod.isCash,
    drawer: session ? { id: session.id, number: session.number, open: session.status === "OPEN" } : null,
    spentAt: e.spentAt.toISOString(),
    createdBy: e.createdBy.name,
    createdById: e.createdById,
    createdAt: e.createdAt.toISOString(),
    voidedAt: e.voidedAt?.toISOString() ?? null,
    voidedBy: e.voidedBy?.name ?? null,
    voidReason: e.voidReason,
    receipts: e.receipts.map((r) => ({
      id: r.id,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      createdBy: r.createdBy.name,
      createdById: r.createdById,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/** The photo's bytes, with the outlet of its expense (the caller checks the user works there). */
export async function getExpenseReceipt(
  db: TenantTx,
  expenseId: string,
  receiptId: string,
): Promise<{ mimeType: string; data: Uint8Array; outletId: string }> {
  const r = await db.expenseReceipt.findUnique({ where: { id: receiptId }, include: { expense: { select: { outletId: true } } } });
  if (!r || r.expenseId !== expenseId) throw new NotFoundError("Photo not found");
  return { mimeType: r.mimeType, data: r.data, outletId: r.expense.outletId };
}

import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { expectedCash, type CashMovementType, type CashTotals, type SettlementLine } from "./cash";
import { cashSessionTotals, settlementLinesFor } from "./cash.service";
import { outletCondition, type OutletFilter } from "@/lib/outlet-filter";

export type CashMovementView = {
  id: string;
  type: CashMovementType;
  category: string;
  amountCents: number;
  reason: string;
  createdBy: string;
  createdAt: string;
};

export type OpenCashSession = {
  id: string;
  number: string;
  openedAt: string;
  openedBy: string;
  openingCents: number;
  expectedOpeningCents: number | null;
  openingNote: string | null;
  movements: CashMovementView[];
  /** Live totals — show them only to users allowed to see the expected cash (blind count) */
  totals: CashTotals;
  expectedCents: number;
  salesCount: number;
  /** Non-cash methods to settle at closing (expected: show only when the expected cash may be shown) */
  settlement: SettlementLine[];
};

export type CashDrawerState = {
  open: OpenCashSession | null;
  /** Cash the last close left in the drawer — suggested opening amount */
  suggestedOpeningCents: number | null;
  lastClosedAt: string | null;
};

const movementView = (m: {
  id: string;
  type: CashMovementType;
  category: string;
  amountCents: number;
  reason: string;
  createdAt: Date;
  createdBy: { name: string };
}): CashMovementView => ({
  id: m.id,
  type: m.type,
  category: m.category,
  amountCents: m.amountCents,
  reason: m.reason,
  createdBy: m.createdBy.name,
  createdAt: m.createdAt.toISOString(),
});

/** The outlet's drawer right now: the open session (with live totals), or what the last close left. */
export async function getCashDrawer(db: TenantTx, outletId: string): Promise<CashDrawerState> {
  const open = await db.cashSession.findUnique({
    where: { openOutletId: outletId },
    include: {
      openedBy: true,
      movements: { include: { createdBy: true }, orderBy: { createdAt: "asc" } },
      _count: { select: { sales: true } },
    },
  });
  if (open) {
    const [totals, settlement] = await Promise.all([cashSessionTotals(db, open.id, open.openingCents), settlementLinesFor(db, open.id)]);
    return {
      open: {
        id: open.id,
        number: open.number,
        openedAt: open.openedAt.toISOString(),
        openedBy: open.openedBy.name,
        openingCents: open.openingCents,
        expectedOpeningCents: open.expectedOpeningCents,
        openingNote: open.openingNote,
        movements: open.movements.map(movementView),
        totals,
        expectedCents: expectedCash(totals),
        salesCount: open._count.sales,
        settlement,
      },
      suggestedOpeningCents: null,
      lastClosedAt: null,
    };
  }
  const last = await db.cashSession.findFirst({ where: { outletId, status: "CLOSED" }, orderBy: { closedAt: "desc" } });
  return {
    open: null,
    suggestedOpeningCents: last?.leftInDrawerCents ?? null,
    lastClosedAt: last?.closedAt?.toISOString() ?? null,
  };
}

export type CashSessionListItem = {
  id: string;
  number: string;
  outletCode: string;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  openedBy: string;
  closedAt: string | null;
  closedBy: string | null;
  openingCents: number;
  /** Opening differs from what the previous close left (counted at opening − left last time) */
  openingDifferenceCents: number | null;
  expectedCents: number | null;
  countedCents: number | null;
  differenceCents: number | null;
  cashOutCents: number | null;
  /** Closed: non-cash settlement reported − expected (null = closed before settlements existed) */
  settlementDifferenceCents: number | null;
  /** Methods whose terminal / bank total did not match */
  settlementMismatches: string[];
};

export async function listCashSessions(
  db: TenantTx,
  options: OutletFilter & { from?: Date; to?: Date; take?: number } = {},
): Promise<CashSessionListItem[]> {
  const rows = await db.cashSession.findMany({
    where: {
      outletId: outletCondition(options),
      openedAt: options.from || options.to ? { gte: options.from, lt: options.to } : undefined,
    },
    include: { outlet: true, openedBy: true, closedBy: true, settlementLines: true },
    orderBy: { openedAt: "desc" },
    take: options.take ?? 200,
  });
  return rows.map((s) => ({
    id: s.id,
    number: s.number,
    outletCode: s.outlet.code,
    status: s.status,
    openedAt: s.openedAt.toISOString(),
    openedBy: s.openedBy.name,
    closedAt: s.closedAt?.toISOString() ?? null,
    closedBy: s.closedBy?.name ?? null,
    openingCents: s.openingCents,
    openingDifferenceCents: s.expectedOpeningCents === null ? null : s.openingCents - s.expectedOpeningCents,
    expectedCents: s.expectedCents,
    countedCents: s.countedCents,
    differenceCents: s.differenceCents,
    cashOutCents: s.cashOutCents,
    settlementDifferenceCents: s.settlementLines.length > 0 ? s.settlementLines.reduce((sum, l) => sum + l.differenceCents, 0) : null,
    settlementMismatches: s.settlementLines.filter((l) => l.differenceCents !== 0).map((l) => l.methodName),
  }));
}

export type CashSessionDetail = {
  id: string;
  number: string;
  status: "OPEN" | "CLOSED";
  outlet: { id: string; code: string; name: string };
  openedAt: string;
  openedBy: string;
  openingNote: string | null;
  expectedOpeningCents: number | null;
  closedAt: string | null;
  closedBy: string | null;
  closingNote: string | null;
  /** Closed: the snapshot taken at closing; open: live */
  totals: CashTotals;
  expectedCents: number;
  countedCents: number | null;
  differenceCents: number | null;
  leftInDrawerCents: number | null;
  denominations: { cents: number; pieces: number }[];
  movements: CashMovementView[];
  /** Non-cash takings in this session, by method (to check against the NETS / card terminal) */
  otherPayments: { methodName: string; amountCents: number; count: number }[];
  /** Settlement per non-cash method: closed = what was entered at closing; open = live (reported null) */
  settlement: (SettlementLine & { differenceCents: number | null })[];
  /** Closed before settlements existed */
  settlementMissing: boolean;
  /** Takings per payment method (cash too), for the Z-report */
  takingsByMethod: { methodName: string; amountCents: number; count: number }[];
  /** Expenses paid in cash from this drawer */
  cashExpenses: { id: string; number: string; description: string; amountCents: number; voided: boolean }[];
  salesCount: number;
  refunds: { id: string; number: string; methodName: string; totalCents: number; isCash: boolean }[];
  buyBacks: { id: string; number: string; methodName: string; totalCents: number; isCash: boolean }[];
};

export async function getCashSessionDetail(db: TenantTx, id: string): Promise<CashSessionDetail> {
  const s = await db.cashSession.findUnique({
    where: { id },
    include: {
      outlet: true,
      openedBy: true,
      closedBy: true,
      movements: { include: { createdBy: true }, orderBy: { createdAt: "asc" } },
      refunds: { include: { paymentMethod: true }, orderBy: { createdAt: "asc" } },
      settlementLines: { include: { paymentMethod: true } },
      tradeIns: { where: { settlement: "PAYOUT" }, include: { paymentMethod: true }, orderBy: { createdAt: "asc" } },
      _count: { select: { sales: true } },
    },
  });
  if (!s) throw new NotFoundError("Cash drawer session not found");

  const closedSnapshot =
    s.status === "CLOSED" && s.expectedCents !== null
      ? {
          openingCents: s.openingCents,
          cashSalesCents: s.cashSalesCents ?? 0,
          cashRefundsCents: s.cashRefundsCents ?? 0,
          cashPayoutsCents: s.cashPayoutsCents ?? 0,
          cashDepositsCents: s.cashDepositsCents ?? 0,
          cashDepositRefundsCents: s.cashDepositRefundsCents ?? 0,
          cashInvoicePaymentsCents: s.cashInvoicePaymentsCents ?? 0,
          cashInCents: s.cashInCents ?? 0,
          cashOutCents: s.cashOutCents ?? 0,
        }
      : null;
  const totals = closedSnapshot ?? (await cashSessionTotals(db, s.id, s.openingCents));

  const payments = await db.payment.findMany({
    where: { sale: { cashSessionId: s.id }, paymentMethod: { isCash: false } },
    select: { methodName: true, amountCents: true },
  });
  const byMethod = new Map<string, { amountCents: number; count: number }>();
  for (const p of payments) {
    const row = byMethod.get(p.methodName) ?? { amountCents: 0, count: 0 };
    row.amountCents += p.amountCents;
    row.count += 1;
    byMethod.set(p.methodName, row);
  }

  const allPayments = await db.payment.findMany({
    where: { sale: { cashSessionId: s.id } },
    select: { methodName: true, amountCents: true },
  });
  const takings = new Map<string, { amountCents: number; count: number }>();
  for (const p of allPayments) {
    const row = takings.get(p.methodName) ?? { amountCents: 0, count: 0 };
    row.amountCents += p.amountCents;
    row.count += 1;
    takings.set(p.methodName, row);
  }

  // settlement: the snapshot taken at closing, or live for an open drawer
  const sortOf = new Map((await db.paymentMethod.findMany({ select: { id: true, sortOrder: true } })).map((m) => [m.id, m.sortOrder]));
  const settlement =
    s.status === "CLOSED"
      ? [...s.settlementLines]
          .sort((a, b) => (sortOf.get(a.paymentMethodId) ?? 0) - (sortOf.get(b.paymentMethodId) ?? 0) || a.methodName.localeCompare(b.methodName))
          .map((l) => ({
            paymentMethodId: l.paymentMethodId,
            methodName: l.methodName,
            expectedCents: l.expectedCents,
            count: l.count,
            reportedCents: l.reportedCents,
            differenceCents: l.differenceCents,
          }))
      : (await settlementLinesFor(db, s.id)).map((l) => ({ ...l, differenceCents: null }));

  // cash expenses paid from this drawer (older ones were a plain "Cash out · Delivery / Shop expense")
  const outMoves = s.movements.filter((m) => m.type === "CASH_OUT");
  const expenses = outMoves.length
    ? await db.expense.findMany({ where: { cashMovementId: { in: outMoves.map((m) => m.id) } }, orderBy: { createdAt: "asc" } })
    : [];

  const denominations = Object.entries((s.denominations ?? {}) as Record<string, number>)
    .map(([cents, pieces]) => ({ cents: Number(cents), pieces: Number(pieces) }))
    .filter((d) => d.cents > 0 && d.pieces > 0)
    .sort((a, b) => b.cents - a.cents);

  return {
    id: s.id,
    number: s.number,
    status: s.status,
    outlet: { id: s.outlet.id, code: s.outlet.code, name: s.outlet.name },
    openedAt: s.openedAt.toISOString(),
    openedBy: s.openedBy.name,
    openingNote: s.openingNote,
    expectedOpeningCents: s.expectedOpeningCents,
    closedAt: s.closedAt?.toISOString() ?? null,
    closedBy: s.closedBy?.name ?? null,
    closingNote: s.closingNote,
    totals,
    expectedCents: s.expectedCents ?? expectedCash(totals),
    countedCents: s.countedCents,
    differenceCents: s.differenceCents,
    leftInDrawerCents: s.leftInDrawerCents,
    denominations,
    movements: s.movements.map(movementView),
    otherPayments: [...byMethod.entries()]
      .map(([methodName, v]) => ({ methodName, ...v }))
      .sort((a, b) => b.amountCents - a.amountCents),
    settlement,
    settlementMissing: s.status === "CLOSED" && s.settlementLines.length === 0,
    takingsByMethod: [...takings.entries()].map(([methodName, v]) => ({ methodName, ...v })).sort((a, b) => b.amountCents - a.amountCents),
    cashExpenses: expenses.map((e) => ({
      id: e.id,
      number: e.number,
      description: e.description,
      amountCents: e.amountCents,
      voided: e.voidedAt !== null,
    })),
    salesCount: s._count.sales,
    // what went back to customers (an exchange pays back only what the replacement did not use)
    refunds: s.refunds
      .map((r) => ({
        id: r.id,
        number: r.number,
        methodName: r.methodName,
        totalCents: r.totalCents - r.exchangeCents,
        isCash: r.paymentMethod.isCash,
      }))
      .filter((r) => r.totalCents > 0),
    buyBacks: s.tradeIns.map((t) => ({
      id: t.id,
      number: t.number,
      methodName: t.paymentMethodName ?? "—",
      totalCents: t.totalCents,
      isCash: t.paymentMethod?.isCash ?? false,
    })),
  };
}

export type DrawerStatus = {
  outletId: string;
  outletCode: string;
  outletName: string;
  open: { id: string; number: string; openedAt: string; openedBy: string; expectedCents: number } | null;
  lastClose: { id: string; closedAt: string; differenceCents: number | null } | null;
};

/** One line per outlet for the dashboard: drawer open since … / last closed … (difference). */
export async function listDrawerStatus(db: TenantTx, outletIds: string[]): Promise<DrawerStatus[]> {
  const outlets = await db.outlet.findMany({ where: { id: { in: outletIds }, isActive: true }, orderBy: { code: "asc" } });
  return Promise.all(
    outlets.map(async (o) => {
      const open = await db.cashSession.findUnique({ where: { openOutletId: o.id }, include: { openedBy: true } });
      if (open) {
        const totals = await cashSessionTotals(db, open.id, open.openingCents);
        return {
          outletId: o.id,
          outletCode: o.code,
          outletName: o.name,
          open: {
            id: open.id,
            number: open.number,
            openedAt: open.openedAt.toISOString(),
            openedBy: open.openedBy.name,
            expectedCents: expectedCash(totals),
          },
          lastClose: null,
        };
      }
      const last = await db.cashSession.findFirst({ where: { outletId: o.id, status: "CLOSED" }, orderBy: { closedAt: "desc" } });
      return {
        outletId: o.id,
        outletCode: o.code,
        outletName: o.name,
        open: null,
        lastClose: last?.closedAt ? { id: last.id, closedAt: last.closedAt.toISOString(), differenceCents: last.differenceCents } : null,
      };
    }),
  );
}

export type EndOfDayOutlet = {
  outletId: string;
  outletCode: string;
  outletName: string;
  sessions: {
    id: string;
    number: string;
    status: "OPEN" | "CLOSED";
    openedAt: string;
    openedBy: string;
    closedAt: string | null;
    closedBy: string | null;
    salesCount: number;
    salesCents: number;
    /** Cash counted − expected (closed only) */
    cashDifferenceCents: number | null;
    /** Non-cash: methods that did not match, with the difference */
    mismatches: { methodName: string; differenceCents: number }[];
    settled: boolean;
  }[];
};

/**
 * End-of-day overview for one business day: each outlet's drawer(s) that were open that day — closed or still
 * open, cash over / short, card / e-wallet totals that did not match the terminal.
 */
export async function getEndOfDay(db: TenantTx, options: OutletFilter & { from: Date; to: Date }): Promise<EndOfDayOutlet[]> {
  const outlets = await db.outlet.findMany({
    where: { id: outletCondition(options), isActive: true },
    orderBy: { code: "asc" },
  });
  const sessions = await db.cashSession.findMany({
    where: {
      outletId: { in: outlets.map((o) => o.id) },
      openedAt: { lt: options.to },
      OR: [{ closedAt: null }, { closedAt: { gte: options.from } }],
    },
    include: { openedBy: true, closedBy: true, settlementLines: true, sales: { select: { totalCents: true } } },
    orderBy: { openedAt: "asc" },
  });
  return outlets.map((o) => ({
    outletId: o.id,
    outletCode: o.code,
    outletName: o.name,
    sessions: sessions
      .filter((s) => s.outletId === o.id)
      .map((s) => ({
        id: s.id,
        number: s.number,
        status: s.status,
        openedAt: s.openedAt.toISOString(),
        openedBy: s.openedBy.name,
        closedAt: s.closedAt?.toISOString() ?? null,
        closedBy: s.closedBy?.name ?? null,
        salesCount: s.sales.length,
        salesCents: s.sales.reduce((sum, x) => sum + x.totalCents, 0),
        cashDifferenceCents: s.differenceCents,
        mismatches: s.settlementLines.filter((l) => l.differenceCents !== 0).map((l) => ({ methodName: l.methodName, differenceCents: l.differenceCents })),
        settled: s.status === "CLOSED" && s.settlementLines.length > 0,
      })),
  }));
}

import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { expectedCash, type CashMovementType, type CashTotals } from "./cash";
import { cashSessionTotals } from "./cash.service";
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
    const totals = await cashSessionTotals(db, open.id, open.openingCents);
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
    include: { outlet: true, openedBy: true, closedBy: true },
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
    salesCount: s._count.sales,
    refunds: s.refunds.map((r) => ({
      id: r.id,
      number: r.number,
      methodName: r.methodName,
      totalCents: r.totalCents,
      isCash: r.paymentMethod.isCash,
    })),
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

import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, isPrismaError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput, requiredText } from "@/lib/validation";
import { getBusinessProfile } from "@/modules/settings";
import { denominationTotal, expectedCash, isCategoryFor, type CashTotals, type SettlementLine } from "./cash";

/**
 * Cash drawer: open (count the float) → cash in / out with a reason → close (count, blind by default).
 * Sales, cash refunds and cash buy-backs made while the drawer is open are linked to the session, so the
 * expected cash is: opening + cash sales − cash refunds − cash buy-backs + cash in − cash out.
 * See docs/04-business-flows.md §7.
 */

/**
 * The outlet's open drawer, locked FOR SHARE until the caller's transaction ends: a drawer that is being
 * closed waits for in-flight sales, and a sale never lands in a drawer after its totals were taken.
 */
export async function lockOpenCashSession(tx: TenantTx, outletId: string): Promise<{ id: string } | null> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "CashSession" WHERE "openOutletId" = ${outletId} AND status = 'OPEN' FOR SHARE`;
  return rows[0] ? { id: rows[0].id } : null;
}

/**
 * Drawer session for a sale / refund / buy-back at `outletId`. With "require an open drawer" on (default),
 * selling needs an open drawer, and so does paying a refund or buy-back in cash.
 */
export async function cashSessionFor(
  tx: TenantTx,
  outletId: string,
  options: { kind: "sale" | "refund" | "buyback" | "deposit" | "invoice"; isCash: boolean },
): Promise<string | null> {
  const session = await lockOpenCashSession(tx, outletId);
  if (session) return session.id;
  const profile = await getBusinessProfile(tx);
  if (profile.cashRequireOpenDrawer && (options.kind === "sale" || options.isCash)) {
    throw new ValidationError(
      options.kind === "sale"
        ? "Open the cash drawer first (Cash → Open drawer), then complete the sale"
        : "Open the cash drawer first (Cash → Open drawer) — this is paid in cash",
    );
  }
  return null;
}

/** Cash totals of a session, from the sales / refunds / buy-backs / cash movements linked to it. */
export async function cashSessionTotals(db: TenantTx, sessionId: string, openingCents: number): Promise<CashTotals> {
  const [sales, refunds, payouts, deposits, depositRefunds, invoicePayments, cashIn, cashOut] = await Promise.all([
    db.payment.aggregate({
      _sum: { amountCents: true },
      where: { sale: { cashSessionId: sessionId }, paymentMethod: { isCash: true } },
    }),
    // an exchange refund pays back only what was not used for the replacement
    db.refund.aggregate({
      _sum: { totalCents: true, exchangeCents: true },
      where: { cashSessionId: sessionId, paymentMethod: { isCash: true } },
    }),
    db.tradeIn.aggregate({
      _sum: { totalCents: true },
      where: { cashSessionId: sessionId, settlement: "PAYOUT", paymentMethod: { isCash: true } },
    }),
    db.orderPayment.aggregate({
      _sum: { amountCents: true },
      where: { cashSessionId: sessionId, kind: "DEPOSIT", paymentMethod: { isCash: true } },
    }),
    db.orderPayment.aggregate({
      _sum: { amountCents: true },
      where: { cashSessionId: sessionId, kind: "REFUND", paymentMethod: { isCash: true } },
    }),
    db.customerPayment.aggregate({
      _sum: { amountCents: true },
      where: { cashSessionId: sessionId, voidedAt: null, paymentMethod: { isCash: true } },
    }),
    db.cashMovement.aggregate({ _sum: { amountCents: true }, where: { sessionId, type: "CASH_IN" } }),
    db.cashMovement.aggregate({ _sum: { amountCents: true }, where: { sessionId, type: "CASH_OUT" } }),
  ]);
  const n = (v: unknown) => Number(v ?? 0);
  return {
    openingCents,
    cashSalesCents: n(sales._sum.amountCents),
    cashRefundsCents: n(refunds._sum.totalCents) - n(refunds._sum.exchangeCents),
    cashPayoutsCents: n(payouts._sum.totalCents),
    cashDepositsCents: n(deposits._sum.amountCents),
    cashDepositRefundsCents: n(depositRefunds._sum.amountCents),
    cashInvoicePaymentsCents: n(invoicePayments._sum.amountCents),
    cashInCents: n(cashIn._sum.amountCents),
    cashOutCents: n(cashOut._sum.amountCents),
  };
}

/**
 * End-of-day settlement: per non-cash payment method, what this drawer session took — sales + deposits + invoice
 * payments − refunds
 * (buy-back payouts are not on a card terminal, so they are not in it). Methods with "check at closing" are always
 * listed; others only when used. System methods (trade-in credit, deposit used) are never listed.
 */
export async function settlementLinesFor(db: TenantTx, sessionId: string): Promise<SettlementLine[]> {
  const [methods, payments, deposits, refunds, invoicePayments] = await Promise.all([
    db.paymentMethod.findMany({
      where: { isCash: false, isTradeIn: false, isDeposit: false, isCredit: false, isExchange: false },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    }),
    db.payment.findMany({ where: { sale: { cashSessionId: sessionId } }, select: { paymentMethodId: true, amountCents: true } }),
    db.orderPayment.findMany({ where: { cashSessionId: sessionId }, select: { paymentMethodId: true, amountCents: true, kind: true } }),
    db.refund.findMany({ where: { cashSessionId: sessionId }, select: { paymentMethodId: true, totalCents: true, exchangeCents: true } }),
    db.customerPayment.findMany({ where: { cashSessionId: sessionId, voidedAt: null }, select: { paymentMethodId: true, amountCents: true } }),
  ]);
  const totals = new Map<string, { expectedCents: number; count: number }>();
  const add = (methodId: string, cents: number) => {
    const row = totals.get(methodId) ?? { expectedCents: 0, count: 0 };
    row.expectedCents += cents;
    row.count += 1;
    totals.set(methodId, row);
  };
  for (const p of payments) add(p.paymentMethodId, p.amountCents);
  for (const d of deposits) add(d.paymentMethodId, d.kind === "REFUND" ? -d.amountCents : d.amountCents);
  for (const r of refunds) add(r.paymentMethodId, -(r.totalCents - r.exchangeCents));
  for (const p of invoicePayments) add(p.paymentMethodId, p.amountCents);
  return methods
    .filter((m) => (m.isActive && m.settleAtClose) || totals.has(m.id))
    .map((m) => ({
      paymentMethodId: m.id,
      methodName: m.name,
      expectedCents: totals.get(m.id)?.expectedCents ?? 0,
      count: totals.get(m.id)?.count ?? 0,
      reportedCents: null,
    }));
}

// ───────────── open ─────────────

const openSchema = z.object({
  openingCents: centsSchema,
  note: optionalText(300),
});

export async function openCashDrawer(ctx: ServiceContext, input: unknown): Promise<{ id: string; number: string }> {
  assertCan(ctx, "cash.operate");
  const data = parseInput(openSchema, input);
  try {
    return await ctx.db.$transaction(async (tx) => {
      const outlet = await tx.outlet.findUnique({ where: { id: ctx.outletId } });
      if (!outlet || !outlet.isActive) throw new ValidationError("Current outlet is not active");
      const open = await tx.cashSession.findUnique({ where: { openOutletId: ctx.outletId } });
      if (open) throw new ConflictError(`The cash drawer at ${outlet.code} is already open (${open.number})`);
      const last = await tx.cashSession.findFirst({
        where: { outletId: ctx.outletId, status: "CLOSED" },
        orderBy: { closedAt: "desc" },
      });
      const expectedOpeningCents = last?.leftInDrawerCents ?? null;
      if (expectedOpeningCents !== null && expectedOpeningCents !== data.openingCents && !emptyToNull(data.note)) {
        throw new ValidationError("The opening amount is different from what was left in the drawer — add a note");
      }
      const number = await nextDocumentNumber(tx, "CS");
      const session = await tx.cashSession.create({
        data: {
          number,
          outletId: ctx.outletId,
          openOutletId: ctx.outletId,
          openedById: ctx.userId,
          openingCents: data.openingCents,
          expectedOpeningCents,
          openingNote: emptyToNull(data.note),
        },
      });
      return { id: session.id, number };
    });
  } catch (error) {
    if (isPrismaError(error, "P2002")) throw new ConflictError("The cash drawer at this outlet is already open");
    throw error;
  }
}

// ───────────── cash in / out ─────────────

const movementSchema = z.object({
  type: z.enum(["CASH_IN", "CASH_OUT"]),
  category: requiredText(40),
  amountCents: centsSchema.refine((v) => v > 0, "Enter an amount"),
  reason: requiredText(300),
});

export async function recordCashMovement(ctx: ServiceContext, input: unknown): Promise<{ id: string }> {
  assertCan(ctx, "cash.operate");
  const data = parseInput(movementSchema, input);
  if (!isCategoryFor(data.type, data.category)) throw new ValidationError("Choose what the cash is for");
  return ctx.db.$transaction(async (tx) => {
    const session = await lockOpenCashSession(tx, ctx.outletId);
    if (!session) throw new ValidationError("Open the cash drawer first");
    const movement = await tx.cashMovement.create({
      data: {
        sessionId: session.id,
        type: data.type,
        category: data.category,
        amountCents: data.amountCents,
        reason: data.reason,
        createdById: ctx.userId,
      },
    });
    return { id: movement.id };
  });
}

// ───────────── expenses paid in cash (called by the expenses module inside its transaction) ─────────────

/** Takes a cash expense out of the outlet's open drawer (CASH_OUT "EXPENSE"). */
export async function takeCashForExpenseTx(
  tx: TenantTx,
  input: { outletId: string; amountCents: number; reason: string; userId: string },
): Promise<{ movementId: string; sessionId: string }> {
  const session = await lockOpenCashSession(tx, input.outletId);
  if (!session) throw new ValidationError("Open the cash drawer first — this expense is paid from the drawer");
  const movement = await tx.cashMovement.create({
    data: {
      sessionId: session.id,
      type: "CASH_OUT",
      category: "EXPENSE",
      amountCents: input.amountCents,
      reason: input.reason.slice(0, 300),
      createdById: input.userId,
    },
  });
  return { movementId: movement.id, sessionId: session.id };
}

/**
 * A voided cash expense puts the money back into the same drawer (CASH_IN "EXPENSE_VOIDED"). Only while that
 * drawer is still open: a closed drawer was counted already and is never changed.
 */
export async function putBackExpenseCashTx(
  tx: TenantTx,
  input: { movementId: string; reason: string; userId: string },
): Promise<void> {
  const movement = await tx.cashMovement.findUnique({ where: { id: input.movementId }, include: { session: true } });
  if (!movement) throw new NotFoundError("Cash movement not found");
  const open = await lockOpenCashSession(tx, movement.session.outletId);
  if (!open || open.id !== movement.sessionId) {
    throw new ConflictError(
      `It was paid from drawer ${movement.session.number}, which is closed now — if the cash came back, record it as Cash in`,
    );
  }
  await tx.cashMovement.create({
    data: {
      sessionId: movement.sessionId,
      type: "CASH_IN",
      category: "EXPENSE_VOIDED",
      amountCents: movement.amountCents,
      reason: input.reason.slice(0, 300),
      createdById: input.userId,
    },
  });
}

// ───────────── close ─────────────

const closeSchema = z.object({
  sessionId: idSchema,
  countedCents: centsSchema,
  /** Notes / coins counted: value in cents → pieces (optional) */
  denominations: z.record(z.string().regex(/^\d+$/), z.number().int().min(0).max(100000)).optional().nullable(),
  /** Float left for the next opening; the rest goes to the bank / owner */
  leftInDrawerCents: centsSchema,
  note: optionalText(500),
  /** Settlement: each non-cash method's total from the terminal / bank app */
  settlements: z
    .array(z.object({ paymentMethodId: idSchema, reportedCents: z.number().int().min(-100_000_000).max(100_000_000) }))
    .max(50)
    .optional(),
});

export type CashCloseResult = {
  id: string;
  number: string;
  expectedCents: number;
  countedCents: number;
  differenceCents: number;
  /** Non-cash settlement: reported − expected, all methods together */
  settlementDifferenceCents: number;
};

export async function closeCashDrawer(ctx: ServiceContext, input: unknown): Promise<CashCloseResult> {
  assertCan(ctx, "cash.operate");
  const data = parseInput(closeSchema, input);
  const denominations = data.denominations && Object.values(data.denominations).some((n) => n > 0) ? data.denominations : null;
  if (denominations && denominationTotal(denominations) !== data.countedCents) {
    throw new ValidationError("The counted total does not match the notes and coins");
  }
  if (data.leftInDrawerCents > data.countedCents) {
    throw new ValidationError("You cannot leave more cash in the drawer than you counted");
  }

  return ctx.db.$transaction(async (tx) => {
    const now = new Date();
    // Closing takes the row lock: sales still in progress (FOR SHARE) finish first and are counted;
    // later sales see the drawer closed.
    const closed = await tx.cashSession.updateMany({
      where: { id: data.sessionId, status: "OPEN", outletId: ctx.outletId },
      data: { status: "CLOSED", openOutletId: null, closedById: ctx.userId, closedAt: now },
    });
    if (closed.count === 0) {
      const session = await tx.cashSession.findUnique({ where: { id: data.sessionId }, include: { outlet: true } });
      if (!session) throw new NotFoundError("Cash drawer session not found");
      if (session.status === "CLOSED") throw new ConflictError(`${session.number} is already closed`);
      throw new ValidationError(`Switch to outlet ${session.outlet.code} to close this drawer`);
    }
    const session = await tx.cashSession.findUniqueOrThrow({ where: { id: data.sessionId } });
    const totals = await cashSessionTotals(tx, session.id, session.openingCents);
    const expectedCents = expectedCash(totals);
    const differenceCents = data.countedCents - expectedCents;

    // settlement: every method used today needs the terminal / bank total; unused ones default to 0
    const reported = new Map((data.settlements ?? []).map((l) => [l.paymentMethodId, l.reportedCents]));
    const lines = await settlementLinesFor(tx, session.id);
    let settlementDifferenceCents = 0;
    for (const line of lines) {
      const value = reported.get(line.paymentMethodId);
      if (value === undefined && line.count > 0) {
        throw new ValidationError(`Enter the ${line.methodName} total from the terminal / bank app`);
      }
      const reportedCents = value ?? 0;
      settlementDifferenceCents += reportedCents - line.expectedCents;
      await tx.cashSettlementLine.create({
        data: {
          sessionId: session.id,
          paymentMethodId: line.paymentMethodId,
          methodName: line.methodName,
          expectedCents: line.expectedCents,
          count: line.count,
          reportedCents,
          differenceCents: reportedCents - line.expectedCents,
        },
      });
    }
    await tx.cashSession.update({
      where: { id: session.id },
      data: {
        cashSalesCents: totals.cashSalesCents,
        cashRefundsCents: totals.cashRefundsCents,
        cashPayoutsCents: totals.cashPayoutsCents,
        cashDepositsCents: totals.cashDepositsCents,
        cashDepositRefundsCents: totals.cashDepositRefundsCents,
        cashInvoicePaymentsCents: totals.cashInvoicePaymentsCents,
        cashInCents: totals.cashInCents,
        cashOutCents: totals.cashOutCents,
        expectedCents,
        countedCents: data.countedCents,
        differenceCents,
        denominations: denominations ?? undefined,
        leftInDrawerCents: data.leftInDrawerCents,
        closingNote: emptyToNull(data.note),
      },
    });
    return {
      id: session.id,
      number: session.number,
      expectedCents,
      countedCents: data.countedCents,
      differenceCents,
      settlementDifferenceCents,
    };
  });
}

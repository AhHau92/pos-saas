import { z } from "zod";
import type { TenantTx } from "@/lib/db/tenant";
import { nextDocumentNumber } from "@/lib/doc-number";
import { ConflictError, isPrismaError, NotFoundError, ValidationError } from "@/lib/errors";
import { assertCan, type ServiceContext } from "@/lib/service-context";
import { centsSchema, emptyToNull, idSchema, optionalText, parseInput, requiredText } from "@/lib/validation";
import { getBusinessProfile } from "@/modules/settings";
import { denominationTotal, expectedCash, isCategoryFor, type CashTotals } from "./cash";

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
  options: { kind: "sale" | "refund" | "buyback" | "deposit"; isCash: boolean },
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
  const [sales, refunds, payouts, deposits, depositRefunds, cashIn, cashOut] = await Promise.all([
    db.payment.aggregate({
      _sum: { amountCents: true },
      where: { sale: { cashSessionId: sessionId }, paymentMethod: { isCash: true } },
    }),
    db.refund.aggregate({
      _sum: { totalCents: true },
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
    db.cashMovement.aggregate({ _sum: { amountCents: true }, where: { sessionId, type: "CASH_IN" } }),
    db.cashMovement.aggregate({ _sum: { amountCents: true }, where: { sessionId, type: "CASH_OUT" } }),
  ]);
  const n = (v: unknown) => Number(v ?? 0);
  return {
    openingCents,
    cashSalesCents: n(sales._sum.amountCents),
    cashRefundsCents: n(refunds._sum.totalCents),
    cashPayoutsCents: n(payouts._sum.totalCents),
    cashDepositsCents: n(deposits._sum.amountCents),
    cashDepositRefundsCents: n(depositRefunds._sum.amountCents),
    cashInCents: n(cashIn._sum.amountCents),
    cashOutCents: n(cashOut._sum.amountCents),
  };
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

// ───────────── close ─────────────

const closeSchema = z.object({
  sessionId: idSchema,
  countedCents: centsSchema,
  /** Notes / coins counted: value in cents → pieces (optional) */
  denominations: z.record(z.string().regex(/^\d+$/), z.number().int().min(0).max(100000)).optional().nullable(),
  /** Float left for the next opening; the rest goes to the bank / owner */
  leftInDrawerCents: centsSchema,
  note: optionalText(500),
});

export type CashCloseResult = {
  id: string;
  number: string;
  expectedCents: number;
  countedCents: number;
  differenceCents: number;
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
    await tx.cashSession.update({
      where: { id: session.id },
      data: {
        cashSalesCents: totals.cashSalesCents,
        cashRefundsCents: totals.cashRefundsCents,
        cashPayoutsCents: totals.cashPayoutsCents,
        cashDepositsCents: totals.cashDepositsCents,
        cashDepositRefundsCents: totals.cashDepositRefundsCents,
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
    return { id: session.id, number: session.number, expectedCents, countedCents: data.countedCents, differenceCents };
  });
}

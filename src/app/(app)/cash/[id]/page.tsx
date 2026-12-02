import type { Metadata } from "next";
import Link from "next/link";
import { CashSummary, DifferenceBadge } from "@/components/cash/cash-summary";
import { NoAccess } from "@/components/no-access";
import { buttonClass } from "@/components/ui/button";
import { Alert, Badge, Card, CardHeader, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDateTime } from "@/lib/time";
import { CASH_CATEGORY_LABELS, denominationLabel, differenceLabel, getCashSessionDetail } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { worksAt } from "@/lib/service-context";

export const metadata: Metadata = { title: "Cash drawer report" };

export default async function CashSessionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "cash.view")) return <NoAccess />;
  const { id } = await params;
  const sp = await searchParams;

  const [profile, session] = await Promise.all([
    getBusinessProfile(ctx.db),
    getCashSessionDetail(ctx.db, id),
  ]);
  // Cashiers only see their own outlet's drawer
  if (!worksAt(ctx, session.outlet.id)) return <NoAccess />;

  const money = (c: number) => formatMoney(c, profile.currency);
  const isOpen = session.status === "OPEN";
  // An open drawer under blind count: no totals for cashiers
  const showTotals = !isOpen || can(ctx.access, "cash.viewExpected") || !profile.cashBlindClose;
  const justClosed = firstParam(sp.closed) === "1" && !isOpen && session.differenceCents !== null;
  const takenOutCents =
    session.countedCents !== null && session.leftInDrawerCents !== null ? session.countedCents - session.leftInDrawerCents : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Cash drawer ${session.number}`}
        description={`${session.outlet.code} · ${session.outlet.name}`}
        back={
          <Link href="/cash" className="text-indigo-600 hover:underline">
            ← Cash drawer
          </Link>
        }
        actions={
          isOpen ? (
            <Badge tone="green">Open</Badge>
          ) : (
            <div className="flex items-center gap-2">
              <Badge>Closed</Badge>
              <Link href={`/cash-report/${session.id}?print=1`} target="_blank" className={buttonClass("secondary")}>
                Print settlement (Z-report)
              </Link>
            </div>
          )
        }
      />

      {justClosed && session.differenceCents !== null ? (
        <Alert tone={session.differenceCents === 0 ? "green" : "amber"}>
          Drawer closed. Expected {money(session.expectedCents)}, counted {money(session.countedCents ?? 0)} —{" "}
          <strong>{differenceLabel(session.differenceCents, money)}</strong>.
          {session.differenceCents !== 0 ? " The owner / manager can see this on the drawer report." : ""}
          {session.settlement.some((l) => (l.differenceCents ?? 0) !== 0)
            ? ` Cards / e-wallets: ${session.settlement
                .filter((l) => (l.differenceCents ?? 0) !== 0)
                .map((l) => `${l.methodName} ${differenceLabel(l.differenceCents ?? 0, money)}`)
                .join(", ")}.`
            : session.settlement.length > 0
              ? " Cards / e-wallets match the terminals."
              : ""}
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Cash" description={isOpen ? "Live — the drawer is still open" : "Totals at closing"} />
          {showTotals ? (
            <CashSummary totals={session.totals} currency={profile.currency} />
          ) : (
            <p className="px-5 py-4 text-sm text-slate-500">Blind count: the totals are shown after the drawer is closed.</p>
          )}
          {!isOpen ? (
            <dl className="space-y-1.5 border-t border-slate-100 px-5 py-4 text-sm">
              <div className="flex justify-between font-semibold text-slate-900">
                <dt>Counted</dt>
                <dd className="tabular-nums">{session.countedCents !== null ? money(session.countedCents) : "—"}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-600">Difference</dt>
                <dd>
                  <DifferenceBadge differenceCents={session.differenceCents} currency={profile.currency} />
                </dd>
              </div>
              <div className="flex justify-between text-slate-600">
                <dt>Left in drawer (next opening)</dt>
                <dd className="tabular-nums">{session.leftInDrawerCents !== null ? money(session.leftInDrawerCents) : "—"}</dd>
              </div>
              <div className="flex justify-between text-slate-600">
                <dt>Taken out (bank / owner)</dt>
                <dd className="tabular-nums">{takenOutCents !== null ? money(takenOutCents) : "—"}</dd>
              </div>
            </dl>
          ) : null}
        </Card>

        <Card>
          <CardHeader title="Details" />
          <dl className="space-y-2 px-5 py-4 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Opened</dt>
              <dd className="text-right">
                {formatDateTime(session.openedAt)} · {session.openedBy}
              </dd>
            </div>
            {session.expectedOpeningCents !== null && session.expectedOpeningCents !== session.totals.openingCents ? (
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Last close left</dt>
                <dd className="text-right text-amber-700">
                  {money(session.expectedOpeningCents)} (opened with {money(session.totals.openingCents)})
                </dd>
              </div>
            ) : null}
            {session.openingNote ? (
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Opening note</dt>
                <dd className="text-right">{session.openingNote}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Closed</dt>
              <dd className="text-right">{session.closedAt ? `${formatDateTime(session.closedAt)} · ${session.closedBy ?? ""}` : "—"}</dd>
            </div>
            {session.closingNote ? (
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Closing note</dt>
                <dd className="text-right">{session.closingNote}</dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Sales</dt>
              <dd className="text-right">{session.salesCount}</dd>
            </div>
          </dl>
          {session.denominations.length > 0 ? (
            <div className="border-t border-slate-100 px-5 py-4">
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Notes &amp; coins counted</div>
              <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
                {session.denominations.map((d) => (
                  <li key={d.cents} className="flex justify-between">
                    <span>
                      {denominationLabel(d.cents, profile.currency)} × {d.pieces}
                    </span>
                    <span className="tabular-nums text-slate-600">{money(d.cents * d.pieces)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Card>
      </div>

      <Card>
        <CardHeader title="Cash in / out" description="Recorded by staff with a reason" />
        {session.movements.length === 0 ? (
          <p className="px-5 py-4 text-sm text-slate-500">None.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Time</Th>
                <Th>Type</Th>
                <Th>Details</Th>
                <Th>By</Th>
                <Th className="text-right">Amount</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {session.movements.map((m) => (
                <tr key={m.id}>
                  <Td className="whitespace-nowrap">{formatDateTime(m.createdAt)}</Td>
                  <Td>{CASH_CATEGORY_LABELS[m.category] ?? m.category}</Td>
                  <Td>{m.reason}</Td>
                  <Td>{m.createdBy}</Td>
                  <Td className={`text-right tabular-nums ${m.type === "CASH_OUT" ? "text-rose-700" : "text-emerald-700"}`}>
                    {m.type === "CASH_OUT" ? "−" : "+"}
                    {money(m.amountCents)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {showTotals ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader
              title="Card / e-wallet settlement"
              description={
                isOpen
                  ? "So far today: sales + deposits − refunds by each method. Enter the terminal totals when closing."
                  : "Terminal / bank totals entered at closing"
              }
            />
            {session.settlementMissing ? (
              <p className="px-5 py-4 text-sm text-slate-500">Closed before the settlement check was added.</p>
            ) : session.settlement.length === 0 ? (
              <p className="px-5 py-4 text-sm text-slate-500">None.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Method</Th>
                    <Th className="text-right">System</Th>
                    {!isOpen ? <Th className="text-right">Terminal / bank</Th> : null}
                    {!isOpen ? <Th>Difference</Th> : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {session.settlement.map((l) => (
                    <tr key={l.paymentMethodId}>
                      <Td>
                        {l.methodName} {l.count > 0 ? <span className="text-xs text-slate-400">· {l.count}</span> : null}
                      </Td>
                      <Td className="text-right tabular-nums">{money(l.expectedCents)}</Td>
                      {!isOpen ? <Td className="text-right tabular-nums">{money(l.reportedCents ?? 0)}</Td> : null}
                      {!isOpen ? (
                        <Td>
                          <DifferenceBadge differenceCents={l.differenceCents} currency={profile.currency} />
                        </Td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
          <Card>
            <CardHeader title="Refunds & buy-backs" description="Paid while this drawer was open" />
            {session.refunds.length + session.buyBacks.length === 0 ? (
              <p className="px-5 py-4 text-sm text-slate-500">None.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {session.refunds.map((r) => (
                  <li key={r.id} className="flex justify-between px-5 py-2.5">
                    <span>
                      Refund {r.number} · {r.methodName}
                    </span>
                    <span className={`tabular-nums ${r.isCash ? "font-medium text-rose-700" : "text-slate-500"}`}>−{money(r.totalCents)}</span>
                  </li>
                ))}
                {session.buyBacks.map((b) => (
                  <li key={b.id} className="flex justify-between px-5 py-2.5">
                    <Link href={`/trade-ins/${b.id}`} className="text-indigo-600 hover:underline">
                      Buy-back {b.number} · {b.methodName}
                    </Link>
                    <span className={`tabular-nums ${b.isCash ? "font-medium text-rose-700" : "text-slate-500"}`}>−{money(b.totalCents)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  );
}

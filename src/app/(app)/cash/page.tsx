import type { Metadata } from "next";
import Link from "next/link";
import { CashMovementButtons } from "@/components/cash/cash-movement-buttons";
import { CashSummary, DifferenceBadge } from "@/components/cash/cash-summary";
import { CloseDrawerButton } from "@/components/cash/close-drawer-button";
import { OpenDrawerForm } from "@/components/cash/open-drawer-form";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { inputClass, selectClass } from "@/components/ui/form";
import { buttonClass } from "@/components/ui/button";
import { Alert, Badge, Card, CardHeader, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { addDays, formatDateTime, parseDateInput, toDateInputValue } from "@/lib/time";
import { CASH_CATEGORY_LABELS, getCashDrawer, listCashSessions } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { outletScope } from "@/lib/outlet-filter";

export const metadata: Metadata = { title: "Cash drawer" };

export default async function CashPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "cash.view")) return <NoAccess />;
  const sp = await searchParams;

  // History filters: default last 30 days; cashiers see their own outlet
  const today = toDateInputValue(new Date());
  const todayStart = parseDateInput(today) ?? new Date();
  const fromValue = firstParam(sp.from) ?? toDateInputValue(addDays(todayStart, -29));
  const toValue = firstParam(sp.to) ?? today;
  const from = parseDateInput(fromValue) ?? undefined;
  const toStart = parseDateInput(toValue);
  const to = toStart ? addDays(toStart, 1) : undefined;
  const outletParam = firstParam(sp.outlet);
  const scope = outletScope(ctx, outletParam);

  const [profile, drawer, history] = await Promise.all([
    getBusinessProfile(ctx.db),
    getCashDrawer(ctx.db, ctx.outletId),
    listCashSessions(ctx.db, { ...scope.filter, from, to }),
  ]);
  const money = (c: number) => formatMoney(c, profile.currency);
  // Blind count: cashiers do not see the expected cash of an open drawer
  const showExpected = can(ctx.access, "cash.viewExpected") || !profile.cashBlindClose;
  const canOperate = can(ctx.access, "cash.operate");
  const session = drawer.open;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cash drawer"
        description={`${ctx.outlet.code} · ${ctx.outlet.name}`}
        actions={
          <Link href="/cash/end-of-day" className={buttonClass("secondary")}>
            End-of-day overview
          </Link>
        }
      />

      {!session ? (
        <Card>
          <CardHeader
            title="Drawer is closed"
            description={
              profile.cashRequireOpenDrawer
                ? "Count the cash and open the drawer to start selling."
                : "Count the cash and open the drawer to track cash for this outlet."
            }
          />
          <div className="px-5 py-4">
            {canOperate ? (
              <OpenDrawerForm
                currency={profile.currency}
                suggestedOpeningCents={drawer.suggestedOpeningCents}
                lastClosedLabel={drawer.lastClosedAt ? formatDateTime(drawer.lastClosedAt) : null}
              />
            ) : (
              <p className="text-sm text-slate-500">Ask a cashier or manager to open the drawer.</p>
            )}
          </div>
        </Card>
      ) : (
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                Drawer open <Badge tone="green">{session.number}</Badge>
              </span>
            }
            description={`Opened ${formatDateTime(session.openedAt)} by ${session.openedBy} · ${session.salesCount} sale(s) so far`}
            actions={
              canOperate ? (
                <div className="flex flex-wrap gap-2">
                  {can(ctx.access, "expenses.record") ? (
                    <Link href="/expenses/new?cash=1" className={buttonClass("secondary")}>
                      Record expense
                    </Link>
                  ) : null}
                  <CashMovementButtons currency={profile.currency} />
                  <CloseDrawerButton
                    sessionId={session.id}
                    currency={profile.currency}
                    openingCents={session.openingCents}
                    expectedCents={showExpected ? session.expectedCents : null}
                    // blind count: the system totals stay on the server until the drawer is closed
                    settlement={session.settlement.map((l) => (showExpected ? l : { ...l, expectedCents: 0 }))}
                  />
                </div>
              ) : null
            }
          />
          {session.expectedOpeningCents !== null && session.expectedOpeningCents !== session.openingCents ? (
            <div className="px-5 pt-4">
              <Alert tone="amber">
                Opened with {money(session.openingCents)}, but the last close left {money(session.expectedOpeningCents)}
                {session.openingNote ? ` — “${session.openingNote}”` : ""}.
              </Alert>
            </div>
          ) : null}
          {showExpected ? (
            <CashSummary totals={session.totals} currency={profile.currency} />
          ) : (
            <dl className="space-y-1.5 px-5 py-4 text-sm text-slate-600">
              <div className="flex justify-between">
                <dt>Opening balance</dt>
                <dd className="tabular-nums">{money(session.openingCents)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Cash in</dt>
                <dd className="tabular-nums">+ {money(session.totals.cashInCents)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Cash out</dt>
                <dd className="tabular-nums">− {money(session.totals.cashOutCents)}</dd>
              </div>
              <p className="pt-1 text-xs text-slate-500">Blind count: count the cash when you close — the difference is shown after closing.</p>
            </dl>
          )}
          <div className="border-t border-slate-100">
            {session.movements.length === 0 ? (
              <p className="px-5 py-4 text-sm text-slate-500">
                No cash in / out yet. Shop expenses paid from the drawer: <strong>Record expense</strong>; other cash taken out or
                put in: <strong>Cash in / out</strong>.
              </p>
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
          </div>
        </Card>
      )}

      <div>
        <h2 className="mb-3 text-sm font-semibold text-slate-900">History</h2>
        <FilterBar>
          <FilterField label="From">
            <input type="date" name="from" defaultValue={fromValue} className={inputClass} />
          </FilterField>
          <FilterField label="To">
            <input type="date" name="to" defaultValue={toValue} className={inputClass} />
          </FilterField>
          <OutletFilterField scope={scope} ctx={ctx} />
        </FilterBar>
        <Card>
          {history.length === 0 ? (
            <EmptyState title="No drawer sessions in this period" />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>No.</Th>
                  <Th>Outlet</Th>
                  <Th>Opened</Th>
                  <Th>Closed</Th>
                  <Th className="text-right">Opening</Th>
                  <Th className="text-right">Cash out</Th>
                  <Th className="text-right">Expected</Th>
                  <Th className="text-right">Counted</Th>
                  <Th>Difference</Th>
                  <Th>Cards / e-wallets</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((s) => (
                  <tr key={s.id}>
                    <Td>
                      <Link href={`/cash/${s.id}`} className="font-medium text-indigo-600 hover:underline">
                        {s.number}
                      </Link>
                    </Td>
                    <Td className="font-mono text-xs">{s.outletCode}</Td>
                    <Td className="whitespace-nowrap">
                      {formatDateTime(s.openedAt)}
                      <div className="text-xs text-slate-500">{s.openedBy}</div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {s.closedAt ? (
                        <>
                          {formatDateTime(s.closedAt)}
                          <div className="text-xs text-slate-500">{s.closedBy}</div>
                        </>
                      ) : (
                        <Badge tone="green">Open</Badge>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {money(s.openingCents)}
                      {s.openingDifferenceCents ? (
                        <div className="text-xs text-amber-700">
                          {s.openingDifferenceCents > 0 ? "+" : "−"}
                          {money(Math.abs(s.openingDifferenceCents))} vs last close
                        </div>
                      ) : null}
                    </Td>
                    <Td className="text-right tabular-nums">{s.cashOutCents !== null ? money(s.cashOutCents) : "—"}</Td>
                    <Td className="text-right tabular-nums">{s.expectedCents !== null ? money(s.expectedCents) : "—"}</Td>
                    <Td className="text-right tabular-nums">{s.countedCents !== null ? money(s.countedCents) : "—"}</Td>
                    <Td>
                      <DifferenceBadge differenceCents={s.differenceCents} currency={profile.currency} />
                    </Td>
                    <Td>
                      {s.status === "OPEN" || s.settlementDifferenceCents === null ? (
                        <span className="text-xs text-slate-400">—</span>
                      ) : s.settlementMismatches.length === 0 ? (
                        <Badge tone="green">Matched</Badge>
                      ) : (
                        <Badge tone="amber">Check {s.settlementMismatches.join(", ")}</Badge>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Card, CardHeader, EmptyState, PageHeader, Stat, StatusBadge, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDateTime } from "@/lib/time";
import { getDashboard } from "@/modules/reports";
import { differenceLabel, getOpenOrderSummary, getRepairSummary, listDrawerStatus } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { allOutletsLabel } from "@/lib/outlet-filter";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  const sp = await searchParams;
  const canSeeAll = can(ctx.access, "reports.view") && ctx.outlets.length > 1;
  const allOutlets = canSeeAll && firstParam(sp.scope) === "all";
  const outletScope = allOutlets ? ctx.outlets.map((o) => o.id) : [ctx.outletId];
  const [profile, data, drawers, orders, repairs] = await Promise.all([
    getBusinessProfile(ctx.db),
    getDashboard(ctx.db, { outletId: ctx.outletId, allOutlets, outletIds: ctx.outletIds }),
    can(ctx.access, "cash.view") ? listDrawerStatus(ctx.db, outletScope) : Promise.resolve([]),
    can(ctx.access, "orders.create") ? getOpenOrderSummary(ctx.db, outletScope) : Promise.resolve(null),
    can(ctx.access, "repairs.manage") ? getRepairSummary(ctx.db, outletScope) : Promise.resolve(null),
  ]);
  // Blind count: cashiers do not see the expected cash of an open drawer
  const showExpected = can(ctx.access, "cash.viewExpected") || !profile.cashBlindClose;
  const money = (cents: number) => formatMoney(cents, profile.currency);
  const showProfit = can(ctx.access, "reports.view");

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Good day, ${ctx.user.name.split(" ")[0]}`}
        description={
          allOutlets
            ? `Today · ${allOutletsLabel(ctx).toLowerCase()}`
            : `Today · ${ctx.outlet.name.toUpperCase() === ctx.outlet.code.toUpperCase() ? ctx.outlet.code : `${ctx.outlet.code} ${ctx.outlet.name}`}`
        }
        actions={
          canSeeAll ? (
            <div className="flex rounded-md bg-white p-0.5 ring-1 ring-slate-200">
              <Link
                href="/dashboard"
                className={`rounded px-3 py-1 text-sm ${!allOutlets ? "bg-indigo-600 text-white" : "text-slate-600"}`}
              >
                This outlet
              </Link>
              <Link
                href="/dashboard?scope=all"
                className={`rounded px-3 py-1 text-sm ${allOutlets ? "bg-indigo-600 text-white" : "text-slate-600"}`}
              >
                {allOutletsLabel(ctx)}
              </Link>
            </div>
          ) : null
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Sales today" value={money(data.today.salesCents)} hint={`${data.today.salesCount} transactions`} />
        <Stat label="Refunds today" value={money(data.today.refundsCents)} hint={`Net ${money(data.today.netCents)}`} />
        <Stat label="Items sold" value={data.today.itemsSold} />
        {showProfit ? (
          <Stat label="Gross profit" value={money(data.today.grossProfitCents)} hint="Excl. tax, before refunds" />
        ) : (
          <Stat label="Units in stock" value={data.stock.serializedUnits} />
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title="Recent sales"
            actions={
              <Link href="/sales" className="text-sm text-indigo-600 hover:underline">
                View all
              </Link>
            }
          />
          {data.recentSales.length === 0 ? (
            <EmptyState title="No sales yet">
              <Link href="/pos" className={buttonClass("primary", "sm", "mt-3")}>
                Open POS
              </Link>
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Receipt</Th>
                  <Th>Time</Th>
                  <Th>Cashier</Th>
                  <Th>Status</Th>
                  <Th className="text-right">Total</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recentSales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <Td>
                      <Link href={`/sales/${s.id}`} className="font-medium text-indigo-600 hover:underline">
                        {s.number}
                      </Link>
                    </Td>
                    <Td>{formatDateTime(s.createdAt)}</Td>
                    <Td>{s.cashier}</Td>
                    <Td>
                      <StatusBadge status={s.status} />
                    </Td>
                    <Td className="text-right tabular-nums">{money(s.totalCents)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Payments today" />
            {data.paymentsByMethod.length === 0 ? (
              <EmptyState title="No payments yet" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.paymentsByMethod.map((p) => (
                  <li key={p.methodName} className="flex justify-between px-5 py-2.5 text-sm">
                    <span className="text-slate-600">{p.methodName}</span>
                    <span className="font-medium tabular-nums">{money(p.amountCents)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {orders && orders.reservations.open > 0 ? (
            <Card>
              <CardHeader
                title="Reservations"
                description={`${orders.reservations.open} open · deposits held ${money(orders.reservations.depositsCents)}`}
              />
              {orders.reservations.overdue > 0 ? (
                <ul className="divide-y divide-slate-100 text-sm">
                  <li className="flex justify-between px-5 py-2.5">
                    <span className="text-rose-700">Past the keep-until date</span>
                    <span className="font-medium tabular-nums">{orders.reservations.overdue}</span>
                  </li>
                </ul>
              ) : null}
              <div className="border-t border-slate-100 px-5 py-2.5 text-sm">
                <Link href="/reservations" className="font-medium text-indigo-600 hover:underline">
                  View reservations →
                </Link>
              </div>
            </Card>
          ) : null}

          {orders && orders.preorders.open > 0 ? (
            <Card>
              <CardHeader title="Pre-orders" description={`${orders.preorders.open} open · deposits held ${money(orders.preorders.depositsCents)}`} />
              <ul className="divide-y divide-slate-100 text-sm">
                {orders.preorders.ready > 0 ? (
                  <li className="flex justify-between px-5 py-2.5">
                    <span className="text-emerald-700">Arrived — ready to collect</span>
                    <span className="font-medium tabular-nums">{orders.preorders.ready}</span>
                  </li>
                ) : null}
                {orders.preorders.waiting > 0 ? (
                  <li className="flex justify-between px-5 py-2.5">
                    <span className="text-amber-700">Waiting for stock</span>
                    <span className="font-medium tabular-nums">{orders.preorders.waiting}</span>
                  </li>
                ) : null}
              </ul>
              <div className="border-t border-slate-100 px-5 py-2.5 text-sm">
                <Link href="/pre-orders" className="font-medium text-indigo-600 hover:underline">
                  View pre-orders →
                </Link>
              </div>
            </Card>
          ) : null}

          {repairs && repairs.inShop > 0 ? (
            <Card>
              <CardHeader title="Repairs" description={`${repairs.inShop} device(s) in the shop`} />
              <ul className="divide-y divide-slate-100 text-sm">
                {repairs.ready > 0 ? (
                  <li className="flex justify-between px-5 py-2.5">
                    <span className="text-emerald-700">Ready for pickup</span>
                    <span className="font-medium tabular-nums">{repairs.ready}</span>
                  </li>
                ) : null}
                {repairs.overdue > 0 ? (
                  <li className="flex justify-between px-5 py-2.5">
                    <span className="text-rose-700">Past the expected date</span>
                    <span className="font-medium tabular-nums">{repairs.overdue}</span>
                  </li>
                ) : null}
                {repairs.waitingParts > 0 ? (
                  <li className="flex justify-between px-5 py-2.5">
                    <span className="text-amber-700">Waiting for parts</span>
                    <span className="font-medium tabular-nums">{repairs.waitingParts}</span>
                  </li>
                ) : null}
                {repairs.sentOut > 0 ? (
                  <li className="flex justify-between px-5 py-2.5">
                    <span className="text-slate-700">At outside repairers</span>
                    <span className="font-medium tabular-nums">{repairs.sentOut}</span>
                  </li>
                ) : null}
              </ul>
              <div className="border-t border-slate-100 px-5 py-2.5 text-sm">
                <Link href="/repairs" className="font-medium text-indigo-600 hover:underline">
                  View repairs →
                </Link>
              </div>
            </Card>
          ) : null}

          {drawers.length > 0 ? (
            <Card>
              <CardHeader title="Cash drawers" />
              <ul className="divide-y divide-slate-100 text-sm">
                {drawers.map((d) => (
                  <li key={d.outletId} className="flex items-start justify-between gap-3 px-5 py-2.5">
                    <span>
                      <span className="font-mono text-xs">{d.outletCode}</span>{" "}
                      {d.open ? (
                        <Link href={`/cash/${d.open.id}`} className="text-emerald-700 hover:underline">
                          Open since {formatDateTime(d.open.openedAt)}
                        </Link>
                      ) : (
                        <span className="text-slate-500">Closed</span>
                      )}
                      <span className="block text-xs text-slate-500">
                        {d.open
                          ? `by ${d.open.openedBy}`
                          : d.lastClose
                            ? `Last closed ${formatDateTime(d.lastClose.closedAt)}`
                            : "Never opened"}
                      </span>
                    </span>
                    <span className="text-right tabular-nums">
                      {d.open ? (
                        showExpected ? (
                          <>
                            {money(d.open.expectedCents)}
                            <span className="block text-xs text-slate-500">expected now</span>
                          </>
                        ) : null
                      ) : d.lastClose && d.lastClose.differenceCents !== null ? (
                        <Link
                          href={`/cash/${d.lastClose.id}`}
                          className={`text-xs hover:underline ${d.lastClose.differenceCents === 0 ? "text-emerald-700" : "text-rose-700"}`}
                        >
                          {differenceLabel(d.lastClose.differenceCents, money)}
                        </Link>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="border-t border-slate-100 px-5 py-2.5 text-sm">
                <Link href="/cash" className="font-medium text-indigo-600 hover:underline">
                  Cash drawer →
                </Link>
              </div>
            </Card>
          ) : null}

          {data.tradeIns.count > 0 ? (
            <Card>
              <CardHeader
                title="Trade-ins today"
                description={`${data.tradeIns.count} record${data.tradeIns.count === 1 ? "" : "s"} · ${money(data.tradeIns.totalCents)}`}
              />
              <ul className="divide-y divide-slate-100 text-sm">
                {data.tradeIns.creditCents > 0 ? (
                  <li className="flex justify-between px-5 py-2.5">
                    <span className="text-slate-600">Credited to sales</span>
                    <span className="font-medium tabular-nums">{money(data.tradeIns.creditCents)}</span>
                  </li>
                ) : null}
                {data.tradeIns.payoutsByMethod.map((p) => (
                  <li key={p.methodName} className="flex justify-between px-5 py-2.5">
                    <span className="text-slate-600">Paid out · {p.methodName}</span>
                    <span className="font-medium tabular-nums text-rose-700">−{money(p.amountCents)}</span>
                  </li>
                ))}
              </ul>
              <div className="border-t border-slate-100 px-5 py-2.5 text-sm">
                <Link href="/trade-ins" className="font-medium text-indigo-600 hover:underline">
                  View trade-ins →
                </Link>
              </div>
            </Card>
          ) : null}

          {data.incomingTransfers.length > 0 ? (
            <Card>
              <CardHeader title="Incoming transfers" description="Waiting for you to confirm receipt" />
              <ul className="divide-y divide-slate-100">
                {data.incomingTransfers.map((t) => (
                  <li key={t.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                    <Link href={`/transfers/${t.id}`} className="font-medium text-indigo-600 hover:underline">
                      {t.number}
                    </Link>
                    <span className="text-slate-500">
                      from {t.fromOutlet} · {t.quantity} pcs
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          <Card>
            <CardHeader
              title="Low stock"
              description={`${ctx.outlet.code} · at or below minimum`}
              actions={
                <Link href="/inventory?low=1" className="text-sm text-indigo-600 hover:underline">
                  View
                </Link>
              }
            />
            {data.lowStock.length === 0 ? (
              <EmptyState title="All good" />
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.lowStock.map((i) => (
                  <li key={i.variantId} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                    <span className="min-w-0 truncate text-slate-700">{i.label}</span>
                    <span className={`shrink-0 tabular-nums ${i.quantity === 0 ? "text-rose-600" : "text-amber-600"}`}>
                      {i.quantity} / {i.minStock}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {data.byOutlet.length > 0 ? (
        <Card>
          <CardHeader title="Sales by outlet (today)" />
          <Table>
            <thead>
              <tr>
                <Th>Outlet</Th>
                <Th className="text-right">Transactions</Th>
                <Th className="text-right">Sales</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.byOutlet.map((o) => (
                <tr key={o.outletId}>
                  <Td className="font-medium">{o.outletCode}</Td>
                  <Td className="text-right tabular-nums">{o.salesCount}</Td>
                  <Td className="text-right tabular-nums">{money(o.salesCents)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Stat label="Phones / devices in stock" value={data.stock.serializedUnits} hint={allOutlets ? "All outlets" : ctx.outlet.code} />
        <Stat label="Accessories in stock" value={data.stock.quantityItems} hint={allOutlets ? "All outlets" : ctx.outlet.code} />
        {showProfit ? <Stat label="Stock value (cost)" value={money(data.stock.costValueCents)} /> : null}
      </div>
    </div>
  );
}

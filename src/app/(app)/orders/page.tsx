import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate } from "@/lib/time";
import { listOrders, ORDER_STATUS_LABELS, overdueDays, type OrderStatusValue } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Orders & deposits" };

const STATUSES: OrderStatusValue[] = ["OPEN", "COMPLETED", "CANCELLED"];

export default async function OrdersPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.role, "orders.create")) return <NoAccess />;
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const statusParam = firstParam(sp.status) ?? "OPEN";
  const status = STATUSES.find((s) => s === statusParam);
  const canSwitch = can(ctx.role, "outlets.switch");
  const outletParam = firstParam(sp.outlet);
  const outletId = canSwitch ? (outletParam === "all" ? undefined : (outletParam ?? ctx.outletId)) : ctx.outletId;
  const [profile, rows] = await Promise.all([getBusinessProfile(ctx.db), listOrders(ctx.db, { outletId, status, q })]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const deposits = rows.filter((r) => r.status === "OPEN").reduce((s, r) => s + r.depositCents, 0);

  return (
    <div>
      <PageHeader
        title="Orders & deposits"
        description={
          status === "OPEN" ? `${rows.length} open order(s) · deposits held ${money(deposits)}` : `${rows.length} order(s)`
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/orders/new?type=preorder" className={buttonClass("secondary")}>
              <Icon name="plus" className="h-4 w-4" /> New pre-order
            </Link>
            <Link href="/orders/new" className={buttonClass("primary")}>
              <Icon name="plus" className="h-4 w-4" /> New order
            </Link>
          </div>
        }
      />
      <FilterBar>
        <FilterField label="Status">
          <select name="status" defaultValue={status ?? "all"} className={selectClass}>
            <option value="OPEN">Open</option>
            <option value="COMPLETED">Collected</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="all">All</option>
          </select>
        </FilterField>
        {canSwitch ? (
          <FilterField label="Outlet">
            <select name="outlet" defaultValue={outletParam ?? ctx.outletId} className={selectClass}>
              <option value="all">All outlets</option>
              {ctx.outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} · {o.name}
                </option>
              ))}
            </select>
          </FilterField>
        ) : null}
        <FilterField label="Search">
          <input name="q" defaultValue={q} placeholder="Order no., customer, phone, product, IMEI" className={`${inputClass} w-72`} />
        </FilterField>
      </FilterBar>
      <Card>
        {rows.length === 0 ? (
          <EmptyState title={status === "OPEN" ? "No open orders" : "No orders found"}>
            Take a deposit to reserve phones or accessories in stock, or for items that are not in stock yet.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Order</Th>
                <Th>Customer</Th>
                <Th>Items</Th>
                <Th className="text-right">Total</Th>
                <Th className="text-right">Deposit</Th>
                <Th className="text-right">Balance</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((o) => {
                const late = o.status === "OPEN" ? overdueDays(o.holdUntil) : 0;
                return (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <Td className="whitespace-nowrap">
                      <Link href={`/orders/${o.id}`} className="font-medium text-indigo-600 hover:underline">
                        {o.number}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {formatDate(o.createdAt)} · {o.outletCode}
                      </div>
                    </Td>
                    <Td>
                      {o.customer.name}
                      <div className="text-xs text-slate-500">{o.customer.phone}</div>
                    </Td>
                    <Td>
                      {o.description}
                      <div className="text-xs text-slate-500">
                        {o.items
                          .filter((i) => i.identifier)
                          .slice(0, 3)
                          .map((i) => (
                            <span key={i.id} className="mr-2 font-mono">
                              {i.identifier}
                            </span>
                          ))}
                        {o.status === "OPEN" && o.items.some((i) => !i.ready) ? (
                          <span className="text-amber-700">{o.items.filter((i) => !i.ready).length} pre-order</span>
                        ) : null}
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums">{money(o.priceCents)}</Td>
                    <Td className="text-right tabular-nums">{money(o.depositCents)}</Td>
                    <Td className="text-right tabular-nums">{o.status === "OPEN" ? money(Math.max(0, o.priceCents - o.depositCents)) : "—"}</Td>
                    <Td>
                      <Badge tone={o.status === "OPEN" ? (late > 0 ? "red" : "blue") : o.status === "COMPLETED" ? "green" : "gray"}>
                        {o.status === "OPEN" && late > 0 ? `Overdue ${late}d` : ORDER_STATUS_LABELS[o.status]}
                      </Badge>
                      {o.status === "OPEN" && o.holdUntil ? <div className="text-xs text-slate-500">until {formatDate(o.holdUntil)}</div> : null}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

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
import { listOrders, ORDER_KIND_PATHS, ORDER_KIND_PLURAL, ORDER_STATUS_LABELS, orderHref, overdueDays, type OrderKindValue, type OrderStatusValue } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

const STATUSES: OrderStatusValue[] = ["OPEN", "COMPLETED", "CANCELLED"];

/** List of reservations (/reservations) or pre-orders (/pre-orders) — the two are kept apart. */
export async function OrderListPage({ kind, searchParams }: { kind: OrderKindValue; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.role, "orders.create")) return <NoAccess />;
  const sp = await searchParams;
  const reserve = kind === "RESERVE";
  const q = firstParam(sp.q);
  const statusParam = firstParam(sp.status) ?? "OPEN";
  const status = STATUSES.find((s) => s === statusParam);
  const canSwitch = can(ctx.role, "outlets.switch");
  const outletParam = firstParam(sp.outlet);
  const outletId = canSwitch ? (outletParam === "all" ? undefined : (outletParam ?? ctx.outletId)) : ctx.outletId;
  const [profile, rows] = await Promise.all([getBusinessProfile(ctx.db), listOrders(ctx.db, { kind, outletId, status, q })]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const open = rows.filter((r) => r.status === "OPEN");
  const deposits = open.reduce((s, r) => s + r.depositCents, 0);
  const readyToCollect = open.filter((r) => r.items.every((i) => i.ready)).length;
  const base = ORDER_KIND_PATHS[kind];

  return (
    <div>
      <PageHeader
        title={ORDER_KIND_PLURAL[kind]}
        description={
          status === "OPEN"
            ? reserve
              ? `${rows.length} open · deposits held ${money(deposits)} — items in stock, kept for the customer`
              : `${rows.length} open · ${readyToCollect} ready to collect · deposits held ${money(deposits)} — models not in stock yet`
            : `${rows.length} found`
        }
        actions={
          <Link href={`${base}/new`} className={buttonClass("primary")}>
            <Icon name="plus" className="h-4 w-4" /> {reserve ? "New reservation" : "New pre-order"}
          </Link>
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
          <input name="q" defaultValue={q} placeholder="Number, customer, phone, product, IMEI" className={`${inputClass} w-72`} />
        </FilterField>
      </FilterBar>
      <Card>
        {rows.length === 0 ? (
          <EmptyState title={status === "OPEN" ? `No open ${ORDER_KIND_PLURAL[kind].toLowerCase()}` : "Nothing found"}>
            {reserve
              ? "Take a deposit to keep phones or accessories that are in stock for a customer."
              : "Take a deposit for models that are not in stock yet — e.g. a new phone before launch."}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>{reserve ? "Reservation" : "Pre-order"}</Th>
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
                const arrived = o.items.filter((i) => i.ready).length;
                const allArrived = arrived === o.items.length;
                return (
                  <tr key={o.id} className="hover:bg-slate-50">
                    <Td className="whitespace-nowrap">
                      <Link href={orderHref(kind, o.id)} className="font-medium text-indigo-600 hover:underline">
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
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums">{money(o.priceCents)}</Td>
                    <Td className="text-right tabular-nums">{money(o.depositCents)}</Td>
                    <Td className="text-right tabular-nums">{o.status === "OPEN" ? money(Math.max(0, o.priceCents - o.depositCents)) : "—"}</Td>
                    <Td>
                      {o.status !== "OPEN" ? (
                        <Badge tone={o.status === "COMPLETED" ? "green" : "gray"}>{ORDER_STATUS_LABELS[o.status]}</Badge>
                      ) : reserve ? (
                        <Badge tone={late > 0 ? "red" : "blue"}>{late > 0 ? `Overdue ${late}d` : "Open"}</Badge>
                      ) : allArrived ? (
                        <Badge tone="green">Ready to collect</Badge>
                      ) : (
                        <Badge tone="amber">
                          Waiting · {arrived}/{o.items.length} arrived
                        </Badge>
                      )}
                      {o.status === "OPEN" && o.holdUntil ? (
                        <div className={`text-xs ${late > 0 ? "text-rose-600" : "text-slate-500"}`}>
                          {reserve ? "until" : "expected"} {formatDate(o.holdUntil)}
                        </div>
                      ) : null}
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

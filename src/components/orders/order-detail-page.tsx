import Link from "next/link";
import { redirect } from "next/navigation";
import { OrderActions, OrderItemArrived } from "@/components/orders/order-actions";
import { NoAccess } from "@/components/no-access";
import { Alert, Badge, Card, CardHeader, DetailList, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate, formatDateTime, toDateInputValue } from "@/lib/time";
import {
  getOrderDetail,
  listPaymentMethods,
  ORDER_KIND_LABELS,
  ORDER_KIND_PATHS,
  ORDER_KIND_PLURAL,
  ORDER_STATUS_LABELS,
  orderHref,
  overdueDays,
  type OrderKindValue,
} from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { worksAt } from "@/lib/service-context";

/** One reservation (/reservations/[id]) or pre-order (/pre-orders/[id]). */
export async function OrderDetailPage({
  kind,
  params,
  searchParams,
}: {
  kind: OrderKindValue;
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "orders.create")) return <NoAccess />;
  const { id } = await params;
  const sp = await searchParams;
  const [profile, o, methods] = await Promise.all([getBusinessProfile(ctx.db), getOrderDetail(ctx.db, id), listPaymentMethods(ctx.db)]);
  // a reservation opened under /pre-orders (or the other way round): show it on its own page
  if (o.kind !== kind) redirect(orderHref(o.kind, o.id));
  if (!worksAt(ctx, o.outletId)) return <NoAccess />;
  const reserve = kind === "RESERVE";
  const label = ORDER_KIND_LABELS[kind];
  const money = (c: number) => formatMoney(c, profile.currency);
  const balance = Math.max(0, o.priceCents - o.depositCents);
  const isOpen = o.status === "OPEN";
  const here = o.outletId === ctx.outletId;
  const late = isOpen ? overdueDays(o.holdUntil) : 0;
  const phonesWaiting = o.items.filter((i) => i.serialized && !i.stockUnitId);
  const waiting = o.items.filter((i) => !i.ready);

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href={ORDER_KIND_PATHS[kind]} className="text-indigo-600 hover:underline">
            ← {ORDER_KIND_PLURAL[kind]}
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-3">
            {label} {o.number}
            {!isOpen ? (
              <Badge tone={o.status === "COMPLETED" ? "green" : "gray"}>{ORDER_STATUS_LABELS[o.status]}</Badge>
            ) : late > 0 ? (
              <Badge tone="red">Overdue {late} day(s)</Badge>
            ) : reserve ? (
              <Badge tone="blue">Open</Badge>
            ) : waiting.length === 0 ? (
              <Badge tone="green">Ready to collect</Badge>
            ) : (
              <Badge tone="amber">
                Waiting · {o.items.length - waiting.length}/{o.items.length} arrived
              </Badge>
            )}
          </span>
        }
        description={`${formatDateTime(o.createdAt)} · ${o.outletCode} · by ${o.createdBy}`}
      />

      {firstParam(sp.created) === "1" ? (
        <Alert tone="green">
          {label} saved and the deposit recorded.{" "}
          <Link href={`/order-receipt/${o.id}?print=1`} target="_blank" className="font-medium underline">
            Print the deposit receipt
          </Link>{" "}
          for the customer.
        </Alert>
      ) : null}
      {firstParam(sp.changed) === "1" && isOpen ? (
        <Alert tone="green">
          {label} changed.{" "}
          <Link href={`/order-receipt/${o.id}?print=1`} target="_blank" className="font-medium underline">
            Print a new deposit receipt
          </Link>{" "}
          for the customer — the old one shows the old items / prices / date.
        </Alert>
      ) : null}
      {isOpen && !here ? (
        <Alert tone="amber">
          This {label.toLowerCase()} belongs to {o.outletCode}. Switch to that outlet to collect, change, add a deposit or cancel it.
        </Alert>
      ) : null}
      {isOpen && here && !reserve && waiting.length > 0 ? (
        <Alert tone="amber">
          {waiting.length} item(s) not arrived yet — when one arrives, use the button on the item.
          {phonesWaiting.length > 0 ? " It can be collected after every phone has its IMEI." : ""}
        </Alert>
      ) : null}
      {isOpen && here && !reserve && waiting.length === 0 ? (
        <Alert tone="green">Everything has arrived — tell the customer it is ready to collect.</Alert>
      ) : null}

      {isOpen && here ? (
        <OrderActions
          orderId={o.id}
          kind={kind}
          currency={profile.currency}
          balanceCents={balance}
          depositCents={o.depositCents}
          canCollect={phonesWaiting.length === 0}
          canCancel={can(ctx.access, "orders.cancel")}
          paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
          items={o.items}
          holdUntil={o.holdUntil ? toDateInputValue(new Date(o.holdUntil)) : ""}
          notes={o.notes ?? ""}
        />
      ) : (
        <div>
          <Link href={`/order-receipt/${o.id}`} target="_blank" className="text-sm text-indigo-600 hover:underline">
            Deposit receipt →
          </Link>
        </div>
      )}

      <Card>
        <CardHeader title={`Items (${o.items.length})`} />
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th>Status</Th>
              <Th className="text-right">Qty</Th>
              <Th className="text-right">Price</Th>
              <Th className="text-right">Total</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {o.items.map((i) => (
              <tr key={i.id}>
                <Td>
                  {i.description}
                  <div className="text-xs text-slate-500">{i.sku}</div>
                </Td>
                <Td>
                  {i.ready ? (
                    <span>
                      <Badge tone={reserve ? "purple" : "green"}>{reserve ? (i.serialized ? "Reserved" : "Set aside") : "Arrived"}</Badge>{" "}
                      {i.identifier ? <span className="font-mono text-xs">{i.identifier}</span> : null}
                    </span>
                  ) : (
                    <Badge tone="amber">{i.serialized ? "Waiting — no phone yet" : "Waiting for stock"}</Badge>
                  )}
                  {isOpen && here && !i.ready ? (
                    <div className="mt-1.5">
                      <OrderItemArrived orderId={o.id} item={i} />
                    </div>
                  ) : null}
                </Td>
                <Td className="text-right tabular-nums">{i.quantity}</Td>
                <Td className="text-right tabular-nums">{money(i.unitPriceCents)}</Td>
                <Td className="text-right tabular-nums">{money(i.unitPriceCents * i.quantity)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={label} />
          <DetailList
            items={[
              {
                label: "Customer",
                value: (
                  <Link href={`/customers/${o.customer.id}`} className="text-indigo-600 hover:underline">
                    {o.customer.name}
                    {o.customer.phone ? ` · ${o.customer.phone}` : ""}
                  </Link>
                ),
              },
              { label: reserve ? "Keep until" : "Expected / keep until", value: o.holdUntil ? formatDate(o.holdUntil) : "—" },
              { label: "Notes", value: o.notes ?? "—" },
              ...(o.sale
                ? [
                    {
                      label: "Collected",
                      value: (
                        <Link href={`/sales/${o.sale.id}`} className="text-indigo-600 hover:underline">
                          {o.sale.number} · {o.completedAt ? formatDateTime(o.completedAt) : ""}
                        </Link>
                      ),
                    },
                  ]
                : []),
              ...(o.status === "CANCELLED"
                ? [
                    { label: "Cancelled", value: `${o.cancelledAt ? formatDateTime(o.cancelledAt) : ""} · ${o.cancelledBy ?? ""}` },
                    { label: "Reason", value: o.cancelReason ?? "—" },
                    { label: "Deposit kept", value: money(o.forfeitedCents) },
                  ]
                : []),
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Money" />
          <dl className="space-y-1.5 px-5 py-4 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-600">Total</dt>
              <dd className="tabular-nums">{money(o.priceCents)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-600">Deposit paid</dt>
              <dd className="tabular-nums">{money(o.depositCents)}</dd>
            </div>
            {o.depositTaxCents !== 0 ? (
              <div className="flex justify-between text-xs text-slate-500">
                <dt>{profile.taxName} included in the deposit (reported when received)</dt>
                <dd className="tabular-nums">{money(o.depositTaxCents)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-semibold">
              <dt>{isOpen ? "Balance on collection" : "Balance"}</dt>
              <dd className="tabular-nums">{isOpen ? money(balance) : "—"}</dd>
            </div>
          </dl>
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Type</Th>
                <Th>Method</Th>
                <Th className="text-right">Amount</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {o.payments.map((p) => (
                <tr key={p.id}>
                  <Td className="whitespace-nowrap">
                    {formatDateTime(p.createdAt)}
                    <div className="text-xs text-slate-500">{p.createdBy}</div>
                  </Td>
                  <Td>{p.kind === "DEPOSIT" ? "Deposit" : "Refund"}</Td>
                  <Td>
                    {p.methodName}
                    {p.reference ? <div className="text-xs text-slate-500">{p.reference}</div> : null}
                  </Td>
                  <Td className={`text-right tabular-nums ${p.kind === "REFUND" ? "text-rose-700" : ""}`}>
                    {p.kind === "REFUND" ? "−" : ""}
                    {money(p.amountCents)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>

      {o.changes.length > 0 ? (
        <Card>
          <CardHeader title="Changes" description={`Items, prices, dates and notes changed after the ${label.toLowerCase()} was made${reserve ? "" : ", items that arrived"}`} />
          <ul className="divide-y divide-slate-100 text-sm">
            {o.changes.map((c) => (
              <li key={c.id} className="px-5 py-2.5">
                <div>{c.summary}</div>
                <div className="text-xs text-slate-500">
                  {formatDateTime(c.createdAt)} · {c.user}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

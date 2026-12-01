import type { Metadata } from "next";
import Link from "next/link";
import { RepairStatusBadge } from "@/components/repairs/repair-status-badge";
import { CustomerFormButton } from "@/components/customers/customer-form-button";
import { NoAccess } from "@/components/no-access";
import { Badge, Card, CardHeader, PageHeader, Stat, StatusBadge, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/time";
import { getCustomerDetail, ORDER_KIND_LABELS, orderHref } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { outletScope } from "@/lib/outlet-filter";

export const metadata: Metadata = { title: "Customer" };

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "customers.manage")) return <NoAccess />;
  const { id } = await params;
  const [profile, c] = await Promise.all([getBusinessProfile(ctx.db), getCustomerDetail(ctx.db, id, outletScope(ctx, "all").filter)]);
  const money = (cents: number) => formatMoney(cents, profile.currency);

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href="/customers" className="text-indigo-600 hover:underline">
            ← Customers
          </Link>
        }
        title={c.name}
        description={[c.phone, c.email, `customer since ${formatDate(c.createdAt)}`].filter(Boolean).join(" · ")}
        actions={<CustomerFormButton customer={{ id: c.id, name: c.name, phone: c.phone, email: c.email, notes: c.notes }} />}
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Purchases" value={c.salesCount} />
        <Stat label="Spent (after refunds)" value={money(c.spentCents)} />
        <Stat label="Devices bought" value={c.devices.length} />
        <Stat label="Trade-ins" value={c.tradeIns.length} />
      </div>

      {c.notes ? (
        <Card>
          <CardHeader title="Notes" />
          <p className="whitespace-pre-line px-5 py-4 text-sm text-slate-700">{c.notes}</p>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Devices bought" description="IMEI / serial numbers — for warranty checks" />
        {c.devices.length === 0 ? (
          <p className="px-5 py-4 text-sm text-slate-500">None.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Device</Th>
                <Th>IMEI / serial</Th>
                <Th>Bought</Th>
                <Th>Receipt</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {c.devices.map((d) => (
                <tr key={`${d.saleId}-${d.imei}`}>
                  <Td>
                    {d.description} {d.refunded ? <Badge tone="red">Refunded</Badge> : null}
                  </Td>
                  <Td className="font-mono text-xs">{d.imei}</Td>
                  <Td className="whitespace-nowrap">{formatDate(d.soldAt)}</Td>
                  <Td>
                    <Link href={`/sales/${d.saleId}`} className="text-indigo-600 hover:underline">
                      {d.saleNumber}
                    </Link>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title="Purchase history" description={c.sales.length >= 200 ? "Latest 200" : undefined} />
        {c.sales.length === 0 ? (
          <p className="px-5 py-4 text-sm text-slate-500">No purchases yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Receipt</Th>
                <Th>Date</Th>
                <Th>Outlet</Th>
                <Th>Items</Th>
                <Th>Status</Th>
                <Th className="text-right">Total</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {c.sales.map((s) => (
                <tr key={s.id}>
                  <Td>
                    <Link href={`/sales/${s.id}`} className="font-medium text-indigo-600 hover:underline">
                      {s.number}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">{formatDateTime(s.createdAt)}</Td>
                  <Td className="font-mono text-xs">{s.outletCode}</Td>
                  <Td className="text-slate-600">{s.items.join(", ")}</Td>
                  <Td>
                    <StatusBadge status={s.status} />
                  </Td>
                  <Td className="text-right tabular-nums">
                    {money(s.totalCents)}
                    {s.refundedCents > 0 ? <div className="text-xs text-rose-600">−{money(s.refundedCents)}</div> : null}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {c.orders.length > 0 ? (
        <Card>
          <CardHeader title="Reservations & pre-orders" />
          <ul className="divide-y divide-slate-100 text-sm">
            {c.orders.map((o) => (
              <li key={o.id} className="flex justify-between gap-3 px-5 py-2.5">
                <span>
                  <span className="text-slate-500">{ORDER_KIND_LABELS[o.kind]}</span>{" "}
                  <Link href={orderHref(o.kind, o.id)} className="text-indigo-600 hover:underline">
                    {o.number}
                  </Link>{" "}
                  · {formatDate(o.createdAt)} · {o.description}{" "}
                  <Badge tone={o.status === "OPEN" ? "blue" : o.status === "COMPLETED" ? "green" : "gray"}>
                    {o.status === "OPEN" ? "Open" : o.status === "COMPLETED" ? "Collected" : "Cancelled"}
                  </Badge>
                </span>
                <span className="whitespace-nowrap tabular-nums">deposit {money(o.depositCents)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {c.repairs.length > 0 ? (
        <Card>
          <CardHeader title="Repairs" />
          <ul className="divide-y divide-slate-100 text-sm">
            {c.repairs.map((r) => (
              <li key={r.id} className="flex justify-between gap-3 px-5 py-2.5">
                <span>
                  <Link href={`/repairs/${r.id}`} className="text-indigo-600 hover:underline">
                    {r.number}
                  </Link>{" "}
                  · {formatDate(r.createdAt)} · {r.device} — <span className="text-slate-600">{r.problem}</span>{" "}
                  <RepairStatusBadge status={r.status} />
                </span>
                <span className="whitespace-nowrap tabular-nums">{r.chargeCents > 0 ? money(r.chargeCents) : "—"}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {c.tradeIns.length > 0 ? (
        <Card>
          <CardHeader title="Trade-ins" description="Devices this customer sold to us" />
          <ul className="divide-y divide-slate-100 text-sm">
            {c.tradeIns.map((t) => (
              <li key={t.id} className="flex justify-between px-5 py-2.5">
                <span>
                  <Link href={`/trade-ins/${t.id}`} className="text-indigo-600 hover:underline">
                    {t.number}
                  </Link>{" "}
                  · {formatDate(t.createdAt)} · {t.devices} device{t.devices === 1 ? "" : "s"} ·{" "}
                  {t.settlement === "SALE_CREDIT" ? "trade-in" : "buy-back"}
                </span>
                <span className="tabular-nums">{money(t.totalCents)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

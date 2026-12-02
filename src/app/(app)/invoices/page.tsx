import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { InvoiceNav } from "@/components/invoices/invoice-nav";
import { NoAccess } from "@/components/no-access";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { outletScope } from "@/lib/outlet-filter";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate } from "@/lib/time";
import { INVOICE_STATUS_LABELS, listCompanyCustomers, listInvoices } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Company invoices" };

const TONE = { PAID: "green", UNPAID: "amber", PARTLY_PAID: "blue", OVERDUE: "red" } as const;

export default async function InvoicesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view")) return <NoAccess />;
  const sp = await searchParams;
  const statusParam = firstParam(sp.status);
  const status = statusParam === "open" || statusParam === "overdue" || statusParam === "paid" ? statusParam : undefined;
  const customerId = firstParam(sp.customer) || undefined;
  const q = firstParam(sp.q);
  const outletParam = firstParam(sp.outlet);
  const scope = outletScope(ctx, outletParam, "all");
  const [profile, invoices, customers] = await Promise.all([
    getBusinessProfile(ctx.db),
    listInvoices(ctx.db, { ...scope.filter, status, customerId, q }),
    listCompanyCustomers(ctx.db),
  ]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const owed = invoices.reduce((s, i) => s + i.balanceCents, 0);
  const overdue = invoices.filter((i) => i.status === "OVERDUE").reduce((s, i) => s + i.balanceCents, 0);

  return (
    <div>
      <PageHeader
        title="Company invoices"
        description="Wholesale / B2B: tax invoices to companies, on credit"
        actions={
          can(ctx.access, "invoices.manage") ? (
            <Link href="/invoices/new" className={buttonClass("primary")}>
              <Icon name="plus" className="h-4 w-4" /> New invoice
            </Link>
          ) : null
        }
      />
      <InvoiceNav active="invoices" />
      <FilterBar>
        <FilterField label="Show">
          <select name="status" defaultValue={status ?? ""} className={selectClass}>
            <option value="">All invoices</option>
            <option value="open">Not fully paid</option>
            <option value="overdue">Overdue</option>
            <option value="paid">Paid</option>
          </select>
        </FilterField>
        <FilterField label="Company">
          <select name="customer" defaultValue={customerId ?? ""} className={selectClass}>
            <option value="">All</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </FilterField>
        <OutletFilterField scope={scope} ctx={ctx} />
        <FilterField label="Search">
          <input name="q" defaultValue={q} placeholder="INV no., company, PO, IMEI" className={`${inputClass} w-56`} />
        </FilterField>
      </FilterBar>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Invoices" value={String(invoices.length)} />
        <Stat label="Still owed" value={money(owed)} />
        <Stat label="Overdue" value={money(overdue)} />
      </div>
      <Card>
        {invoices.length === 0 ? (
          <EmptyState title="No invoices">Issue an invoice to a company with “New invoice”.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Invoice</Th>
                <Th>Company</Th>
                <Th>Outlet</Th>
                <Th>Date</Th>
                <Th>Due</Th>
                <Th className="text-right">Total</Th>
                <Th className="text-right">Owed</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((i) => (
                <tr key={i.id}>
                  <Td>
                    <Link href={`/sales/${i.id}`} className="font-medium text-indigo-600 hover:underline">
                      {i.number}
                    </Link>
                    {i.zeroRated ? <div className="text-xs text-slate-500">Export · GST 0%</div> : null}
                  </Td>
                  <Td>
                    {i.customerId ? (
                      <Link href={`/invoices/customers/${i.customerId}`} className="hover:underline">
                        {i.customerName}
                      </Link>
                    ) : (
                      i.customerName
                    )}
                  </Td>
                  <Td className="font-mono text-xs">{i.outletCode}</Td>
                  <Td className="whitespace-nowrap">{formatDate(i.createdAt)}</Td>
                  <Td className="whitespace-nowrap">
                    {i.dueDate ? formatDate(i.dueDate) : "—"}
                    {i.daysOverdue > 0 ? <div className="text-xs text-rose-700">{i.daysOverdue} days late</div> : null}
                  </Td>
                  <Td className="text-right tabular-nums">{money(i.totalCents)}</Td>
                  <Td className="text-right tabular-nums">{i.balanceCents > 0 ? money(i.balanceCents) : "—"}</Td>
                  <Td>
                    <Badge tone={TONE[i.status]}>{INVOICE_STATUS_LABELS[i.status]}</Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

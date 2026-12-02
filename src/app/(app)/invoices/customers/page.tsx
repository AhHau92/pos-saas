import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { InvoiceNav } from "@/components/invoices/invoice-nav";
import { NoAccess } from "@/components/no-access";
import { inputClass } from "@/components/ui/form";
import { Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { listCompanyCustomers } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { CompanyCustomerButton } from "./company-customer-actions";

export const metadata: Metadata = { title: "Company customers" };

export default async function CompanyCustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view")) return <NoAccess />;
  const q = firstParam((await searchParams).q);
  const [profile, customers] = await Promise.all([getBusinessProfile(ctx.db), listCompanyCustomers(ctx.db, { q })]);
  const money = (c: number) => formatMoney(c, profile.currency);
  return (
    <div>
      <PageHeader title="Company invoices" actions={can(ctx.access, "invoices.manage") ? <CompanyCustomerButton customer={null} /> : null} />
      <InvoiceNav active="customers" />
      <FilterBar>
        <FilterField label="Search">
          <input name="q" defaultValue={q} placeholder="Company, UEN, contact" className={`${inputClass} w-64`} />
        </FilterField>
      </FilterBar>
      <Card>
        {customers.length === 0 ? (
          <EmptyState title="No company customers yet">Add the companies you invoice: name, UEN, GST no., address and credit terms.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Company</Th>
                <Th>UEN / GST</Th>
                <Th>Contact</Th>
                <Th className="text-right">Terms</Th>
                <Th className="text-right">Limit</Th>
                <Th className="text-right">Owes</Th>
                <Th className="text-right">Overdue</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <Link href={`/invoices/customers/${c.id}`} className="font-medium text-indigo-600 hover:underline">
                      {c.name}
                    </Link>
                    {c.country ? <div className="text-xs text-slate-500">{c.country}</div> : null}
                  </Td>
                  <Td className="text-xs">
                    {c.uen ?? "—"}
                    {c.gstRegNo ? <div>GST {c.gstRegNo}</div> : null}
                  </Td>
                  <Td className="text-xs">
                    {c.contactName ?? ""}
                    {c.phone ? <div>{c.phone}</div> : null}
                  </Td>
                  <Td className="text-right tabular-nums">{c.creditTermDays} d</Td>
                  <Td className="text-right tabular-nums">{c.creditLimitCents !== null ? money(c.creditLimitCents) : "—"}</Td>
                  <Td className="text-right tabular-nums">{c.owedCents > 0 ? money(c.owedCents) : "—"}</Td>
                  <Td className={`text-right tabular-nums ${c.overdueCents > 0 ? "font-medium text-rose-700" : ""}`}>{c.overdueCents > 0 ? money(c.overdueCents) : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

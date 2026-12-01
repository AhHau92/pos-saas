import type { Metadata } from "next";
import Link from "next/link";
import { CustomerFormButton } from "@/components/customers/customer-form-button";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { inputClass } from "@/components/ui/form";
import { Alert, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate } from "@/lib/time";
import { listCustomers } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Customers" };

const LIMIT = 200;

export default async function CustomersPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "customers.manage")) return <NoAccess />;
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const [profile, rows] = await Promise.all([getBusinessProfile(ctx.db), listCustomers(ctx.db, { q, take: LIMIT })]);
  const money = (c: number) => formatMoney(c, profile.currency);

  return (
    <div>
      <PageHeader
        title="Customers"
        description={q ? `${rows.length} found for “${q}”` : "Most recently updated first"}
        actions={<CustomerFormButton />}
      />
      <FilterBar>
        <FilterField label="Search">
          <input name="q" defaultValue={q} placeholder="Name, phone or email" className={`${inputClass} w-72`} autoFocus />
        </FilterField>
      </FilterBar>
      {rows.length >= LIMIT ? (
        <div className="mb-3">
          <Alert tone="blue">Showing {LIMIT} customers — search by name or phone to find others.</Alert>
        </div>
      ) : null}
      <Card>
        {rows.length === 0 ? (
          <EmptyState title={q ? "No customer matches this search" : "No customers yet"}>
            {q ? "Try the last 4 digits of the phone number." : "Customers are added at the POS, here, or with Settings → Import from Excel."}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Phone</Th>
                <Th>Email</Th>
                <Th className="text-right">Purchases</Th>
                <Th className="text-right">Spent</Th>
                <Th>Last purchase</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <Td>
                    <Link href={`/customers/${c.id}`} className="font-medium text-indigo-600 hover:underline">
                      {c.name}
                    </Link>
                  </Td>
                  <Td className="tabular-nums">{c.phone ?? "—"}</Td>
                  <Td className="text-slate-600">{c.email ?? "—"}</Td>
                  <Td className="text-right tabular-nums">{c.salesCount}</Td>
                  <Td className="text-right tabular-nums">{c.salesCount > 0 ? money(c.spentCents) : "—"}</Td>
                  <Td className="whitespace-nowrap text-slate-600">{c.lastPurchaseAt ? formatDate(c.lastPurchaseAt) : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

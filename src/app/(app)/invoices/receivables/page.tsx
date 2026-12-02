import type { Metadata } from "next";
import Link from "next/link";
import { InvoiceNav } from "@/components/invoices/invoice-nav";
import { NoAccess } from "@/components/no-access";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { FilterBar } from "@/components/filter-bar";
import { Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { outletScope } from "@/lib/outlet-filter";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate } from "@/lib/time";
import { AGING_BUCKETS, getReceivables } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "What companies owe" };

export default async function ReceivablesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view")) return <NoAccess />;
  const scope = outletScope(ctx, firstParam((await searchParams).outlet), "all");
  const [profile, data] = await Promise.all([getBusinessProfile(ctx.db), getReceivables(ctx.db, scope.filter)]);
  const money = (c: number) => formatMoney(c, profile.currency);
  return (
    <div>
      <PageHeader title="Company invoices" description={`Still owed: ${money(data.owedCents)}`} />
      <InvoiceNav active="receivables" />
      <FilterBar>
        <OutletFilterField scope={scope} ctx={ctx} />
      </FilterBar>
      <Card>
        {data.rows.length === 0 ? (
          <EmptyState title="Nobody owes anything" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Company</Th>
                {AGING_BUCKETS.map((b) => (
                  <Th key={b} className="text-right">
                    {b}
                  </Th>
                ))}
                <Th className="text-right">Total</Th>
                <Th className="text-right">Limit</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.rows.map((r) => (
                <tr key={r.customerId}>
                  <Td>
                    <Link href={`/invoices/customers/${r.customerId}`} className="font-medium text-indigo-600 hover:underline">
                      {r.name}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {r.invoices} invoice{r.invoices === 1 ? "" : "s"}
                      {r.oldestDue ? ` · oldest due ${formatDate(r.oldestDue)}` : ""}
                    </div>
                  </Td>
                  {AGING_BUCKETS.map((b) => (
                    <Td key={b} className={`text-right tabular-nums ${b !== "Not due" && r.buckets[b] > 0 ? "text-rose-700" : ""}`}>
                      {r.buckets[b] > 0 ? money(r.buckets[b]) : "—"}
                    </Td>
                  ))}
                  <Td className="text-right font-medium tabular-nums">{money(r.owedCents)}</Td>
                  <Td className={`text-right tabular-nums ${r.creditLimitCents !== null && r.owedCents > r.creditLimitCents ? "font-medium text-rose-700" : ""}`}>
                    {r.creditLimitCents !== null ? money(r.creditLimitCents) : "—"}
                  </Td>
                </tr>
              ))}
              <tr>
                <Td className="font-semibold">Total</Td>
                {AGING_BUCKETS.map((b) => (
                  <Td key={b} className="text-right font-semibold tabular-nums">
                    {money(data.totals[b])}
                  </Td>
                ))}
                <Td className="text-right font-semibold tabular-nums">{money(data.owedCents)}</Td>
                <Td />
              </tr>
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { PeriodLinks } from "@/components/period-links";
import { buttonClass } from "@/components/ui/button";
import { inputClass } from "@/components/ui/form";
import { Badge, Card, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { quickPeriods, rangeFromSearchParams } from "@/lib/date-range";
import { formatMoney } from "@/lib/money";
import { outletScope } from "@/lib/outlet-filter";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate } from "@/lib/time";
import { getBusinessProfile } from "@/modules/settings";
import { listIntercompanyInvoices } from "@/modules/transfers";

export const metadata: Metadata = { title: "Inter-company invoices" };

export default async function IntercompanyInvoicesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "transfers.view")) return <NoAccess />;
  const sp = await searchParams;
  const outletParam = firstParam(sp.outlet);
  const scope = outletScope(ctx, outletParam, "all");
  const { fromValue, toValue, from, to, today } = rangeFromSearchParams(sp, 30);
  const [profile, rows] = await Promise.all([getBusinessProfile(ctx.db), listIntercompanyInvoices(ctx.db, { ...scope.filter, from, to, includeVoided: true })]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const live = rows.filter((r) => !r.voided);
  const exportQuery = new URLSearchParams({ from: fromValue, to: toValue });
  if (outletParam) exportQuery.set("outlet", outletParam);
  return (
    <div>
      <PageHeader
        back={
          <Link href="/transfers" className="text-indigo-600 hover:underline">
            ← Transfers
          </Link>
        }
        title="Inter-company invoices"
        description="Transfers between outlets of different companies, invoiced at cost"
        actions={
          <a href={`/api/intercompany-invoices/export?${exportQuery.toString()}`} className={buttonClass("secondary")}>
            Download Excel
          </a>
        }
      />
      <FilterBar>
        <FilterField label="From">
          <input type="date" name="from" defaultValue={fromValue} className={inputClass} />
        </FilterField>
        <FilterField label="To">
          <input type="date" name="to" defaultValue={toValue} className={inputClass} />
        </FilterField>
        <OutletFilterField scope={scope} ctx={ctx} />
      </FilterBar>
      <PeriodLinks periods={quickPeriods(today, { lastMonth: true })} fromValue={fromValue} toValue={toValue} path="/transfers/intercompany" params={{ outlet: outletParam }} />
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Stat label="Invoices" value={String(live.length)} />
        <Stat label="Amount (cost)" value={money(live.reduce((s, r) => s + r.subtotalCents, 0))} />
        <Stat label="GST" value={money(live.reduce((s, r) => s + r.taxCents, 0))} />
      </div>
      <Card>
        {rows.length === 0 ? (
          <EmptyState title="No inter-company invoices in this period">They are issued on a finished transfer between outlets of two companies.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Invoice</Th>
                <Th>Date</Th>
                <Th>Transfer</Th>
                <Th>From → to</Th>
                <Th className="text-right">Amount</Th>
                <Th className="text-right">GST</Th>
                <Th className="text-right">Total</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} className={r.voided ? "text-slate-400 line-through" : undefined}>
                  <Td>
                    <a href={`/intercompany-invoice/${r.id}`} target="_blank" rel="noreferrer" className="font-medium text-indigo-600 hover:underline">
                      {r.number}
                    </a>
                    {r.voided ? (
                      <span className="ml-1 no-underline">
                        <Badge tone="red">Voided</Badge>
                      </span>
                    ) : null}
                  </Td>
                  <Td>{formatDate(r.createdAt)}</Td>
                  <Td>
                    <Link href={`/transfers/${r.transferId}`} className="text-indigo-600 hover:underline">
                      {r.transferNumber}
                    </Link>
                  </Td>
                  <Td>
                    {r.seller} → {r.buyer}
                    <div className="text-xs text-slate-500">{r.route}</div>
                  </Td>
                  <Td className="text-right tabular-nums">{money(r.subtotalCents)}</Td>
                  <Td className="text-right tabular-nums">{money(r.taxCents)}</Td>
                  <Td className="text-right tabular-nums">{money(r.totalCents)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

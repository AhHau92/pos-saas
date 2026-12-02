import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { outletScope } from "@/lib/outlet-filter";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate } from "@/lib/time";
import {
  listSupplierReturns,
  SUPPLIER_RETURN_REASON_LABELS,
  SUPPLIER_RETURN_STATUS_LABELS,
  type SupplierReturnStatusValue,
} from "@/modules/purchasing";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Supplier returns" };

const STATUSES: SupplierReturnStatusValue[] = ["SENT", "SETTLED", "CANCELLED"];
const STATUS_TONE = { SENT: "amber", SETTLED: "green", CANCELLED: "gray" } as const;

export default async function SupplierReturnsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "purchasing.view")) return <NoAccess />;
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const statusParam = firstParam(sp.status);
  const status = STATUSES.find((s) => s === statusParam);
  const scope = outletScope(ctx, firstParam(sp.outlet), "all");
  const [profile, returns] = await Promise.all([getBusinessProfile(ctx.db), listSupplierReturns(ctx.db, { ...scope.filter, q, status })]);
  const money = (c: number) => formatMoney(c, profile.currency);

  return (
    <div>
      <PageHeader
        title="Supplier returns"
        description="Defective, DOA or wrong goods sent back to the supplier — then record the credit note, replacement or rejection"
        actions={
          can(ctx.access, "purchasing.manage") ? (
            <Link href="/purchasing/returns/new" className={buttonClass("primary")}>
              <Icon name="plus" className="h-4 w-4" /> New supplier return
            </Link>
          ) : null
        }
      />
      <FilterBar>
        <FilterField label="Search">
          <input name="q" defaultValue={q} placeholder="SR number, supplier, IMEI, RMA" className={`${inputClass} w-64`} />
        </FilterField>
        <FilterField label="Status">
          <select name="status" defaultValue={status ?? ""} className={selectClass}>
            <option value="">All</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {SUPPLIER_RETURN_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </FilterField>
        <OutletFilterField scope={scope} ctx={ctx} />
      </FilterBar>
      <Card>
        {returns.length === 0 ? (
          <EmptyState title="No supplier returns" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Return</Th>
                <Th>Supplier</Th>
                <Th>Outlet</Th>
                <Th>Reason</Th>
                <Th>Status</Th>
                <Th className="text-right">Qty</Th>
                <Th className="text-right">Cost</Th>
                <Th className="text-right">Credit</Th>
                <Th>Sent</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {returns.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <Td>
                    <Link href={`/purchasing/returns/${r.id}`} className="font-medium text-indigo-600 hover:underline">
                      {r.number}
                    </Link>
                    {r.reference ? <div className="text-xs text-slate-500">RMA {r.reference}</div> : null}
                  </Td>
                  <Td>{r.supplierName}</Td>
                  <Td>{r.outletCode}</Td>
                  <Td>{SUPPLIER_RETURN_REASON_LABELS[r.reason]}</Td>
                  <Td>
                    <Badge tone={STATUS_TONE[r.status]}>{SUPPLIER_RETURN_STATUS_LABELS[r.status]}</Badge>
                  </Td>
                  <Td className="text-right tabular-nums">{r.quantity}</Td>
                  <Td className="text-right tabular-nums">{money(r.costCents)}</Td>
                  <Td className="text-right tabular-nums">
                    {r.status === "SETTLED" ? money(r.creditedCents ?? 0) : r.status === "SENT" ? <span className="text-slate-500">{money(r.expectedCreditCents)} expected</span> : "—"}
                  </Td>
                  <Td>{formatDate(r.createdAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

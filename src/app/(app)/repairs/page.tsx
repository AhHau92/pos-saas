import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { RepairStatusBadge } from "@/components/repairs/repair-status-badge";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate } from "@/lib/time";
import { daysSince, listRepairs, type RepairListFilter } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Repairs" };

const FILTERS: { value: RepairListFilter; label: string }[] = [
  { value: "active", label: "In the shop" },
  { value: "ready", label: "Ready for pickup" },
  { value: "closed", label: "Collected / cancelled" },
  { value: "all", label: "All" },
];

export default async function RepairsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.role, "repairs.manage")) return <NoAccess />;
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const filter = FILTERS.find((f) => f.value === firstParam(sp.status))?.value ?? "active";
  const canSwitch = can(ctx.role, "outlets.switch");
  const outletParam = firstParam(sp.outlet);
  const outletId = canSwitch ? (outletParam === "all" ? undefined : (outletParam ?? ctx.outletId)) : ctx.outletId;
  const [profile, rows] = await Promise.all([getBusinessProfile(ctx.db), listRepairs(ctx.db, { outletId, filter, q })]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const ready = rows.filter((r) => r.status === "READY").length;
  const now = new Date();

  return (
    <div>
      <PageHeader
        title="Repairs"
        description={filter === "active" ? `${rows.length} device(s) in the shop · ${ready} ready for pickup` : `${rows.length} repair job(s)`}
        actions={
          <Link href="/repairs/new" className={buttonClass("primary")}>
            <Icon name="plus" className="h-4 w-4" /> New repair
          </Link>
        }
      />
      <FilterBar>
        <FilterField label="Show">
          <select name="status" defaultValue={filter} className={selectClass}>
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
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
          <input name="q" defaultValue={q} placeholder="Job no., customer, phone, device, IMEI" className={`${inputClass} w-72`} />
        </FilterField>
      </FilterBar>
      <Card>
        {rows.length === 0 ? (
          <EmptyState title={filter === "active" ? "No devices in for repair" : "No repair jobs found"}>
            Take in a customer&apos;s device with New repair — it prints a ticket for the customer.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Job</Th>
                <Th>Customer</Th>
                <Th>Device · problem</Th>
                <Th>Status</Th>
                <Th className="text-right">Charge</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const late = r.status !== "READY" && r.expectedAt && new Date(r.expectedAt) < now && (r.status !== "COLLECTED" && r.status !== "CANCELLED");
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <Td className="whitespace-nowrap">
                      <Link href={`/repairs/${r.id}`} className="font-medium text-indigo-600 hover:underline">
                        {r.number}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {formatDate(r.createdAt)} · {r.outletCode}
                      </div>
                    </Td>
                    <Td>
                      {r.customer.name}
                      <div className="text-xs text-slate-500">{r.customer.phone}</div>
                    </Td>
                    <Td className="max-w-md">
                      <div className="font-medium text-slate-900">{r.device}</div>
                      <div className="line-clamp-2 text-xs text-slate-500">{r.problem}</div>
                      {r.identifier ? <div className="font-mono text-xs text-slate-400">{r.identifier}</div> : null}
                    </Td>
                    <Td>
                      <RepairStatusBadge status={r.status} />
                      <div className="mt-0.5 text-xs text-slate-500">
                        {r.status === "SENT_OUT" && r.vendorName ? `at ${r.vendorName}` : null}
                        {r.status === "READY" && r.readyAt ? `waiting ${daysSince(r.readyAt, now)} day(s)` : null}
                        {late ? <span className="text-rose-600">late · due {formatDate(r.expectedAt!)}</span> : null}
                        {!late && r.expectedAt && (r.status === "RECEIVED" || r.status === "IN_PROGRESS" || r.status === "WAITING_PARTS" || r.status === "QUOTED")
                          ? `due ${formatDate(r.expectedAt)}`
                          : null}
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums">{r.chargeCents > 0 ? money(r.chargeCents) : "—"}</Td>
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

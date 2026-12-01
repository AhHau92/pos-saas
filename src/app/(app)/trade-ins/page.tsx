import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Alert, Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { addDays, formatDate, formatDateTime, parseDateInput, toDateInputValue } from "@/lib/time";
import { listTradeIns } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Trade-ins" };

const LIMIT = 500;

type Period = { label: string; from: string; to: string };

/** Quick date ranges (business timezone). Empty from / to = no limit. */
function periods(today: string): Period[] {
  const t = parseDateInput(today) ?? new Date();
  const daysAgo = (n: number) => toDateInputValue(addDays(t, -n));
  return [
    { label: "Today", from: today, to: today },
    { label: "Last 7 days", from: daysAgo(6), to: today },
    { label: "Last 30 days", from: daysAgo(29), to: today },
    { label: "This month", from: `${today.slice(0, 8)}01`, to: today },
    { label: "This year", from: `${today.slice(0, 5)}01-01`, to: today },
    { label: "All dates", from: "", to: "" },
  ];
}

export default async function TradeInsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.role, "tradeins.view")) return <NoAccess />;
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const typeParam = firstParam(sp.type);
  const settlement = typeParam === "PAYOUT" || typeParam === "SALE_CREDIT" ? typeParam : undefined;
  // Cashiers only see their own outlet
  const canSwitch = can(ctx.role, "outlets.switch");
  const outletParam = firstParam(sp.outlet);
  const outletId = canSwitch ? (outletParam === "all" ? undefined : (outletParam ?? ctx.outletId)) : ctx.outletId;

  // Dates: not in the URL → last 30 days; submitted empty → no limit
  const today = toDateInputValue(new Date());
  const fromValue = "from" in sp ? (firstParam(sp.from) ?? "") : (periods(today)[2]?.from ?? today);
  const toValue = "to" in sp ? (firstParam(sp.to) ?? "") : today;
  const from = fromValue ? (parseDateInput(fromValue) ?? undefined) : undefined;
  const toStart = toValue ? parseDateInput(toValue) : null;
  const to = toStart ? addDays(toStart, 1) : undefined;

  const [profile, rows] = await Promise.all([
    getBusinessProfile(ctx.db),
    listTradeIns(ctx.db, { outletId, from, to, q, settlement, take: LIMIT }),
  ]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const total = rows.reduce((s, r) => s + r.totalCents, 0);
  const credited = rows.filter((r) => r.settlement === "SALE_CREDIT").reduce((s, r) => s + r.totalCents, 0);
  const paidOut = total - credited;
  const deviceCount = rows.reduce((s, r) => s + r.devices.length, 0);

  const periodHref = (p: Period) => {
    const params = new URLSearchParams({ from: p.from, to: p.to });
    if (outletParam) params.set("outlet", outletParam);
    if (settlement) params.set("type", settlement);
    return `/trade-ins?${params.toString()}`;
  };
  const rangeLabel = q
    ? "all dates"
    : fromValue || toValue
      ? `${fromValue ? formatDate(parseDateInput(fromValue) ?? new Date()) : "…"} – ${toValue ? formatDate(parseDateInput(toValue) ?? new Date()) : "today"}`
      : "all dates";

  return (
    <div>
      <PageHeader
        title="Trade-ins"
        description={`Used devices bought from customers · ${rangeLabel}`}
        actions={
          can(ctx.role, "tradeins.create") ? (
            <Link href="/trade-ins/new" className={buttonClass("primary")}>
              <Icon name="plus" className="h-4 w-4" /> Buy a device
            </Link>
          ) : null
        }
      />
      <FilterBar>
        <FilterField label="From">
          <input type="date" name="from" defaultValue={fromValue} className={inputClass} />
        </FilterField>
        <FilterField label="To">
          <input type="date" name="to" defaultValue={toValue} className={inputClass} />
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
        <FilterField label="Type">
          <select name="type" defaultValue={settlement ?? ""} className={selectClass}>
            <option value="">All types</option>
            <option value="SALE_CREDIT">Trade-in (towards a sale)</option>
            <option value="PAYOUT">Buy-back (customer paid)</option>
          </select>
        </FilterField>
        <FilterField label="Search (all dates)">
          <input name="q" defaultValue={q} placeholder="IMEI, seller, phone, TI no." className={`${inputClass} w-64`} />
        </FilterField>
      </FilterBar>

      <div className="-mt-1 mb-4 flex flex-wrap items-center gap-1.5 text-sm">
        {periods(today).map((p) => {
          const active = !q && p.from === fromValue && p.to === toValue;
          return (
            <Link
              key={p.label}
              href={periodHref(p)}
              className={`rounded-full border px-3 py-1 ${
                active ? "border-indigo-200 bg-indigo-50 font-medium text-indigo-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              }`}
            >
              {p.label}
            </Link>
          );
        })}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Records" value={String(rows.length)} hint={`${deviceCount} device${deviceCount === 1 ? "" : "s"}`} />
        <Stat label="Total bought" value={money(total)} />
        <Stat label="Credited to sales" value={money(credited)} />
        <Stat label="Paid out" value={money(paidOut)} />
      </div>

      {q ? (
        <div className="mb-3">
          <Alert tone="blue">
            Showing matches for “{q}” from all dates.{" "}
            <Link href={periodHref({ label: "", from: fromValue, to: toValue })} className="font-medium underline">
              Clear search
            </Link>
          </Alert>
        </div>
      ) : null}
      {rows.length >= LIMIT ? (
        <div className="mb-3">
          <Alert tone="amber">Showing the latest {LIMIT} records — choose a shorter date range or one outlet to see the rest.</Alert>
        </div>
      ) : null}

      <Card>
        {rows.length === 0 ? (
          <EmptyState title={q ? "No trade-ins match this search" : "No trade-ins in this period"}>
            {q ? "Check the IMEI or name." : "Choose another date range, or “All dates”."}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>No.</Th>
                <Th>Date</Th>
                <Th>Outlet</Th>
                <Th>Seller</Th>
                <Th>Device / IMEI</Th>
                <Th className="text-right">Amount</Th>
                <Th>Paid as</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td>
                    <Link href={`/trade-ins/${r.id}`} className="font-medium text-indigo-600 hover:underline">
                      {r.number}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">{formatDateTime(r.createdAt)}</Td>
                  <Td className="font-mono text-xs">{r.outletCode}</Td>
                  <Td>{r.sellerName}</Td>
                  <Td>
                    {r.devices[0] ? (
                      <>
                        <div className="text-slate-900">{r.devices[0].description}</div>
                        <div className="font-mono text-xs text-slate-500">
                          {r.devices[0].identifier}
                          {r.devices.length > 1 ? <span className="ml-1 font-sans text-slate-400">+{r.devices.length - 1} more</span> : null}
                        </div>
                      </>
                    ) : (
                      "—"
                    )}
                  </Td>
                  <Td className="text-right tabular-nums">{money(r.totalCents)}</Td>
                  <Td>{r.settlement === "SALE_CREDIT" ? <Badge tone="indigo">{r.settledWith}</Badge> : r.settledWith}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900">{value}</div>
      {hint ? <div className="text-xs text-slate-400">{hint}</div> : null}
    </div>
  );
}

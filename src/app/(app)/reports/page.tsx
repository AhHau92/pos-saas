import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { PeriodLinks } from "@/components/period-links";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { quickPeriods, rangeFromSearchParams } from "@/lib/date-range";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate, parseDateInput } from "@/lib/time";
import {
  getSalesReport,
  getStockReport,
  getTradeInReport,
  type Figures,
  type SalesReport,
  type StockReport,
  type TradeInReport,
} from "@/modules/reports";
import { getBusinessProfile } from "@/modules/settings";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { outletScope } from "@/lib/outlet-filter";

export const metadata: Metadata = { title: "Reports" };

const TABS = [
  { key: "sales", label: "Sales & profit" },
  { key: "stock", label: "Stock value" },
  { key: "tradeins", label: "Trade-ins" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const pct = (part: number, whole: number) => (whole > 0 ? `${((part * 100) / whole).toFixed(1)}%` : "—");

export default async function ReportsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "reports.view")) return <NoAccess />;
  const sp = await searchParams;
  const tabParam = firstParam(sp.tab);
  const tab: Tab = TABS.some((t) => t.key === tabParam) ? (tabParam as Tab) : "sales";

  // Default: this month so far
  const range = rangeFromSearchParams(sp, 1);
  const monthStart = `${range.today.slice(0, 8)}01`;
  const fromValue = "from" in sp ? range.fromValue : monthStart;
  const toValue = range.toValue;
  const from = fromValue ? (parseDateInput(fromValue) ?? new Date(0)) : new Date(0);
  const to = range.to ?? new Date(Date.now() + 86400000);

  // reports cover the outlets the user works at (default: all of them)
  const outletParam = firstParam(sp.outlet);
  const scope = outletScope(ctx, outletParam, "all");
  const outletLabel = scope.label;

  const profile = await getBusinessProfile(ctx.db);
  const money = (c: number) => formatMoney(c, profile.currency);
  const rangeLabel = fromValue
    ? `${formatDate(parseDateInput(fromValue) ?? from)} – ${toValue ? formatDate(parseDateInput(toValue) ?? to) : "today"}`
    : "All dates";

  const keep = { tab, outlet: outletParam };
  const exportParams = new URLSearchParams({ tab, from: fromValue, to: toValue });
  exportParams.set("outlet", scope.value);

  let body: ReactNode;
  if (tab === "sales") body = <SalesTab report={await getSalesReport(ctx.db, { from, to, ...scope.filter })} money={money} />;
  else if (tab === "stock") body = <StockTab report={await getStockReport(ctx.db, scope.filter)} money={money} />;
  else body = <TradeInTab report={await getTradeInReport(ctx.db, { from, to, ...scope.filter })} money={money} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description={tab === "stock" ? `Stock right now · ${outletLabel}` : `${rangeLabel} · ${outletLabel}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {tab === "sales" ? (
              <a
                href={`/api/reports/export?${new URLSearchParams({ ...Object.fromEntries(exportParams), tab: "lines" }).toString()}`}
                className={buttonClass("secondary")}
                title="Every sale / refund line with who sold it — for the accountant"
              >
                <Icon name="download" className="h-4 w-4" /> Sales lines (Excel)
              </a>
            ) : null}
            <a href={`/api/reports/export?${exportParams.toString()}`} className={buttonClass("secondary")}>
              <Icon name="download" className="h-4 w-4" /> Download Excel
            </a>
          </div>
        }
      />

      <div className="flex gap-1 border-b border-slate-200">
        {TABS.map((t) => {
          const q = new URLSearchParams({ tab: t.key });
          if ("from" in sp) q.set("from", fromValue);
          if ("to" in sp) q.set("to", toValue);
          if (outletParam) q.set("outlet", outletParam);
          return (
            <Link
              key={t.key}
              href={`/reports?${q.toString()}`}
              className={`-mb-px border-b-2 px-4 py-2 text-sm ${
                t.key === tab ? "border-indigo-600 font-medium text-indigo-700" : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </div>

      <div>
        <FilterBar>
          <input type="hidden" name="tab" value={tab} />
          {tab !== "stock" ? (
            <>
              <FilterField label="From">
                <input type="date" name="from" defaultValue={fromValue} className={inputClass} />
              </FilterField>
              <FilterField label="To">
                <input type="date" name="to" defaultValue={toValue} className={inputClass} />
              </FilterField>
            </>
          ) : null}
          <OutletFilterField scope={scope} ctx={ctx} />
        </FilterBar>
        {tab !== "stock" ? (
          <PeriodLinks periods={quickPeriods(range.today, { lastMonth: true })} fromValue={fromValue} toValue={toValue} path="/reports" params={keep} />
        ) : null}
      </div>

      {body}
    </div>
  );
}

// ───────────────────────── Sales ─────────────────────────

function FigureHead({ first }: { first: string }) {
  return (
    <thead>
      <tr>
        <Th>{first}</Th>
        <Th className="text-right">Sales</Th>
        <Th className="text-right">Net sales</Th>
        <Th className="text-right">Gross profit</Th>
        <Th className="text-right">Margin</Th>
      </tr>
    </thead>
  );
}

function FigureCells({ f, money }: { f: Figures; money: (c: number) => string }) {
  return (
    <>
      <Td className="text-right tabular-nums">{f.salesCount}</Td>
      <Td className="text-right tabular-nums">
        {money(f.netCents)}
        {f.refundsCents > 0 ? <div className="text-xs text-rose-600">refunds −{money(f.refundsCents)}</div> : null}
      </Td>
      <Td className={`text-right tabular-nums ${f.profitCents < 0 ? "text-rose-700" : ""}`}>{money(f.profitCents)}</Td>
      <Td className="text-right tabular-nums text-slate-500">{pct(f.profitCents, f.revenueCents)}</Td>
    </>
  );
}

function SalesTab({ report, money }: { report: SalesReport; money: (c: number) => string }) {
  const t = report.total;
  if (t.salesCount === 0 && t.refundsCents === 0) {
    return (
      <Card>
        <EmptyState title="No sales in this period">Choose another date range.</EmptyState>
      </Card>
    );
  }
  const maxDay = Math.max(1, ...report.byDay.map((d) => d.netCents));
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Net sales (incl. GST)" value={money(t.netCents)} hint={`${t.salesCount} sales · average ${money(t.averageSaleCents)}`} />
        <Stat label="Gross profit" value={money(t.profitCents)} hint={`Margin ${(t.marginBps / 100).toFixed(1)}% of ${money(t.revenueCents)} excl. GST`} />
        <Stat
          label="GST for the period"
          value={money(report.gstToReportCents)}
          hint={
            report.gstToReportCents !== t.taxCents
              ? `Sales ${money(t.taxCents)}, deposits ${money(report.gstToReportCents - t.taxCents)}`
              : `Cost of goods ${money(t.costCents)}`
          }
        />
        <Stat label="Refunds" value={money(t.refundsCents)} hint={`Discounts ${money(t.discountCents)} · ${t.quantity} items sold`} />
      </div>

      {report.byType.length > 0 ? (
        <Card>
          <CardHeader
            title="By type"
            description="Worked out from what each product is: tracked by IMEI / serial = devices (new / used / refurbished), counted by quantity = accessories, repairs, services"
          />
          <Table>
            <thead>
              <tr>
                <Th>Type</Th>
                <Th className="text-right">Qty</Th>
                <Th className="text-right">Net sales</Th>
                <Th className="text-right">Share of sales</Th>
                <Th className="text-right">Gross profit</Th>
                <Th className="text-right">Share of profit</Th>
                <Th className="text-right">Margin</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {report.byType.map((g) => (
                <tr key={g.type}>
                  <Td className="font-medium text-slate-900">{g.label}</Td>
                  <Td className="text-right tabular-nums">{g.quantity}</Td>
                  <Td className="text-right tabular-nums">
                    {money(g.netCents)}
                    {g.refundsCents > 0 ? <div className="text-xs text-rose-600">refunds −{money(g.refundsCents)}</div> : null}
                  </Td>
                  <Td className="text-right tabular-nums text-slate-500">{pct(g.netCents, t.netCents)}</Td>
                  <Td className={`text-right tabular-nums ${g.profitCents < 0 ? "text-rose-700" : ""}`}>{money(g.profitCents)}</Td>
                  <Td className="text-right tabular-nums text-slate-500">{t.profitCents > 0 ? pct(g.profitCents, t.profitCents) : "—"}</Td>
                  <Td className="text-right tabular-nums text-slate-500">{pct(g.profitCents, g.revenueCents)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="By day" />
        <Table>
          <thead>
            <tr>
              <Th>Date</Th>
              <Th className="w-1/3">Net sales</Th>
              <Th className="text-right">Sales</Th>
              <Th className="text-right">Net sales</Th>
              <Th className="text-right">Gross profit</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {report.byDay.map((d) => (
              <tr key={d.date}>
                <Td className="whitespace-nowrap">{formatDate(parseDateInput(d.date) ?? new Date())}</Td>
                <Td>
                  <div className="h-2.5 rounded-full bg-slate-100">
                    <div className="h-2.5 rounded-full bg-indigo-500" style={{ width: `${Math.max(0, (d.netCents * 100) / maxDay)}%` }} />
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{d.salesCount}</Td>
                <Td className="text-right tabular-nums">{money(d.netCents)}</Td>
                <Td className="text-right tabular-nums">{money(d.profitCents)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="By outlet" />
          <Table>
            <FigureHead first="Outlet" />
            <tbody className="divide-y divide-slate-100">
              {report.byOutlet.map((o) => (
                <tr key={o.outletCode}>
                  <Td>
                    <span className="font-mono text-xs">{o.outletCode}</span> {o.outletName}
                  </Td>
                  <FigureCells f={o} money={money} />
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader title="By staff" description="Sales credited to each salesperson (“Sold by” at the POS), their refunds included" />
          <Table>
            <FigureHead first="Salesperson" />
            <tbody className="divide-y divide-slate-100">
              {report.byStaff.map((s) => (
                <tr key={s.name}>
                  <Td>{s.name}</Td>
                  <FigureCells f={s} money={money} />
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Best sellers"
          description={`Top 20 of ${report.byProduct.length} products by net sales — the full list is in the Excel download`}
        />
        <Table>
          <thead>
            <tr>
              <Th>Product</Th>
              <Th className="text-right">Qty</Th>
              <Th className="text-right">Net sales</Th>
              <Th className="text-right">Gross profit</Th>
              <Th className="text-right">Margin</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {report.byProduct.slice(0, 20).map((p) => (
              <tr key={p.variantId}>
                <Td>
                  <div className="text-slate-900">{p.description}</div>
                  <div className="text-xs text-slate-500">
                    {p.sku} · {p.brand} · {p.category}
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{p.quantity}</Td>
                <Td className="text-right tabular-nums">{money(p.netCents)}</Td>
                <Td className={`text-right tabular-nums ${p.profitCents < 0 ? "text-rose-700" : ""}`}>{money(p.profitCents)}</Td>
                <Td className="text-right tabular-nums text-slate-500">{pct(p.profitCents, p.revenueCents)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title="By category" />
          <SimpleList rows={report.byCategory.map((c) => ({ label: c.category, value: money(c.netCents), hint: `profit ${money(c.profitCents)}` }))} />
        </Card>
        <Card>
          <CardHeader title="By brand" />
          <SimpleList rows={report.byBrand.map((b) => ({ label: b.brand, value: money(b.netCents), hint: `profit ${money(b.profitCents)}` }))} />
        </Card>
        <Card>
          <CardHeader title="Payments" description="Received − refunded, by method" />
          <SimpleList
            rows={report.payments.map((p) => ({
              label: p.methodName,
              value: money(p.netCents),
              hint: p.refundedCents > 0 ? `refunded ${money(p.refundedCents)}` : undefined,
            }))}
          />
        </Card>
      </div>
      {report.deposits.receivedCents + report.deposits.refundedCents + report.deposits.appliedCents + report.deposits.forfeitedCents > 0 ? (
        <Card>
          <CardHeader
            title="Customer deposits"
            description="GST on a deposit is due when it is received; when the order is collected, that GST is not counted again"
          />
          <div className="grid gap-6 px-5 py-4 text-sm lg:grid-cols-2">
            <dl className="space-y-1.5">
              <div className="flex justify-between">
                <dt className="text-slate-600">Deposits received</dt>
                <dd className="tabular-nums">
                  {money(report.deposits.receivedCents)} <span className="text-xs text-slate-500">(GST {money(report.deposits.receivedTaxCents)})</span>
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Deposits refunded</dt>
                <dd className="tabular-nums">
                  −{money(report.deposits.refundedCents)} <span className="text-xs text-slate-500">(GST {money(report.deposits.refundedTaxCents)})</span>
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Used on sales (collected orders)</dt>
                <dd className="tabular-nums">
                  {money(report.deposits.appliedCents)} <span className="text-xs text-slate-500">(GST {money(report.deposits.appliedTaxCents)})</span>
                </dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-600">Kept on cancelled orders</dt>
                <dd className="tabular-nums">{money(report.deposits.forfeitedCents)}</dd>
              </div>
            </dl>
            <ul className="space-y-1.5">
              {report.deposits.byMethod.map((m) => (
                <li key={m.methodName} className="flex justify-between">
                  <span className="text-slate-600">{m.methodName}</span>
                  <span className="tabular-nums">
                    {money(m.receivedCents)}
                    {m.refundedCents > 0 ? <span className="text-xs text-rose-600"> −{money(m.refundedCents)}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </Card>
      ) : null}

      <p className="text-xs text-slate-500">
        Gross profit = sales without GST − cost of the items sold (cost saved on each sale). Refunds count on the day they were made;
        items put back in stock also take their cost back.
      </p>
    </div>
  );
}

function SimpleList({ rows }: { rows: { label: string; value: string; hint?: string }[] }) {
  if (rows.length === 0) return <p className="px-5 py-4 text-sm text-slate-500">None.</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {rows.map((r) => (
        <li key={r.label} className="flex items-start justify-between gap-3 px-5 py-2.5">
          <span>{r.label}</span>
          <span className="text-right">
            <span className="font-medium tabular-nums">{r.value}</span>
            {r.hint ? <span className="block text-xs text-slate-500">{r.hint}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ───────────────────────── Stock ─────────────────────────

function StockTab({ report, money }: { report: StockReport; money: (c: number) => string }) {
  const t = report.total;
  const maxAging = Math.max(1, ...report.aging.map((a) => a.units));
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Stock at cost" value={money(t.costCents)} hint={`${t.phones} phones · ${t.pieces} accessories`} />
        <Stat label="Stock at selling price" value={money(t.retailCents)} />
        <Stat label="Potential gross profit" value={money(t.retailCents - t.costCents)} hint="If everything sells at its current price (incl. GST)" />
        <Stat
          label="Phones older than 90 days"
          value={report.aging.filter((a) => a.minDays > 90).reduce((s, a) => s + a.units, 0)}
          hint={money(report.aging.filter((a) => a.minDays > 90).reduce((s, a) => s + a.costCents, 0))}
        />
      </div>

      <Card>
        <CardHeader title="By outlet" />
        <Table>
          <thead>
            <tr>
              <Th>Outlet</Th>
              <Th className="text-right">Phones</Th>
              <Th className="text-right">Phones cost</Th>
              <Th className="text-right">Accessories</Th>
              <Th className="text-right">Accessories cost</Th>
              <Th className="text-right">Total cost</Th>
              <Th className="text-right">Selling price</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {report.byOutlet.map((o) => (
              <tr key={o.outletCode}>
                <Td>
                  <span className="font-mono text-xs">{o.outletCode}</span> {o.outletName}
                </Td>
                <Td className="text-right tabular-nums">{o.phones}</Td>
                <Td className="text-right tabular-nums">{money(o.phonesCostCents)}</Td>
                <Td className="text-right tabular-nums">{o.pieces}</Td>
                <Td className="text-right tabular-nums">{money(o.piecesCostCents)}</Td>
                <Td className="text-right font-medium tabular-nums">{money(o.costCents)}</Td>
                <Td className="text-right tabular-nums">{money(o.retailCents)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>

      {report.notForSale.some((n) => n.units > 0) || report.setAside.pieces > 0 ? (
        <Card>
          <CardHeader title="Phones not for sale" description="Still yours, but not counted in the stock for sale above" />
          <ul className="grid divide-y divide-slate-100 text-sm sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            {report.notForSale.map((n) => (
              <li key={n.status} className="px-5 py-3">
                <Link href={`/inventory/units?status=${n.status}`} className="text-indigo-600 hover:underline">
                  {n.label}
                </Link>
                <div className="text-lg font-semibold tabular-nums">{n.units}</div>
                <div className="text-xs text-slate-500">cost {money(n.costCents)}</div>
              </li>
            ))}
          </ul>
          {report.setAside.pieces > 0 ? (
            <div className="border-t border-slate-100 px-5 py-3 text-sm">
              <Link href="/reservations" className="text-indigo-600 hover:underline">
                Accessories set aside for customers
              </Link>
              : <span className="font-semibold tabular-nums">{report.setAside.pieces}</span> pcs · cost {money(report.setAside.costCents)}
            </div>
          ) : null}
        </Card>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="How long phones have been in stock" description="Since they were received, bought in or returned" />
          <Table>
            <tbody className="divide-y divide-slate-100">
              {report.aging.map((a) => (
                <tr key={a.label}>
                  <Td className="whitespace-nowrap">{a.label}</Td>
                  <Td className="w-1/2">
                    <div className="h-2.5 rounded-full bg-slate-100">
                      <div
                        className={`h-2.5 rounded-full ${a.minDays > 90 ? "bg-rose-500" : a.minDays > 60 ? "bg-amber-500" : "bg-indigo-500"}`}
                        style={{ width: `${(a.units * 100) / maxAging}%` }}
                      />
                    </div>
                  </Td>
                  <Td className="text-right tabular-nums">{a.units}</Td>
                  <Td className="text-right tabular-nums">{money(a.costCents)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader title="Oldest phones" description="Consider a price drop or moving them to a busier outlet" />
          {report.oldest.length === 0 ? (
            <p className="px-5 py-4 text-sm text-slate-500">No phones in stock.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {report.oldest.slice(0, 10).map((u) => (
                <li key={u.id} className="flex items-start justify-between gap-3 px-5 py-2.5">
                  <span>
                    <Link href={`/inventory/units/${u.id}`} className="text-indigo-600 hover:underline">
                      {u.description}
                    </Link>
                    <span className="block font-mono text-xs text-slate-500">
                      {u.identifier} · {u.outletCode}
                      {u.grade ? ` · ${u.grade}` : ""}
                    </span>
                  </span>
                  <span className="text-right">
                    <Badge tone={u.days > 90 ? "red" : u.days > 60 ? "amber" : "gray"}>{u.days} days</Badge>
                    <span className="block text-xs text-slate-500">cost {money(u.costCents)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader title="Stock value by product" description={`Top 20 of ${report.byProduct.length} — the full list is in the Excel download`} />
        <Table>
          <thead>
            <tr>
              <Th>Product</Th>
              <Th className="text-right">Qty</Th>
              <Th className="text-right">Cost</Th>
              <Th className="text-right">Selling price</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {report.byProduct.slice(0, 20).map((p) => (
              <tr key={p.variantId}>
                <Td>
                  <div className="text-slate-900">{p.description}</div>
                  <div className="text-xs text-slate-500">{p.sku}</div>
                </Td>
                <Td className="text-right tabular-nums">{p.quantity}</Td>
                <Td className="text-right tabular-nums">{money(p.costCents)}</Td>
                <Td className="text-right tabular-nums">{money(p.retailCents)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}

// ───────────────────────── Trade-ins ─────────────────────────

function TradeInTab({ report, money }: { report: TradeInReport; money: (c: number) => string }) {
  const s = report.summary;
  if (s.devices === 0) {
    return (
      <Card>
        <EmptyState title="No trade-ins in this period">Choose another date range.</EmptyState>
      </Card>
    );
  }
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Devices bought" value={s.devices} hint={`${money(s.boughtCents)} · credited ${money(s.creditCents)} · paid out ${money(s.payoutCents)}`} />
        <Stat label="Sold since" value={s.soldDevices} hint={`for ${money(s.soldRevenueCents)} excl. GST`} />
        <Stat
          label="Profit on sold devices"
          value={money(s.soldProfitCents)}
          hint={s.averageDaysToSell !== null ? `Sold after ${s.averageDaysToSell} days on average` : undefined}
        />
        <Stat label="Still in stock" value={s.inStockDevices} hint={`bought for ${money(s.inStockCostCents)}`} />
      </div>
      <Card>
        <CardHeader
          title="Devices"
          description={report.devices.length > 200 ? "First 200 — the full list is in the Excel download" : "Profit = sold for (excl. GST) − bought for"}
        />
        <Table>
          <thead>
            <tr>
              <Th>Bought</Th>
              <Th>Device</Th>
              <Th className="text-right">Bought for</Th>
              <Th>Status</Th>
              <Th className="text-right">Sold for</Th>
              <Th className="text-right">Profit</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {report.devices.slice(0, 200).map((d) => (
              <tr key={`${d.tradeInId}-${d.identifier}`}>
                <Td className="whitespace-nowrap">
                  <Link href={`/trade-ins/${d.tradeInId}`} className="text-indigo-600 hover:underline">
                    {d.tradeInNumber}
                  </Link>
                  <div className="text-xs text-slate-500">
                    {formatDate(d.boughtAt)} · {d.outletCode}
                  </div>
                </Td>
                <Td>
                  <div>{d.description}</div>
                  <div className="font-mono text-xs text-slate-500">
                    {d.identifier}
                    {d.grade ? ` · ${d.grade}` : ""}
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{money(d.priceCents)}</Td>
                <Td>
                  {d.sale ? (
                    <Link href={`/sales/${d.sale.id}`} className="text-indigo-600 hover:underline">
                      Sold {formatDate(d.sale.soldAt)}
                      <span className="block text-xs text-slate-500">after {d.sale.days} days</span>
                    </Link>
                  ) : (
                    <Badge tone={d.status === "In stock" ? "blue" : "gray"}>{d.status}</Badge>
                  )}
                </Td>
                <Td className="text-right tabular-nums">{d.sale ? money(d.sale.revenueCents) : "—"}</Td>
                <Td className={`text-right tabular-nums ${d.sale && d.sale.profitCents < 0 ? "text-rose-700" : ""}`}>
                  {d.sale ? money(d.sale.profitCents) : "—"}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}

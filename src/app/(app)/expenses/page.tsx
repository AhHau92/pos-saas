import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { PeriodLinks } from "@/components/period-links";
import { buttonClass } from "@/components/ui/button";
import { inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { Badge, Card, CardHeader, EmptyState, PageHeader, Stat, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { quickPeriods, rangeFromSearchParams } from "@/lib/date-range";
import { formatMoney } from "@/lib/money";
import { outletScope } from "@/lib/outlet-filter";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate, formatDateTime, parseDateInput } from "@/lib/time";
import { listExpenseCategories, listExpenses } from "@/modules/expenses";
import { listPaymentMethods } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Expenses" };

export default async function ExpensesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "expenses.record") && !can(ctx.access, "expenses.manage")) return <NoAccess />;
  const sp = await searchParams;
  const q = firstParam(sp.q);
  const categoryId = firstParam(sp.category) || undefined;
  const methodId = firstParam(sp.method) || undefined;
  const showVoided = firstParam(sp.voided) === "1";
  const outletParam = firstParam(sp.outlet);
  const scope = outletScope(ctx, outletParam, "all");
  const { fromValue, toValue, from, to, today } = rangeFromSearchParams(sp, 30);

  const [profile, categories, methods, list] = await Promise.all([
    getBusinessProfile(ctx.db),
    listExpenseCategories(ctx.db, { includeInactive: true }),
    listPaymentMethods(ctx.db, { includeInactive: true }),
    listExpenses(ctx.db, { ...scope.filter, from, to, categoryId, paymentMethodId: methodId, q, includeVoided: showVoided }),
  ]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const keep = { outlet: outletParam, category: categoryId, method: methodId, q, voided: showVoided ? "1" : undefined };
  const exportQuery = new URLSearchParams({ from: fromValue, to: toValue });
  for (const [k, v] of Object.entries(keep)) if (v) exportQuery.set(k, v);
  const rangeLabel =
    fromValue || toValue
      ? `${fromValue ? formatDate(parseDateInput(fromValue) ?? new Date()) : "…"} – ${toValue ? formatDate(parseDateInput(toValue) ?? new Date()) : "today"}`
      : "all dates";
  const cash = list.byMethod.filter((m) => methods.find((x) => x.name === m.name)?.isCash).reduce((s, m) => s + m.amountCents, 0);

  return (
    <div>
      <PageHeader
        title="Expenses"
        description={`Shop expenses · ${rangeLabel}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {can(ctx.access, "expenses.manage") ? (
              <Link href="/expenses/categories" className={buttonClass("secondary")}>
                Categories
              </Link>
            ) : null}
            <a href={`/api/expenses/export?${exportQuery.toString()}`} className={buttonClass("secondary")}>
              Download Excel
            </a>
            {can(ctx.access, "expenses.record") ? (
              <Link href="/expenses/new" className={buttonClass("primary")}>
                <Icon name="plus" className="h-4 w-4" /> Record expense
              </Link>
            ) : null}
          </div>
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
        <FilterField label="Category">
          <select name="category" defaultValue={categoryId ?? ""} className={selectClass}>
            <option value="">All</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Paid by">
          <select name="method" defaultValue={methodId ?? ""} className={selectClass}>
            <option value="">All</option>
            {methods.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Search">
          <input name="q" defaultValue={q} placeholder="EXP no., description, paid to" className={`${inputClass} w-56`} />
        </FilterField>
        <FilterField label="Voided">
          <select name="voided" defaultValue={showVoided ? "1" : ""} className={selectClass}>
            <option value="">Hide</option>
            <option value="1">Show</option>
          </select>
        </FilterField>
      </FilterBar>

      <PeriodLinks periods={quickPeriods(today, { lastMonth: true })} fromValue={fromValue} toValue={toValue} path="/expenses" params={keep} />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Total" value={money(list.totalCents)} hint={`${list.count} expense${list.count === 1 ? "" : "s"}`} />
        <Stat label="Paid in cash (drawer)" value={money(cash)} />
        <Stat label="Paid other ways" value={money(list.totalCents - cash)} />
        <Stat label="Biggest category" value={list.byCategory[0]?.name ?? "—"} hint={list.byCategory[0] ? money(list.byCategory[0].amountCents) : undefined} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <Card>
          {list.rows.length === 0 ? (
            <EmptyState title="No expenses in this period">Record Lalamove, stationery and other shop expenses here.</EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>No.</Th>
                  <Th>Outlet</Th>
                  <Th>Category</Th>
                  <Th>Description</Th>
                  <Th>Paid by</Th>
                  <Th className="text-right">Amount</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.rows.map((r) => (
                  <tr key={r.id} className={r.voided ? "text-slate-400 line-through" : undefined}>
                    <Td className="whitespace-nowrap">{formatDateTime(r.spentAt)}</Td>
                    <Td>
                      <Link href={`/expenses/${r.id}`} className="font-medium text-indigo-600 hover:underline">
                        {r.number}
                      </Link>
                    </Td>
                    <Td className="font-mono text-xs">{r.outletCode}</Td>
                    <Td>{r.category}</Td>
                    <Td>
                      {r.description}
                      {r.payee ? <div className="text-xs text-slate-500">{r.payee}</div> : null}
                      {r.receipts > 0 ? (
                        <span className="text-xs text-slate-500">
                          {" "}
                          · {r.receipts} photo{r.receipts === 1 ? "" : "s"}
                        </span>
                      ) : null}
                      {r.voided ? (
                        <span className="ml-1 no-underline">
                          <Badge tone="red">Voided</Badge>
                        </span>
                      ) : null}
                    </Td>
                    <Td>{r.methodName}</Td>
                    <Td className="text-right tabular-nums">{money(r.amountCents)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <div className="space-y-6">
          <Card>
            <CardHeader title="By category" />
            <ul className="divide-y divide-slate-100 text-sm">
              {list.byCategory.length === 0 ? <li className="px-5 py-3 text-slate-500">—</li> : null}
              {list.byCategory.map((c) => (
                <li key={c.name} className="flex justify-between px-5 py-2">
                  <span>{c.name}</span>
                  <span className="tabular-nums">{money(c.amountCents)}</span>
                </li>
              ))}
            </ul>
          </Card>
          <Card>
            <CardHeader title="By payment" />
            <ul className="divide-y divide-slate-100 text-sm">
              {list.byMethod.length === 0 ? <li className="px-5 py-3 text-slate-500">—</li> : null}
              {list.byMethod.map((c) => (
                <li key={c.name} className="flex justify-between px-5 py-2">
                  <span>{c.name}</span>
                  <span className="tabular-nums">{money(c.amountCents)}</span>
                </li>
              ))}
            </ul>
          </Card>
          {list.byOutlet.length > 1 ? (
            <Card>
              <CardHeader title="By outlet" />
              <ul className="divide-y divide-slate-100 text-sm">
                {list.byOutlet.map((c) => (
                  <li key={c.code} className="flex justify-between px-5 py-2">
                    <span className="font-mono text-xs">{c.code}</span>
                    <span className="tabular-nums">{money(c.amountCents)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

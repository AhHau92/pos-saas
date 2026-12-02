import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { buttonClass } from "@/components/ui/button";
import { inputClass } from "@/components/ui/form";
import { Badge, Card, CardHeader, DetailList, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { rangeFromSearchParams } from "@/lib/date-range";
import { formatMoney } from "@/lib/money";
import { formatDate, toDateInputValue } from "@/lib/time";
import type { SearchParams } from "@/lib/page";
import { AGING_BUCKETS, getCustomerStatement, INVOICE_STATUS_LABELS, listPaymentMethods } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { CompanyCustomerButton } from "../company-customer-actions";
import { ReceivePaymentButton } from "./receive-payment";

export const metadata: Metadata = { title: "Company account" };

const TONE = { PAID: "green", UNPAID: "amber", PARTLY_PAID: "blue", OVERDUE: "red" } as const;

export default async function CompanyAccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view")) return <NoAccess />;
  const { id } = await params;
  const sp = await searchParams;
  // statement period: default the last 90 days
  const { fromValue, toValue, from, to } = rangeFromSearchParams(sp, 90);
  const [profile, statement, methods] = await Promise.all([
    getBusinessProfile(ctx.db),
    getCustomerStatement(ctx.db, id, { from, to }),
    listPaymentMethods(ctx.db),
  ]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const c = statement.customer;
  const printQuery = new URLSearchParams({ from: fromValue, to: toValue }).toString();

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href="/invoices/customers" className="text-indigo-600 hover:underline">
            ← Company customers
          </Link>
        }
        title={c.name}
        description={`Owes ${money(c.owedCents)}${c.overdueCents > 0 ? ` · ${money(c.overdueCents)} overdue` : ""}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <a href={`/statement/${c.id}?${printQuery}&print=1`} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
              Print statement
            </a>
            {can(ctx.access, "invoices.manage") ? (
              <>
                <CompanyCustomerButton customer={c} />
                <ReceivePaymentButton
                  customerId={c.id}
                  invoices={statement.open.map((i) => ({ id: i.id, number: i.number, balanceCents: i.balanceCents, dueDate: i.dueDate, createdAt: i.createdAt }))}
                  methods={methods.map((m) => ({ id: m.id, name: m.name, isCash: m.isCash }))}
                  currency={profile.currency}
                  today={toDateInputValue(new Date())}
                />
                <Link href="/invoices/new" className={buttonClass("primary")}>
                  New invoice
                </Link>
              </>
            ) : null}
          </div>
        }
      />
      <Card>
        <DetailList
          items={[
            { label: "UEN", value: c.uen ?? "—" },
            { label: "GST reg. no.", value: c.gstRegNo ?? "—" },
            { label: "Contact", value: [c.contactName, c.phone, c.email].filter(Boolean).join(" · ") || "—" },
            { label: "Address", value: <span className="whitespace-pre-line">{[c.address, c.country].filter(Boolean).join("\n") || "—"}</span> },
            { label: "Credit terms", value: `${c.creditTermDays} days` },
            { label: "Credit limit", value: c.creditLimitCents !== null ? money(c.creditLimitCents) : "No limit" },
          ]}
        />
      </Card>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {AGING_BUCKETS.map((b) => (
          <div key={b} className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-xs text-slate-500">{b}</div>
            <div className={`text-lg font-semibold tabular-nums ${b !== "Not due" && statement.aging[b] > 0 ? "text-rose-700" : "text-slate-900"}`}>
              {money(statement.aging[b])}
            </div>
          </div>
        ))}
      </div>

      <Card>
        <CardHeader title="Not fully paid" />
        {statement.open.length === 0 ? (
          <EmptyState title="Nothing owed" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Invoice</Th>
                <Th>Date</Th>
                <Th>Due</Th>
                <Th className="text-right">Total</Th>
                <Th className="text-right">Owes</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {statement.open.map((i) => (
                <tr key={i.id}>
                  <Td>
                    <Link href={`/sales/${i.id}`} className="font-medium text-indigo-600 hover:underline">
                      {i.number}
                    </Link>
                  </Td>
                  <Td>{formatDate(i.createdAt)}</Td>
                  <Td>
                    {i.dueDate ? formatDate(i.dueDate) : "—"}
                    {i.daysOverdue > 0 ? <span className="text-xs text-rose-700"> · {i.daysOverdue} days late</span> : null}
                  </Td>
                  <Td className="text-right tabular-nums">{money(i.totalCents)}</Td>
                  <Td className="text-right tabular-nums">{money(i.balanceCents)}</Td>
                  <Td>
                    <Badge tone={TONE[i.status]}>{INVOICE_STATUS_LABELS[i.status]}</Badge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <div>
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Statement of account</h2>
        <FilterBar>
          <FilterField label="From">
            <input type="date" name="from" defaultValue={fromValue} className={inputClass} />
          </FilterField>
          <FilterField label="To">
            <input type="date" name="to" defaultValue={toValue} className={inputClass} />
          </FilterField>
        </FilterBar>
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Document</Th>
                <Th>Details</Th>
                <Th className="text-right">Amount</Th>
                <Th className="text-right">Balance</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              <tr>
                <Td colSpan={4} className="text-slate-500">
                  Balance brought forward
                </Td>
                <Td className="text-right tabular-nums">{money(statement.openingCents)}</Td>
              </tr>
              {statement.entries.map((e) => (
                <tr key={`${e.kind}-${e.number}`}>
                  <Td className="whitespace-nowrap">{formatDate(e.at)}</Td>
                  <Td>
                    {e.href ? (
                      <Link href={e.href} className="text-indigo-600 hover:underline">
                        {e.kind} {e.number}
                      </Link>
                    ) : (
                      `${e.kind} ${e.number}`
                    )}
                  </Td>
                  <Td className="text-xs text-slate-600">{e.detail}</Td>
                  <Td className={`text-right tabular-nums ${e.amountCents < 0 ? "text-emerald-700" : ""}`}>{money(e.amountCents)}</Td>
                  <Td className="text-right tabular-nums">{money(e.balanceCents)}</Td>
                </tr>
              ))}
              <tr>
                <Td colSpan={4} className="font-semibold">
                  Balance
                </Td>
                <Td className="text-right font-semibold tabular-nums">{money(statement.closingCents)}</Td>
              </tr>
            </tbody>
          </Table>
        </Card>
      </div>
    </div>
  );
}

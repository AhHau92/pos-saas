import type { Metadata } from "next";
import Link from "next/link";
import { DifferenceBadge } from "@/components/cash/cash-summary";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { inputClass } from "@/components/ui/form";
import { Badge, Card, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { outletScope } from "@/lib/outlet-filter";
import { firstParam, type SearchParams } from "@/lib/page";
import { addDays, formatDate, formatDateTime, parseDateInput, toDateInputValue } from "@/lib/time";
import { listExpenses } from "@/modules/expenses";
import { differenceLabel, getEndOfDay } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "End-of-day overview" };

/** One business day, every outlet: drawer closed? cash over / short? cards matched the terminals? expenses. */
export default async function EndOfDayPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "cash.view")) return <NoAccess />;
  const sp = await searchParams;
  const today = toDateInputValue(new Date());
  const dateValue = firstParam(sp.date) || today;
  const from = parseDateInput(dateValue) ?? parseDateInput(today) ?? new Date();
  const to = addDays(from, 1);
  const outletParam = firstParam(sp.outlet);
  const scope = outletScope(ctx, outletParam, "all");
  const seeExpenses = can(ctx.access, "expenses.record") || can(ctx.access, "expenses.manage");

  const [profile, outlets, expenses] = await Promise.all([
    getBusinessProfile(ctx.db),
    getEndOfDay(ctx.db, { ...scope.filter, from, to }),
    seeExpenses ? listExpenses(ctx.db, { ...scope.filter, from, to }) : null,
  ]);
  const money = (c: number) => formatMoney(c, profile.currency);
  const expensesOf = (code: string) => expenses?.byOutlet.find((o) => o.code === code)?.amountCents ?? 0;
  const prev = toDateInputValue(addDays(from, -1));
  const next = toDateInputValue(to);
  const link = (d: string) => `/cash/end-of-day?date=${d}${outletParam ? `&outlet=${outletParam}` : ""}`;

  return (
    <div className="space-y-4">
      <PageHeader
        back={
          <Link href="/cash" className="text-indigo-600 hover:underline">
            ← Cash drawer
          </Link>
        }
        title="End-of-day overview"
        description={`${formatDate(from)} · every outlet's settlement`}
      />
      <FilterBar>
        <FilterField label="Day">
          <input type="date" name="date" defaultValue={dateValue} max={today} className={inputClass} />
        </FilterField>
        <OutletFilterField scope={scope} ctx={ctx} />
      </FilterBar>
      <div className="flex gap-3 text-sm">
        <Link href={link(prev)} className="text-indigo-600 hover:underline">
          ← Previous day
        </Link>
        {dateValue < today ? (
          <Link href={link(next)} className="text-indigo-600 hover:underline">
            Next day →
          </Link>
        ) : null}
      </div>
      <Card>
        <Table>
          <thead>
            <tr>
              <Th>Outlet</Th>
              <Th>Drawer</Th>
              <Th className="text-right">Sales</Th>
              <Th>Cash</Th>
              <Th>Cards / e-wallets</Th>
              {seeExpenses ? <Th className="text-right">Expenses</Th> : null}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {outlets.map((o) =>
              o.sessions.length === 0 ? (
                <tr key={o.outletId}>
                  <Td className="font-mono text-xs">{o.outletCode}</Td>
                  <Td colSpan={4} className="text-slate-500">
                    Drawer not opened
                  </Td>
                  {seeExpenses ? <Td className="text-right tabular-nums">{money(expensesOf(o.outletCode))}</Td> : null}
                </tr>
              ) : (
                o.sessions.map((s, index) => (
                  <tr key={s.id}>
                    <Td className="font-mono text-xs">{index === 0 ? o.outletCode : ""}</Td>
                    <Td>
                      <Link href={`/cash/${s.id}`} className="font-medium text-indigo-600 hover:underline">
                        {s.number}
                      </Link>{" "}
                      {s.status === "OPEN" ? <Badge tone="amber">Still open</Badge> : null}
                      <div className="text-xs text-slate-500">
                        {s.closedAt ? `Closed ${formatDateTime(s.closedAt)} · ${s.closedBy ?? ""}` : `Opened ${formatDateTime(s.openedAt)} · ${s.openedBy}`}
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums">
                      {money(s.salesCents)}
                      <div className="text-xs text-slate-500">{s.salesCount} sales</div>
                    </Td>
                    <Td>{s.status === "CLOSED" ? <DifferenceBadge differenceCents={s.cashDifferenceCents} currency={profile.currency} /> : "—"}</Td>
                    <Td>
                      {s.status === "OPEN" ? (
                        "—"
                      ) : !s.settled ? (
                        <span className="text-xs text-slate-400">Not checked</span>
                      ) : s.mismatches.length === 0 ? (
                        <Badge tone="green">Matched</Badge>
                      ) : (
                        <div className="space-y-0.5">
                          {s.mismatches.map((m) => (
                            <div key={m.methodName}>
                              <Badge tone={m.differenceCents > 0 ? "amber" : "red"}>
                                {m.methodName}: {differenceLabel(m.differenceCents, money)}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      )}
                    </Td>
                    {seeExpenses ? <Td className="text-right tabular-nums">{index === 0 ? money(expensesOf(o.outletCode)) : ""}</Td> : null}
                  </tr>
                ))
              ),
            )}
          </tbody>
        </Table>
      </Card>
      <p className="text-xs text-slate-500">
        Each drawer is checked when it is closed: cash counted against the system, and each card / e-wallet total against the
        terminal or bank app. Click a drawer for its report and the printable settlement.
      </p>
    </div>
  );
}

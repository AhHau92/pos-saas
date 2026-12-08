import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar, FilterField } from "@/components/filter-bar";
import { NoAccess } from "@/components/no-access";
import { inputClass, selectClass } from "@/components/ui/form";
import { Badge, Card, EmptyState, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { firstParam, type SearchParams } from "@/lib/page";
import { addDays, formatDateTime, parseDateInput, toDateInputValue } from "@/lib/time";
import { MOVEMENT_TYPE_LABELS, listMovements } from "@/modules/inventory";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { outletScope } from "@/lib/outlet-filter";

export const metadata: Metadata = { title: "Stock ledger" };

export default async function MovementsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "inventory.view")) return <NoAccess />;
  const sp = await searchParams;
  const defaultFrom = toDateInputValue(addDays(new Date(), -7));
  const fromValue = firstParam(sp.from) ?? defaultFrom;
  const toValue = firstParam(sp.to) ?? toDateInputValue(new Date());
  const toStart = parseDateInput(toValue);
  // the ledger of the outlets the user works at (stock levels of every outlet are on "Stock by outlet")
  const scope = outletScope(ctx, firstParam(sp.outlet));
  const q = firstParam(sp.q);
  const canAdjust = can(ctx.access, "inventory.adjust");
  const movements = await listMovements(ctx.db, {
    ...scope.filter,
    q,
    from: parseDateInput(fromValue) ?? undefined,
    to: toStart ? addDays(toStart, 1) : undefined,
    take: 500,
  });

  return (
    <div>
      <PageHeader title="Stock ledger" description="Every quantity change (库存流水). Quantity is + in / − out; balance is the outlet's stock after the movement." />
      <FilterBar>
        <FilterField label="From">
          <input type="date" name="from" defaultValue={fromValue} className={inputClass} />
        </FilterField>
        <FilterField label="To">
          <input type="date" name="to" defaultValue={toValue} className={inputClass} />
        </FilterField>
        <OutletFilterField scope={scope} ctx={ctx} />
        <FilterField label="Search">
          <input name="q" defaultValue={q} placeholder="Doc no., SKU, product, IMEI" className={`${inputClass} w-64`} />
        </FilterField>
      </FilterBar>
      <Card>
        {movements.length === 0 ? (
          <EmptyState title="No movements in this period" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Time</Th>
                <Th>Outlet</Th>
                <Th>Type</Th>
                <Th>Document</Th>
                <Th>Product</Th>
                <Th>IMEI</Th>
                <Th className="text-right">Qty</Th>
                <Th className="text-right">Balance</Th>
                <Th>By</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movements.map((m) => (
                <tr key={m.id}>
                  <Td className="whitespace-nowrap text-xs">{formatDateTime(m.at)}</Td>
                  <Td>{m.outletCode}</Td>
                  <Td>
                    <Badge tone={m.quantity > 0 ? "green" : m.quantity < 0 ? "red" : "gray"}>{MOVEMENT_TYPE_LABELS[m.type] ?? m.type}</Badge>
                  </Td>
                  <Td className="text-xs">
                    {m.refType === "REPAIR" ? (
                      <Link href={`/repairs/${m.refId}`} className="text-indigo-600 hover:underline">
                        {m.refNo}
                      </Link>
                    ) : m.refType === "RESERVATION" ? (
                      <Link href={`/orders/${m.refId}`} className="text-indigo-600 hover:underline">
                        {m.refNo}
                      </Link>
                    ) : m.refType === "SUPPLIER_RETURN" ? (
                      <Link href={`/purchasing/returns/${m.refId}`} className="text-indigo-600 hover:underline">
                        {m.refNo}
                      </Link>
                    ) : m.refType === "ADJUSTMENT" && canAdjust ? (
                      <Link href={`/inventory/adjustments/${m.refId}`} className="text-indigo-600 hover:underline">
                        {m.refNo}
                      </Link>
                    ) : (
                      m.refNo
                    )}
                  </Td>
                  <Td>
                    <div className="text-slate-900">{m.label}</div>
                    <div className="text-xs text-slate-500">{m.sku}</div>
                  </Td>
                  <Td className="font-mono text-xs">{m.imei ?? "—"}</Td>
                  <Td className={`text-right font-medium tabular-nums ${m.quantity > 0 ? "text-emerald-700" : m.quantity < 0 ? "text-rose-700" : "text-slate-400"}`}>
                    {m.quantity > 0 ? `+${m.quantity}` : m.quantity < 0 ? m.quantity : "—"}
                  </Td>
                  <Td className="text-right tabular-nums">{m.balanceAfter}</Td>
                  <Td className="text-xs">{m.user ?? "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

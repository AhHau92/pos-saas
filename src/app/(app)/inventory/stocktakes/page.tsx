import type { Metadata } from "next";
import Link from "next/link";
import { FilterBar } from "@/components/filter-bar";
import { NewStocktakeButton } from "@/components/inventory/new-stocktake-button";
import { NoAccess } from "@/components/no-access";
import { OutletFilterField } from "@/components/outlet-filter-field";
import { Card, EmptyState, PageHeader, StatusBadge, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { outletScope } from "@/lib/outlet-filter";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDateTime } from "@/lib/time";
import { listStocktakes, type StocktakeListItem } from "@/modules/inventory";
import { listBrands, listCategories } from "@/modules/products";

export const metadata: Metadata = { title: "Stocktakes" };

function resultText(s: StocktakeListItem): string {
  if (s.status === "COUNTING") return `${s.scanned} scanned${s.counted ? ` · ${s.counted} accessories counted` : ""}`;
  if (s.status === "CANCELLED" || !s.summary) return "—";
  const x = s.summary;
  const parts = [];
  if (x.expectedUnits > 0 || x.countedUnits > 0) parts.push(`${x.countedUnits} of ${x.expectedUnits} IMEI found`);
  if (x.missingUnits > 0) parts.push(`${x.missingUnits} not found`);
  if (x.extraUnits > 0) parts.push(`${x.extraUnits} extra`);
  if (x.quantityCounted > 0) parts.push(`${x.quantityAdjusted} of ${x.quantityCounted} accessories changed`);
  return parts.join(" · ") || "Nothing counted";
}

export default async function StocktakesPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "inventory.count") && !can(ctx.access, "inventory.adjust")) return <NoAccess />;
  const sp = await searchParams;
  const scope = outletScope(ctx, firstParam(sp.outlet), "all");
  const [list, categories, brands] = await Promise.all([listStocktakes(ctx.db, scope.filter), listCategories(ctx.db), listBrands(ctx.db)]);

  return (
    <div>
      <PageHeader
        title="Stocktakes"
        description="Scan every phone and count the accessories; the differences become one stock adjustment."
        actions={
          can(ctx.access, "inventory.count") ? (
            <NewStocktakeButton
              outlets={ctx.outlets.map((o) => ({ id: o.id, code: o.code, name: o.name }))}
              defaultOutletId={ctx.outletId}
              categories={categories.map((c) => ({ id: c.id, name: c.name }))}
              brands={brands.map((b) => ({ id: b.id, name: b.name }))}
            />
          ) : null
        }
      />
      {scope.choosable ? (
        <FilterBar>
          <OutletFilterField scope={scope} ctx={ctx} />
        </FilterBar>
      ) : null}
      <Card>
        {list.length === 0 ? (
          <EmptyState title="No stocktakes yet">Start one, then scan the phones on the shelf and in the drawers.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Number</Th>
                <Th>Outlet</Th>
                <Th>Counted</Th>
                <Th>Status</Th>
                <Th>Started</Th>
                <Th>Result</Th>
                <Th>Adjustment</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((s) => (
                <tr key={s.id}>
                  <Td>
                    <Link href={`/inventory/stocktakes/${s.id}`} className="font-medium text-indigo-600 hover:underline">
                      {s.number}
                    </Link>
                  </Td>
                  <Td>{s.outletCode}</Td>
                  <Td>{s.scopeLabel}</Td>
                  <Td>
                    <StatusBadge status={s.status} />
                  </Td>
                  <Td>
                    {formatDateTime(s.createdAt)}
                    <div className="text-xs text-slate-500">{s.createdBy}</div>
                  </Td>
                  <Td className="text-slate-600">{resultText(s)}</Td>
                  <Td>
                    {s.adjustmentNumber ? (
                      <Link
                        href={`/inventory/movements?q=${encodeURIComponent(s.adjustmentNumber)}&outlet=all&from=2000-01-01`}
                        className="text-indigo-600 hover:underline"
                      >
                        {s.adjustmentNumber}
                      </Link>
                    ) : (
                      "—"
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}

import { FilterField } from "@/components/filter-bar";
import { selectClass } from "@/components/ui/form";
import { allOutletsLabel, type OutletScope, type OutletScopeContext } from "@/lib/outlet-filter";

/** "Outlet" select of a list / report: only the outlets the user works at (hidden when that is just one). */
export function OutletFilterField({
  scope,
  ctx,
}: {
  scope: OutletScope;
  ctx: Pick<OutletScopeContext, "outletIds"> & { outlets: readonly { id: string; code: string; name: string }[] };
}) {
  if (!scope.choosable) return null;
  return (
    <FilterField label="Outlet">
      <select name="outlet" defaultValue={scope.value} className={selectClass}>
        <option value="all">{allOutletsLabel(ctx)}</option>
        {ctx.outlets.map((o) => (
          <option key={o.id} value={o.id}>
            {o.code} · {o.name}
          </option>
        ))}
      </select>
    </FilterField>
  );
}

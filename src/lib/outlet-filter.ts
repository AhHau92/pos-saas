/**
 * Outlet filters for lists and reports. Pure module.
 *
 * Staff see the documents of the outlets they work at (Settings → Users). Pages build the filter with
 * `outletScope(ctx, param)`; queries turn it into a Prisma condition with `outletCondition(filter)`.
 */

/** `outletId`: one outlet; `outletIds`: several (undefined for both = every outlet) */
export type OutletFilter = { outletId?: string; outletIds?: readonly string[] };

/** Prisma condition on an `outletId` column; undefined = no condition. */
export function outletCondition(filter: OutletFilter): string | { in: string[] } | undefined {
  if (filter.outletId) return filter.outletId;
  if (filter.outletIds) return { in: [...filter.outletIds] };
  return undefined;
}

/** Same as a `where` part: {} when there is no condition. */
export function outletWhere(filter: OutletFilter): { outletId?: string | { in: string[] } } {
  const condition = outletCondition(filter);
  return condition === undefined ? {} : { outletId: condition };
}

export type OutletScopeContext = {
  outletId: string;
  /** null = the user works at every outlet */
  outletIds: readonly string[] | null;
  /** Active outlets the user works at */
  outlets: readonly { id: string; code: string }[];
};

/** Label of the "all" choice: owners see every outlet, other staff every outlet they work at */
export function allOutletsLabel(ctx: Pick<OutletScopeContext, "outletIds">): string {
  return ctx.outletIds === null ? "All outlets" : "All my outlets";
}

export type OutletScope = {
  /** For the "Outlet" select: "all" or an outlet id */
  value: string;
  /** For the queries */
  filter: OutletFilter;
  /** The user works at more than one outlet, so the select is shown */
  choosable: boolean;
  /** "All outlets" / "HQ" */
  label: string;
};

/**
 * The "Outlet" select of a list or report. `param` is the ?outlet= value: an outlet id or "all"
 * (= every outlet the user works at). Anything else falls back to the current outlet (or all, for reports).
 */
export function outletScope(ctx: OutletScopeContext, param: string | undefined | null, fallback: "current" | "all" = "current"): OutletScope {
  const choosable = ctx.outlets.length > 1;
  const wanted = param || (fallback === "all" ? "all" : ctx.outletId);
  if (wanted === "all" && choosable) {
    return {
      value: "all",
      filter: ctx.outletIds === null ? {} : { outletIds: [...ctx.outletIds] },
      choosable,
      label: allOutletsLabel(ctx),
    };
  }
  const outlet = ctx.outlets.find((o) => o.id === wanted) ?? ctx.outlets.find((o) => o.id === ctx.outletId);
  const id = outlet?.id ?? ctx.outletId;
  return { value: id, filter: { outletId: id }, choosable, label: outlet?.code ?? "" };
}

/** Stocktake read side: list, the counting / review screen, results and the Excel file. */
import type { TenantTx } from "@/lib/db/tenant";
import { NotFoundError } from "@/lib/errors";
import { outletWhere, type OutletFilter } from "@/lib/outlet-filter";
import { formatDateTime } from "@/lib/time";
import type { SheetSpec } from "@/lib/xlsx";
import { variantLabel } from "@/modules/products";
import {
  classifyStocktakeScan,
  extraActionsFor,
  extraHint,
  isStocktakeExtra,
  missingActionsFor,
  STOCKTAKE_ACTION_LABELS,
  STOCKTAKE_SCAN_LABELS,
  type ExtraAction,
  type MissingAction,
  type StocktakeScanClass,
  type StocktakeSummary,
} from "./stocktake";
import { expectedStocktakeUnits, inStocktakeScope, stocktakeQuantityLines, type QuantityLine } from "./stocktake.service";
import { UNIT_STATUS_LABELS, type UnitStatus } from "./unit-state";

export type StocktakeStatusValue = "COUNTING" | "COMPLETED" | "CANCELLED";

export type StocktakeListItem = {
  id: string;
  number: string;
  status: StocktakeStatusValue;
  outletCode: string;
  scopeLabel: string;
  createdBy: string;
  createdAt: string;
  closedAt: string | null;
  scanned: number;
  counted: number;
  summary: StocktakeSummary | null;
  adjustmentNumber: string | null;
};

export async function listStocktakes(db: TenantTx, filter: OutletFilter & { take?: number } = {}): Promise<StocktakeListItem[]> {
  const rows = await db.stocktake.findMany({
    where: outletWhere(filter),
    include: { outlet: true, createdBy: true, adjustment: true, _count: { select: { scans: true, counts: true } } },
    orderBy: { createdAt: "desc" },
    take: filter.take ?? 100,
  });
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status as StocktakeStatusValue,
    outletCode: r.outlet.code,
    scopeLabel: r.scopeLabel,
    createdBy: r.createdBy.name,
    createdAt: r.createdAt.toISOString(),
    closedAt: r.closedAt?.toISOString() ?? null,
    scanned: r._count.scans,
    counted: r._count.counts,
    summary: (r.summary as StocktakeSummary | null) ?? null,
    adjustmentNumber: r.adjustment?.number ?? null,
  }));
}

export type StocktakeScanRow = {
  identifier: string;
  result: StocktakeScanClass;
  label: string | null;
  detail: string;
  scannedBy: string;
  at: string;
};

export type StocktakeMissingRow = {
  stockUnitId: string;
  identifier: string;
  label: string;
  status: UnitStatus;
  statusText: string;
  costCents: number;
  actions: MissingAction[];
};

export type StocktakeExtraRow = {
  identifier: string;
  result: StocktakeScanClass;
  label: string | null;
  detail: string;
  hint: string;
  actions: ExtraAction[];
  costCents: number | null;
};

export type StocktakeQuantityRow = {
  variantId: string;
  label: string;
  sku: string;
  costCents: number | null;
  /** null for staff who count blind */
  systemQtyNow: number | null;
  countedQty: number | null;
  /** counted − system at the time of counting (null: not counted / blind) */
  difference: number | null;
};

export type StocktakeResultLine = {
  kind: "MISSING" | "EXTRA" | "QUANTITY";
  identifier: string | null;
  description: string;
  detail: string | null;
  systemQty: number | null;
  countedQty: number | null;
  action: string;
  actionLabel: string;
  valueCents: number;
};

export type StocktakeDetail = {
  id: string;
  number: string;
  status: StocktakeStatusValue;
  outletId: string;
  outletCode: string;
  outletName: string;
  scopeLabel: string;
  countSerialized: boolean;
  countQuantity: boolean;
  note: string | null;
  createdById: string;
  createdBy: string;
  createdAt: string;
  closedBy: string | null;
  closedAt: string | null;
  closingNote: string | null;
  adjustmentNumber: string | null;
  summary: StocktakeSummary | null;
  /** Whether this view includes what the system expects (managers); counters count blind */
  showExpected: boolean;
  scans: StocktakeScanRow[];
  /** IMEI units expected now (null = blind / closed) */
  expectedUnits: number | null;
  countedUnits: number;
  missing: StocktakeMissingRow[];
  extras: StocktakeExtraRow[];
  quantities: StocktakeQuantityRow[];
  lines: StocktakeResultLine[];
};

/**
 * The counting screen (live) or the results of a closed count.
 * `showExpected` = managers: the expected units, what is missing and the system quantities.
 */
export async function getStocktakeDetail(db: TenantTx, id: string, options: { showExpected: boolean }): Promise<StocktakeDetail> {
  const st = await db.stocktake.findUnique({
    where: { id },
    include: {
      outlet: true,
      createdBy: true,
      closedBy: true,
      adjustment: true,
      scans: {
        include: { scannedBy: true, stockUnit: { include: { variant: { include: { product: true } }, outlet: true } } },
        orderBy: { createdAt: "desc" },
      },
      lines: true,
    },
  });
  if (!st) throw new NotFoundError("Stocktake not found");
  const counting = st.status === "COUNTING";
  const showExpected = options.showExpected;

  const scans: StocktakeScanRow[] = st.scans.map((s) => {
    const unit = s.stockUnit;
    const result: StocktakeScanClass =
      counting && unit
        ? classifyStocktakeScan({ status: unit.status as UnitStatus, outletId: unit.outletId, inScope: inStocktakeScope(st, unit.variant.product) }, st.outletId)
        : counting
          ? "NOT_IN_SYSTEM"
          : (s.result as StocktakeScanClass);
    const status = unit ? UNIT_STATUS_LABELS[unit.status as UnitStatus] : null;
    let detail: string = STOCKTAKE_SCAN_LABELS[result];
    if (counting && unit) {
      if (result === "COUNTED" && unit.status !== "IN_STOCK") detail = `Counted · ${status}`;
      if (result === "OTHER_OUTLET") detail = `At ${unit.outlet.code} · ${status}`;
      if (unit.statusNote && (result === "IN_REPAIR" || result === "OTHER_OUTLET")) detail += ` (${unit.statusNote})`;
    }
    return {
      identifier: s.identifier,
      result,
      label: unit ? variantLabel(unit.variant.product.name, unit.variant) : null,
      detail,
      scannedBy: s.scannedBy.name,
      at: s.createdAt.toISOString(),
    };
  });
  const countedUnits = scans.filter((s) => s.result === "COUNTED").length;

  let expectedUnits: number | null = null;
  let missing: StocktakeMissingRow[] = [];
  let extras: StocktakeExtraRow[] = [];
  let quantities: StocktakeQuantityRow[] = [];
  if (counting) {
    const scannedUnitIds = new Set(st.scans.map((s) => s.stockUnitId).filter(Boolean));
    if (showExpected) {
      const expected = await expectedStocktakeUnits(db, st);
      expectedUnits = expected.length;
      missing = expected
        .filter((u) => !scannedUnitIds.has(u.stockUnitId))
        .map((u) => ({
          stockUnitId: u.stockUnitId,
          identifier: u.identifier,
          label: u.label,
          status: u.status,
          statusText: `${UNIT_STATUS_LABELS[u.status]}${u.statusNote ? ` (${u.statusNote})` : ""}`,
          costCents: u.costCents,
          actions: missingActionsFor(u.status),
        }));
    }
    extras = st.scans
      .map((s, i) => ({ s, row: scans[i] }))
      .filter(({ row }) => isStocktakeExtra(row.result))
      .map(({ s, row }) => ({
        identifier: row.identifier,
        result: row.result,
        label: row.label,
        detail: row.detail,
        hint: extraHint(row.result),
        actions: extraActionsFor(row.result),
        costCents: showExpected ? (s.stockUnit?.costCents ?? null) : null,
      }));
    const lines = await stocktakeQuantityLines(db, st);
    quantities = lines
      .filter((l) => showExpected || l.countedQty !== null)
      .map((l: QuantityLine) => ({
        variantId: l.variantId,
        label: l.label,
        sku: l.sku,
        costCents: showExpected ? l.costCents : null,
        systemQtyNow: showExpected ? l.systemQtyNow : null,
        countedQty: l.countedQty,
        difference: showExpected && l.countedQty !== null ? l.countedQty - (l.systemQtyAtCount ?? 0) : null,
      }));
  }

  return {
    id: st.id,
    number: st.number,
    status: st.status as StocktakeStatusValue,
    outletId: st.outletId,
    outletCode: st.outlet.code,
    outletName: st.outlet.name,
    scopeLabel: st.scopeLabel,
    countSerialized: st.countSerialized,
    countQuantity: st.countQuantity,
    note: st.note,
    createdById: st.createdById,
    createdBy: st.createdBy.name,
    createdAt: st.createdAt.toISOString(),
    closedBy: st.closedBy?.name ?? null,
    closedAt: st.closedAt?.toISOString() ?? null,
    closingNote: st.closingNote,
    adjustmentNumber: st.adjustment?.number ?? null,
    summary: (st.summary as StocktakeSummary | null) ?? null,
    showExpected,
    scans,
    expectedUnits,
    countedUnits,
    missing,
    extras,
    quantities,
    lines: st.lines
      .map((l) => ({
        kind: l.kind as StocktakeResultLine["kind"],
        identifier: l.identifier,
        description: l.description,
        detail: l.detail,
        systemQty: l.systemQty,
        countedQty: l.countedQty,
        action: l.action,
        actionLabel: STOCKTAKE_ACTION_LABELS[l.action] ?? l.action,
        valueCents: l.valueCents,
      }))
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.description.localeCompare(b.description)),
  };
}

/** Excel: summary, every scan, every result line. */
export async function stocktakeWorkbook(db: TenantTx, id: string): Promise<{ filename: string; sheets: SheetSpec[] }> {
  const st = await getStocktakeDetail(db, id, { showExpected: true });
  const s = st.summary;
  const kindLabel = { MISSING: "Not found", EXTRA: "Scanned, not expected", QUANTITY: "Accessory count" } as const;
  return {
    filename: `${st.number}.xlsx`,
    sheets: [
      {
        name: "Summary",
        columns: [{ header: "", width: 34 }, { header: "", width: 40 }],
        rows: [
          ["Stocktake", st.number],
          ["Outlet", `${st.outletCode} · ${st.outletName}`],
          ["Counted", st.scopeLabel],
          ["Status", st.status],
          ["Started", `${formatDateTime(st.createdAt)} · ${st.createdBy}`],
          ["Closed", st.closedAt ? `${formatDateTime(st.closedAt)} · ${st.closedBy ?? ""}` : ""],
          ["Adjustment", st.adjustmentNumber ?? ""],
          ["Note", [st.note, st.closingNote].filter(Boolean).join(" · ")],
          ["IMEI units expected", s?.expectedUnits ?? ""],
          ["IMEI units found", s?.countedUnits ?? st.countedUnits],
          ["Not found", s?.missingUnits ?? ""],
          ["Written off", s?.writtenOff ?? ""],
          ["Put on hold", s?.putOnHold ?? ""],
          ["Scanned, not expected", s?.extraUnits ?? ""],
          ["Added to stock", s?.addedUnits ?? ""],
          ["Accessories counted", s?.quantityCounted ?? ""],
          ["Accessories adjusted", s?.quantityAdjusted ?? ""],
          ["Stock value removed", s ? -s.valueOutCents / 100 : ""],
          ["Stock value added", s ? s.valueInCents / 100 : ""],
        ],
      },
      {
        name: "Results",
        columns: [
          { header: "What", width: 22 },
          { header: "IMEI / serial", width: 20, type: "text" },
          { header: "Item", width: 40 },
          { header: "System said", width: 34 },
          { header: "System qty", type: "number" },
          { header: "Counted", type: "number" },
          { header: "Done", width: 18 },
          { header: "Value", type: "money", width: 12 },
        ],
        rows: st.lines.map((l) => [
          kindLabel[l.kind],
          l.identifier ?? "",
          l.description,
          l.detail ?? "",
          l.systemQty ?? null,
          l.countedQty ?? null,
          l.actionLabel,
          l.valueCents / 100,
        ]),
      },
      {
        name: "Scans",
        columns: [
          { header: "Time", width: 18 },
          { header: "IMEI / serial", width: 20, type: "text" },
          { header: "Item", width: 40 },
          { header: "Result", width: 34 },
          { header: "Scanned by", width: 18 },
        ],
        rows: [...st.scans].reverse().map((x) => [formatDateTime(x.at), x.identifier, x.label ?? "", x.detail, x.scannedBy]),
      },
    ],
  };
}

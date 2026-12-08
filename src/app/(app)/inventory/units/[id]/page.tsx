import type { Metadata } from "next";
import Link from "next/link";
import { ChangeCostButton } from "@/components/inventory/change-cost-button";
import { NoAccess } from "@/components/no-access";
import { buttonClass } from "@/components/ui/button";
import { Alert, Badge, Card, CardHeader, DetailList, PageHeader, StatusBadge } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { worksAt } from "@/lib/service-context";
import { formatMoney } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/time";
import { COST_CHANGEABLE, getUnitDetail, listUnitCostChanges, UNIT_STATUS_LABELS } from "@/modules/inventory";
import { getUnitWarranty, warrantyText } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "IMEI history" };

function refLink(refType: string, refId: string, refNo: string) {
  const href =
    refType === "SALE"
      ? `/sales/${refId}`
      : refType === "TRANSFER"
        ? `/transfers/${refId}`
        : refType === "TRADE_IN"
          ? `/trade-ins/${refId}`
          : refType === "RESERVATION"
            ? `/orders/${refId}`
            : refType === "REPAIR"
              ? `/repairs/${refId}`
              : refType === "SUPPLIER_RETURN"
                ? `/purchasing/returns/${refId}`
                : refType === "ADJUSTMENT" && refId
                  ? `/inventory/adjustments/${refId}`
          : `/inventory/movements?q=${encodeURIComponent(refNo)}&outlet=all&from=2000-01-01`;
  return (
    <Link href={href} className="text-indigo-600 hover:underline">
      {refNo}
    </Link>
  );
}

const REF_LABELS: Record<string, string> = {
  GOODS_RECEIPT: "Goods receipt",
  SALE: "Sale",
  REFUND: "Refund",
  TRANSFER: "Transfer",
  ADJUSTMENT: "Adjustment",
  TRADE_IN: "Trade-in",
  RESERVATION: "Reservation",
  REPAIR: "Repair",
  SUPPLIER_RETURN: "Supplier return",
};

/** Statuses whose model / condition (SKU) can be changed with an adjustment */
const MODEL_CHANGEABLE = ["IN_STOCK", "ON_HOLD", "DEFECTIVE", "IN_REPAIR"];

export default async function UnitDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "inventory.view")) return <NoAccess />;
  const { id } = await params;
  const [profile, unit] = await Promise.all([getBusinessProfile(ctx.db), getUnitDetail(ctx.db, id)]);
  const warranty = await getUnitWarranty(ctx.db, unit);
  const money = (c: number) => formatMoney(c, profile.currency);
  const showCost = can(ctx.access, "reports.view");
  const costChanges = showCost ? await listUnitCostChanges(ctx.db, unit.id) : [];
  // a wrong cost can be corrected in any status (also sold); "from now on" only for stock we still have
  const canChangeCost = showCost && can(ctx.access, "inventory.adjust") && worksAt(ctx, unit.outletId);

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href="/inventory/units" className="text-indigo-600 hover:underline">
            ← IMEI / Serial
          </Link>
        }
        title={
          <span className="flex items-center gap-3 font-mono">
            {unit.imei ?? unit.serialNumber} <StatusBadge status={unit.status} />
          </span>
        }
        description={unit.label}
        actions={
          can(ctx.access, "inventory.adjust") ? (
            <div className="flex flex-wrap gap-2">
              {MODEL_CHANGEABLE.includes(unit.status) ? (
                <Link
                  href={`/inventory/adjustments/new?kind=CHANGE_SKU&unit=${encodeURIComponent(unit.imei ?? unit.serialNumber ?? "")}`}
                  className={buttonClass("secondary")}
                >
                  Change model / condition
                </Link>
              ) : null}
              {unit.status !== "SOLD" && unit.status !== "IN_TRANSIT" && unit.status !== "RESERVED" && unit.status !== "RETURNED" ? (
                <Link href={`/inventory/adjustments/new?unit=${encodeURIComponent(unit.imei ?? unit.serialNumber ?? "")}`} className={buttonClass("secondary")}>
                  Change status
                </Link>
              ) : null}
              {canChangeCost ? (
                <ChangeCostButton
                  unitId={unit.id}
                  identifier={unit.imei ?? unit.serialNumber ?? ""}
                  currency={profile.currency}
                  costCents={unit.costCents}
                  fromNowAllowed={COST_CHANGEABLE.includes(unit.status)}
                />
              ) : null}
            </div>
          ) : null
        }
      />
      {unit.status !== "IN_STOCK" && unit.status !== "SOLD" ? (
        <Alert tone={unit.status === "WRITTEN_OFF" ? "red" : "amber"}>
          Not for sale: <strong>{UNIT_STATUS_LABELS[unit.status]}</strong>
          {unit.statusNote ? ` — ${unit.statusNote}` : ""}.
          {unit.status === "IN_REPAIR" || unit.status === "ON_HOLD" ? " Use “Change status → Back to stock” when it can be sold again." : ""}
        </Alert>
      ) : null}
      <Card>
        <DetailList
          items={[
            { label: "Product", value: <Link className="text-indigo-600 hover:underline" href={`/products/${unit.productId}`}>{unit.label}</Link> },
            { label: "SKU", value: unit.sku },
            { label: "Current outlet", value: `${unit.outletCode} · ${unit.outletName}` },
            { label: "IMEI", value: unit.imei ?? "—" },
            { label: "IMEI 2", value: unit.imei2 ?? "—" },
            { label: "Serial number", value: unit.serialNumber ?? "—" },
            { label: "Grade", value: unit.grade ?? "—" },
            { label: "Battery health", value: unit.batteryHealth !== null ? `${unit.batteryHealth}%` : "—" },
            { label: "Selling price", value: money(unit.priceCents) },
            ...(showCost ? [{ label: "Cost", value: money(unit.costCents) }] : []),
            { label: "Supplier", value: unit.supplierName ?? "—" },
            { label: "Received", value: unit.receivedAt ? formatDateTime(unit.receivedAt) : "—" },
            { label: "Notes", value: unit.notes ?? "—" },
          ]}
        />
      </Card>

      {costChanges.length > 0 ? (
        <Card>
          <CardHeader title="Cost changes" description="Only people who may see costs see this" />
          <ul className="divide-y divide-slate-100 text-sm">
            {costChanges.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <span>
                  {c.note ?? `Cost ${money(c.costCents)}`}
                  <span className="text-slate-500">
                    {" "}
                    · {refLink("ADJUSTMENT", c.refId, c.refNo)} · {formatDateTime(c.at)}
                    {c.user ? ` · ${c.user}` : ""}
                  </span>
                </span>
                <span className="font-medium tabular-nums">{money(c.costCents)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Lifecycle" description="Every status change of this unit" />
        <ol className="relative mx-5 my-4 space-y-4 border-l border-slate-200 pl-6">
          {unit.events.map((e) => (
            <li key={e.id}>
              <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full border-2 border-white bg-indigo-500" />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium text-slate-900">
                  {e.fromStatus === e.toStatus
                    ? `${UNIT_STATUS_LABELS[e.toStatus]} (details changed)`
                    : `${e.fromStatus ? `${UNIT_STATUS_LABELS[e.fromStatus]} → ` : ""}${UNIT_STATUS_LABELS[e.toStatus]}`}
                </span>
                <span className="text-slate-500">
                  {REF_LABELS[e.refType] ?? e.refType} {refLink(e.refType, e.refId, e.refNo)}
                </span>
              </div>
              <div className="text-xs text-slate-500">
                {formatDateTime(e.at)}
                {e.outlet ? ` · ${e.outlet}` : ""}
                {e.user ? ` · ${e.user}` : ""}
                {e.note ? ` · ${e.note}` : ""}
              </div>
            </li>
          ))}
        </ol>
      </Card>

      {warranty.sales.length > 0 || warranty.repairs.length > 0 ? (
        <Card>
          <CardHeader title="Warranty" description="When we sold it (and until when it is covered), and repairs we did on it" />
          <ul className="divide-y divide-slate-100 text-sm">
            {warranty.sales.map((s) => (
              <li key={s.saleId} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <span>
                  Sold on{" "}
                  <Link href={`/sales/${s.saleId}`} className="font-medium text-indigo-600 hover:underline">
                    {s.number}
                  </Link>{" "}
                  <span className="text-slate-500">
                    · {formatDateTime(s.soldAt)} · {s.outletCode} · {s.customerName ?? "Walk-in"}
                    {s.warrantyUntil ? ` · warranty until ${formatDate(s.warrantyUntil)}` : ""}
                  </span>
                </span>
                {s.returned ? (
                  <Badge tone="gray">Brought back</Badge>
                ) : (
                  <Badge tone={s.warranty.state === "ACTIVE" ? "green" : s.warranty.state === "EXPIRED" ? "red" : "gray"}>
                    {s.warranty.state === "NONE" && !s.warrantyDays ? "No warranty recorded" : warrantyText(s.warranty)}
                  </Badge>
                )}
              </li>
            ))}
            {warranty.repairs.map((r) => (
              <li key={r.repairId} className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5">
                <span>
                  Repaired on{" "}
                  <Link href={`/repairs/${r.repairId}`} className="font-medium text-indigo-600 hover:underline">
                    {r.number}
                  </Link>{" "}
                  <span className="text-slate-500">
                    · collected {formatDate(r.collectedAt)} · {r.warrantyDays}-day repair warranty until {formatDate(r.warrantyUntil)}
                  </span>
                </span>
                <Badge tone={r.warranty.state === "ACTIVE" ? "green" : "red"}>{warrantyText(r.warranty)}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

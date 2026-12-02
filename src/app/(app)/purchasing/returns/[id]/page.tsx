import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { Badge, Card, CardHeader, DetailList, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { worksAt } from "@/lib/service-context";
import { formatDateTime } from "@/lib/time";
import {
  getSupplierReturnDetail,
  SUPPLIER_RETURN_OUTCOME_LABELS,
  SUPPLIER_RETURN_REASON_LABELS,
  SUPPLIER_RETURN_STATUS_LABELS,
} from "@/modules/purchasing";
import { getBusinessProfile } from "@/modules/settings";
import { SupplierReturnActions } from "./return-actions";

export const metadata: Metadata = { title: "Supplier return" };

const STATUS_TONE = { SENT: "amber", SETTLED: "green", CANCELLED: "gray" } as const;
const OUTCOME_TONE = { CREDIT: "green", REPLACEMENT: "blue", REJECTED: "red" } as const;

export default async function SupplierReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "purchasing.view")) return <NoAccess />;
  const { id } = await params;
  const [profile, r] = await Promise.all([getBusinessProfile(ctx.db), getSupplierReturnDetail(ctx.db, id)]);
  if (!worksAt(ctx, r.outletId)) return <NoAccess />;
  const money = (c: number) => formatMoney(c, profile.currency);
  const quantity = r.items.reduce((s, i) => s + i.quantity, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href="/purchasing/returns" className="text-indigo-600 hover:underline">
            ← Supplier returns
          </Link>
        }
        title={
          <span className="flex items-center gap-3">
            {r.number} <Badge tone={STATUS_TONE[r.status]}>{SUPPLIER_RETURN_STATUS_LABELS[r.status]}</Badge>
          </span>
        }
        description={`${r.outletName} → ${r.supplierName}`}
        actions={
          <SupplierReturnActions
            id={r.id}
            status={r.status}
            canManage={can(ctx.access, "purchasing.manage")}
            currency={profile.currency}
            items={r.items.map((i) => ({
              id: i.id,
              description: i.description,
              imei: i.imei,
              isUnit: Boolean(i.stockUnitId),
              quantity: i.quantity,
              creditCents: i.creditCents,
            }))}
          />
        }
      />
      <Card>
        <DetailList
          items={[
            { label: "Supplier", value: r.supplierName },
            { label: "Sent from", value: r.outletName },
            { label: "Reason", value: SUPPLIER_RETURN_REASON_LABELS[r.reason] },
            { label: "Supplier's RMA / reference", value: r.reference ?? "—" },
            { label: "Stock value sent", value: `${money(r.costCents)} (${quantity} pcs)` },
            { label: "Credit expected", value: money(r.expectedCreditCents) },
            { label: "Sent by", value: `${r.createdBy} · ${formatDateTime(r.createdAt)}` },
            { label: "Notes", value: r.notes ?? "—" },
            ...(r.status === "SETTLED"
              ? [
                  { label: "Credited / refunded", value: money(r.creditedCents ?? 0) },
                  { label: "Credit note / ref.", value: r.creditNoteNo ?? "—" },
                  { label: "Settled by", value: `${r.settledBy ?? "—"} · ${r.settledAt ? formatDateTime(r.settledAt) : ""}` },
                  { label: "Settle note", value: r.settleNote ?? "—" },
                ]
              : []),
            ...(r.status === "CANCELLED"
              ? [
                  { label: "Cancelled by", value: `${r.cancelledBy ?? "—"} · ${r.cancelledAt ? formatDateTime(r.cancelledAt) : ""}` },
                  { label: "Reason", value: r.cancelNote ?? "—" },
                ]
              : []),
          ]}
        />
      </Card>
      <Card>
        <CardHeader title="Items" />
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th className="text-right">Qty</Th>
              <Th className="text-right">Cost / pc</Th>
              <Th className="text-right">Credit / pc</Th>
              <Th>Note</Th>
              <Th>Supplier&apos;s answer</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {r.items.map((i) => (
              <tr key={i.id}>
                <Td>
                  <div className="font-medium text-slate-900">{i.description}</div>
                  <div className="text-xs text-slate-500">
                    {i.sku}
                    {i.imei ? (
                      <>
                        {" · "}
                        <Link href={`/inventory/units/${i.stockUnitId}`} className="font-mono text-indigo-600 hover:underline">
                          {i.imei}
                        </Link>
                      </>
                    ) : null}
                    {!i.fromStock ? " · was not in stock" : ""}
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{i.quantity}</Td>
                <Td className="text-right tabular-nums">{money(i.unitCostCents)}</Td>
                <Td className="text-right tabular-nums">{money(i.creditCents)}</Td>
                <Td>{i.note ?? ""}</Td>
                <Td>{i.outcome ? <Badge tone={OUTCOME_TONE[i.outcome]}>{SUPPLIER_RETURN_OUTCOME_LABELS[i.outcome]}</Badge> : r.status === "SENT" ? <span className="text-xs text-slate-500">Waiting</span> : "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      {r.replacements.length > 0 ? (
        <Card>
          <CardHeader title="Replacements received" description="Received into stock at the returned item's cost" />
          <ul className="divide-y divide-slate-100">
            {r.replacements.map((x, index) => (
              <li key={index} className="px-5 py-2 text-sm">
                {x.label}{" "}
                {x.identifier && x.stockUnitId ? (
                  <Link href={`/inventory/units/${x.stockUnitId}`} className="font-mono text-indigo-600 hover:underline">
                    {x.identifier}
                  </Link>
                ) : (
                  <span className="text-slate-500">× {x.quantity}</span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

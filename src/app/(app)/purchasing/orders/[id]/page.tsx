import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { InvoiceCostsButton } from "@/components/purchasing/invoice-costs-button";
import { Alert, Badge, Card, CardHeader, DetailList, PageHeader, StatusBadge, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { formatDate, formatDateTime } from "@/lib/time";
import { getPurchaseOrderDetail } from "@/modules/purchasing";
import { getBusinessProfile } from "@/modules/settings";
import { PurchaseOrderActions } from "./po-actions";
import { worksAt } from "@/lib/service-context";

export const metadata: Metadata = { title: "Purchase order" };

export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "purchasing.view")) return <NoAccess />;
  const { id } = await params;
  const [profile, po] = await Promise.all([getBusinessProfile(ctx.db), getPurchaseOrderDetail(ctx.db, id)]);
  const money = (c: number) => formatMoney(c, profile.currency);
  if (!worksAt(ctx, po.outletId)) return <NoAccess />;
  // the supplier's invoice came after the goods / a cost was typed wrong
  const canEnterCosts = can(ctx.access, "purchasing.manage") && can(ctx.access, "reports.view");
  const missingCost = po.receipts.some((r) => r.lines.some((l) => l.unitCostCents === 0));

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href="/purchasing/orders" className="text-indigo-600 hover:underline">
            ← Purchase orders
          </Link>
        }
        title={
          <span className="flex items-center gap-3">
            {po.number} <StatusBadge status={po.status} />
          </span>
        }
        description={`${po.supplierName} → ${po.outletName}`}
        actions={can(ctx.access, "purchasing.manage") ? <PurchaseOrderActions id={po.id} status={po.status} /> : null}
      />
      {missingCost ? (
        <Alert tone="amber">
          Some goods were received at cost 0 (no invoice yet?). When the supplier&apos;s invoice comes, use{" "}
          <strong>Enter invoice costs</strong> on the goods receipt below — until then their profit is wrong.
        </Alert>
      ) : null}
      <Card>
        <DetailList
          items={[
            { label: "Supplier", value: po.supplierName },
            { label: "Receiving outlet", value: po.outletName },
            { label: "Total", value: money(po.totalCents) },
            { label: "Expected", value: po.expectedAt ? formatDate(po.expectedAt) : "—" },
            { label: "Ordered", value: po.orderedAt ? formatDateTime(po.orderedAt) : "—" },
            { label: "Created by", value: `${po.createdBy} · ${formatDateTime(po.createdAt)}` },
            { label: "Notes", value: po.notes ?? "—" },
          ]}
        />
      </Card>
      <Card>
        <CardHeader title="Items" />
        <Table>
          <thead>
            <tr>
              <Th>Product</Th>
              <Th className="text-right">Ordered</Th>
              <Th className="text-right">Received</Th>
              <Th className="text-right">Unit cost</Th>
              <Th className="text-right">Amount</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {po.items.map((i) => (
              <tr key={i.id}>
                <Td>
                  <div className="font-medium text-slate-900">{i.label}</div>
                  <div className="text-xs text-slate-500">
                    {i.sku} {i.productType === "SERIALIZED" ? <Badge tone="indigo">IMEI</Badge> : null}
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{i.quantity}</Td>
                <Td className={`text-right tabular-nums ${i.receivedQuantity >= i.quantity ? "text-emerald-700" : ""}`}>{i.receivedQuantity}</Td>
                <Td className="text-right tabular-nums">{money(i.unitCostCents)}</Td>
                <Td className="text-right tabular-nums">{money(i.unitCostCents * i.quantity)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
      <Card>
        <CardHeader title="Goods receipts (GRN)" />
        {po.receipts.length === 0 ? (
          <p className="px-5 py-4 text-sm text-slate-500">Nothing received yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {po.receipts.map((r) => (
              <li key={r.id} id={r.number} className="scroll-mt-20 px-5 py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {r.number}
                    {r.supplierInvoiceNo ? <span className="font-normal text-slate-500"> · invoice {r.supplierInvoiceNo}</span> : null}
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="tabular-nums">{money(r.totalCents)}</span>
                    {canEnterCosts ? <InvoiceCostsButton receipt={r} currency={profile.currency} /> : null}
                  </span>
                </div>
                <div className="text-xs text-slate-500">
                  {formatDateTime(r.receivedAt)} · by {r.receivedBy}
                  {r.notes ? ` · ${r.notes}` : ""}
                </div>
                <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
                  {r.lines.map((l) => (
                    <li key={l.id}>
                      {l.quantity} × {l.label} @{" "}
                      {l.unitCostCents === 0 ? <Badge tone="red">No cost</Badge> : <span className="tabular-nums">{money(l.unitCostCents)}</span>}
                      {l.identifiers.length > 0 ? <span className="font-mono text-slate-400"> · {l.identifiers.join(", ")}</span> : null}
                    </li>
                  ))}
                </ul>
                {r.costChanges.length > 0 ? (
                  <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <div className="mb-1 font-medium text-slate-700">Cost corrections</div>
                    <ul className="space-y-1">
                      {r.costChanges.map((c) => (
                        <li key={c.id}>
                          {formatDateTime(c.at)} · {c.by} · {c.label}: {money(c.fromCents)} → <strong>{money(c.toCents)}</strong>
                          {c.unitsChanged > 0 ? ` · ${c.unitsChanged} phone${c.unitsChanged === 1 ? "" : "s"}` : ""}
                          {c.salesChanged > 0 ? ` · profit corrected on ${c.salesChanged} sale line${c.salesChanged === 1 ? "" : "s"}` : ""}
                          {c.transfersChanged > 0 ? ` · ${c.transfersChanged} transfer line${c.transfersChanged === 1 ? "" : "s"}` : ""}
                          {c.unitsSkipped > 0 ? ` · ${c.unitsSkipped} left alone (cost changed separately)` : ""}
                          {c.averageFromCents !== null && c.averageToCents !== null && c.averageFromCents !== c.averageToCents
                            ? ` · ${c.quantityInStock} in stock, average ${money(c.averageFromCents)} → ${money(c.averageToCents)}`
                            : ""}
                          {c.invoiceNo ? ` · invoice ${c.invoiceNo}` : ""}
                          {c.note ? ` · ${c.note}` : ""}
                          {c.adjustmentNo ? ` · ${c.adjustmentNo}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

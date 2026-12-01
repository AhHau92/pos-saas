import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { RepairActions } from "@/components/repairs/repair-actions";
import { RepairLines } from "@/components/repairs/repair-lines";
import { RepairStatusBadge } from "@/components/repairs/repair-status-badge";
import { Alert, Card, CardHeader, DetailList, PageHeader } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { whatsappLink, whatsappNumber } from "@/lib/contact";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate, formatDateTime, toDateInputValue } from "@/lib/time";
import {
  daysSince,
  getRepairDetail,
  REPAIR_CONDITION_CHECKS,
  REPAIR_CONDITION_VALUE_LABELS,
  REPAIR_STATUS_LABELS,
  repairMessage,
} from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { worksAt } from "@/lib/service-context";

export const metadata: Metadata = { title: "Repair" };

export default async function RepairPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "repairs.manage")) return <NoAccess />;
  const { id } = await params;
  const sp = await searchParams;
  const [profile, r] = await Promise.all([getBusinessProfile(ctx.db), getRepairDetail(ctx.db, id)]);
  if (!worksAt(ctx, r.outletId)) return <NoAccess />;
  const money = (c: number) => formatMoney(c, profile.currency);
  const active = r.status !== "COLLECTED" && r.status !== "CANCELLED";
  const here = r.outletId === ctx.outletId;
  const showCost = can(ctx.access, "repairs.viewCost");

  const number = whatsappNumber(r.customer.phone, profile.phoneCountryCode);
  const shop = { name: profile.name, outlet: r.outlet.name };
  // the customer is told what they pay (incl. GST when the outlet charges it)
  const job = { number: r.number, device: r.device, chargeCents: r.payCents, outcome: r.outcome };
  const whatsapp = number
    ? { quote: whatsappLink(repairMessage("quote", job, shop, money), number), ready: whatsappLink(repairMessage("ready", job, shop, money), number) }
    : { quote: null, ready: null };

  const conditionChecks = REPAIR_CONDITION_CHECKS.filter((c) => r.condition[c.key]);
  const editableLines = active && r.status !== "READY";

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href="/repairs" className="text-indigo-600 hover:underline">
            ← Repairs
          </Link>
        }
        title={
          <span className="flex items-center gap-3">
            {r.number}
            <RepairStatusBadge status={r.status} />
          </span>
        }
        description={`Received ${formatDateTime(r.createdAt)} · ${r.outlet.code} · by ${r.createdBy}`}
      />

      {firstParam(sp.created) === "1" ? (
        <Alert tone="green">
          Repair saved.{" "}
          <Link href={`/repair-ticket/${r.id}?print=1`} target="_blank" className="font-medium underline">
            Print the ticket
          </Link>{" "}
          — the customer signs it and keeps it; cut off the tag and keep it with the device.
        </Alert>
      ) : null}
      {r.status === "READY" && !here ? <Alert tone="amber">The device is at {r.outlet.code}. Switch to that outlet to hand it back.</Alert> : null}
      {r.status === "READY" && r.readyAt ? (
        <Alert tone="blue">
          Ready since {formatDate(r.readyAt)} ({daysSince(r.readyAt)} day(s)).{" "}
          {number ? "Send the customer a WhatsApp so they come to collect it." : "The customer has no valid phone number for WhatsApp — call them."}
        </Alert>
      ) : null}

      <RepairActions
        jobId={r.id}
        status={r.status}
        currency={profile.currency}
        payCents={r.payCents}
        hasLines={r.lines.length > 0}
        vendorName={r.vendorName}
        here={here}
        canCancel={can(ctx.access, "repairs.cancel")}
        whatsapp={whatsapp}
        editable={{
          device: r.device,
          identifier: r.identifier,
          problem: r.problem,
          accessories: r.accessories,
          estimateCents: r.estimateCents,
          expectedAt: r.expectedAt ? toDateInputValue(new Date(r.expectedAt)) : "",
          warrantyDays: r.warrantyDays,
          notes: r.notes,
        }}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Device" />
          <DetailList
            items={[
              {
                label: "Customer",
                value: (
                  <Link href={`/customers/${r.customer.id}`} className="text-indigo-600 hover:underline">
                    {r.customer.name}
                    {r.customer.phone ? ` · ${r.customer.phone}` : ""}
                  </Link>
                ),
              },
              { label: "Device", value: r.device },
              {
                label: "IMEI / serial",
                value: r.identifier ? (
                  <span>
                    <span className="font-mono">{r.identifier}</span>
                    {r.soldByUs ? (
                      <span className="block text-xs">
                        Sold by us:{" "}
                        <Link href={`/sales/${r.soldByUs.saleId}`} className="text-indigo-600 hover:underline">
                          {r.soldByUs.number}
                        </Link>{" "}
                        · {formatDate(r.soldByUs.date)} · {r.soldByUs.outletCode} — check the warranty
                      </span>
                    ) : null}
                  </span>
                ) : (
                  "—"
                ),
              },
              { label: "Problem", value: <span className="whitespace-pre-line">{r.problem}</span> },
              {
                label: "Condition",
                value:
                  conditionChecks.length > 0 ? (
                    <ul className="space-y-0.5">
                      {conditionChecks.map((c) => (
                        <li key={c.key}>
                          {c.label}: <strong>{REPAIR_CONDITION_VALUE_LABELS[r.condition[c.key]!]}</strong>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    "Not recorded"
                  ),
              },
              { label: "Accessories", value: r.accessories ?? "None" },
              { label: "Estimate", value: r.estimateCents ? money(r.estimateCents) : "—" },
              { label: "Expected ready", value: r.expectedAt ? formatDate(r.expectedAt) : "—" },
              {
                label: "Repaired by",
                value:
                  r.repairBy === "OUTSIDE"
                    ? `${r.vendorName ?? "Outside repairer"}${r.sentOutAt ? ` · sent ${formatDate(r.sentOutAt)}` : ""}${r.backAt ? ` · back ${formatDate(r.backAt)}` : ""}`
                    : "In the shop",
              },
              { label: "Result", value: r.outcome ? (r.outcome === "REPAIRED" ? "Repaired" : "Could not repair") : "—" },
              { label: "Warranty", value: r.warrantyDays ? `${r.warrantyDays} days` : "None" },
              { label: "Staff notes", value: r.notes ?? "—" },
              ...(r.sale
                ? [
                    {
                      label: "Paid",
                      value: (
                        <Link href={`/sales/${r.sale.id}`} className="text-indigo-600 hover:underline">
                          {r.sale.number}
                          {r.collectedAt ? ` · ${formatDateTime(r.collectedAt)}` : ""}
                        </Link>
                      ),
                    },
                  ]
                : []),
              ...(r.status === "CANCELLED" ? [{ label: "Cancelled", value: r.cancelReason ?? "—" }] : []),
            ]}
          />
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Charges" description={r.quotedAt ? `Quoted ${formatDateTime(r.quotedAt)}${r.approvedAt ? ` · approved ${formatDateTime(r.approvedAt)}` : ""}` : undefined} />
            <RepairLines
              jobId={r.id}
              currency={profile.currency}
              outletId={ctx.outletId}
              lines={r.lines}
              editable={editableLines}
              lockedReason={r.status === "READY" ? "Ready for pickup — reopen the job to change the charges." : null}
              showCost={showCost}
              totals={{ payCents: r.payCents, taxCents: r.taxCents, costCents: r.costCents, profitCents: r.profitCents, vendorCostCents: r.vendorCostCents }}
              taxLabel={r.taxCents > 0 ? `${r.payCents === r.chargeCents ? "Includes" : "Plus"} ${profile.taxName}` : null}
              taxName={r.taxCents > 0 ? profile.taxName : null}
            />
          </Card>

          <Card>
            <CardHeader title="Timeline" />
            <ol className="space-y-3 px-5 py-4 text-sm">
              {r.updates.map((u) => (
                <li key={u.id} className="flex gap-3">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-400" />
                  <div>
                    <div>
                      <span className="font-medium">{REPAIR_STATUS_LABELS[u.status]}</span>
                      {u.note ? <span className="text-slate-700"> — {u.note}</span> : null}
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatDateTime(u.createdAt)} · {u.user}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}

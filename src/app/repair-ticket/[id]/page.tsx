import type { Metadata } from "next";
import { SlipPrintControls } from "@/components/slip-print-controls";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate, formatDateTime } from "@/lib/time";
import { DEFAULT_REPAIR_TERMS, getRepairDetail, REPAIR_CONDITION_CHECKS, REPAIR_CONDITION_VALUE_LABELS } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { worksAt } from "@/lib/service-context";

export const metadata: Metadata = { title: "Repair ticket" };

/** 80 mm repair ticket: customer copy (with terms + signature) and a tag to keep with the device. ?print=1 prints. */
export default async function RepairTicketPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "repairs.manage")) return <p className="p-6 text-sm text-slate-600">You do not have access to repairs.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const [profile, r] = await Promise.all([getBusinessProfile(ctx.db), getRepairDetail(ctx.db, id)]);
  if (!worksAt(ctx, r.outletId)) return <p className="p-6 text-sm text-slate-600">This belongs to an outlet you do not work at.</p>;
  const money = (c: number) => formatMoney(c, profile.currency);
  const terms = (profile.repairTerms ?? DEFAULT_REPAIR_TERMS)
    .split("\n")
    .map((t) => t.trim())
    .filter(Boolean);
  const checks = REPAIR_CONDITION_CHECKS.filter((c) => r.condition[c.key]);
  const phoneTail = r.customer.phone ? r.customer.phone.replace(/\D/g, "").slice(-4) : "";

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <SlipPrintControls autoPrint={firstParam(sp.print) === "1"} hint="Customer signs · tag stays with the device" />
      <div className="mx-auto w-[80mm] bg-white px-3 py-4 font-mono text-[11px] leading-snug text-black shadow print:shadow-none">
        <div className="text-center">
          <div className="text-sm font-bold">{profile.name}</div>
          <div>{r.outlet.name}</div>
          {r.outlet.address ? <div className="whitespace-pre-line">{r.outlet.address}</div> : null}
          {r.outlet.phone ? <div>Tel: {r.outlet.phone}</div> : null}
          <div className="mt-2 text-xs font-bold">REPAIR TICKET</div>
          <div className="text-base font-bold">{r.number}</div>
          {r.status === "CANCELLED" ? <div className="font-bold">*** CANCELLED ***</div> : null}
          {r.status === "COLLECTED" ? <div className="font-bold">*** COLLECTED ***</div> : null}
        </div>

        <div className="my-2 border-t border-dashed border-black" />
        <div>Received: {formatDateTime(r.createdAt)}</div>
        <div>Staff: {r.createdBy}</div>
        <div>Customer: {r.customer.name}</div>
        {r.customer.phone ? <div>Tel: {r.customer.phone}</div> : null}

        <div className="my-2 border-t border-dashed border-black" />
        <div className="font-bold">{r.device}</div>
        {r.identifier ? <div>IMEI/SN: {r.identifier}</div> : null}
        <div className="mt-1">Problem:</div>
        <div className="whitespace-pre-line">{r.problem}</div>
        {checks.length > 0 ? (
          <>
            <div className="mt-1">Condition when received:</div>
            {checks.map((c) => (
              <div key={c.key} className="flex justify-between">
                <span>{c.label}</span>
                <span>{REPAIR_CONDITION_VALUE_LABELS[r.condition[c.key]!]}</span>
              </div>
            ))}
          </>
        ) : null}
        <div className="mt-1">Accessories: {r.accessories ?? "None"}</div>
        {r.estimateCents ? (
          <div className="mt-1 flex justify-between">
            <span>Estimate</span>
            <span>{money(r.estimateCents)}</span>
          </div>
        ) : null}
        {r.expectedAt ? <div>Expected ready: {formatDate(r.expectedAt)}</div> : null}
        {r.warrantyDays ? <div>Repair warranty: {r.warrantyDays} days on replaced parts</div> : null}

        <div className="my-2 border-t border-dashed border-black" />
        <div className="text-[10px]">
          {terms.map((t, i) => (
            <div key={i} className="flex gap-1">
              <span>{i + 1}.</span>
              <span>{t}</span>
            </div>
          ))}
        </div>
        <div className="mt-4">I agree to the terms above.</div>
        <div className="mt-6 border-t border-black pt-0.5 text-[10px]">Customer signature</div>
        <div className="mt-3 text-center">Please bring this ticket to collect your device.</div>

        {/* cut here: tag kept with the device */}
        <div className="my-4 text-center text-[10px] tracking-widest">- - - - - - cut - - - - - -</div>
        <div className="border border-black px-2 py-2">
          <div className="text-center text-base font-bold">{r.number}</div>
          <div>
            {r.customer.name}
            {phoneTail ? ` · …${phoneTail}` : ""}
          </div>
          <div className="font-bold">{r.device}</div>
          <div className="line-clamp-3">{r.problem}</div>
          <div>
            In: {formatDate(r.createdAt)}
            {r.expectedAt ? ` · Due: ${formatDate(r.expectedAt)}` : ""}
          </div>
        </div>
      </div>
    </div>
  );
}

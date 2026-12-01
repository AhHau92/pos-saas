import type { Metadata } from "next";
import { SlipPrintControls } from "@/components/slip-print-controls";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate, formatDateTime } from "@/lib/time";
import { getOutletTax } from "@/modules/outlets";
import { getOrderDetail, maskPhone } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { worksAt } from "@/lib/service-context";

export const metadata: Metadata = { title: "Deposit receipt" };

/** 80 mm deposit receipt. ?print=1 opens the print dialog. */
export default async function OrderReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "orders.create")) return <p className="p-6 text-sm text-slate-600">You do not have access to orders.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const [profile, o] = await Promise.all([getBusinessProfile(ctx.db), getOrderDetail(ctx.db, id)]);
  if (!worksAt(ctx, o.outletId)) return <p className="p-6 text-sm text-slate-600">This belongs to an outlet you do not work at.</p>;
  const legal = await getOutletTax(ctx.db, o.outletId, profile);
  const money = (c: number) => formatMoney(c, profile.currency);
  const balance = Math.max(0, o.priceCents - o.depositCents);

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <SlipPrintControls autoPrint={firstParam(sp.print) === "1"} hint="Give one copy to the customer" />
      <div className="mx-auto w-[80mm] bg-white px-3 py-4 font-mono text-[11px] leading-snug text-black shadow print:shadow-none">
        <div className="text-center">
          <div className="text-sm font-bold">{profile.name}</div>
          {legal.legalName ? <div>{legal.legalName}</div> : null}
          {legal.registrationNo ? <div>UEN: {legal.registrationNo}</div> : null}
          {legal.gstRegistered && legal.taxRegistrationNo ? (
            <div>
              {profile.taxName} Reg No: {legal.taxRegistrationNo}
            </div>
          ) : null}
          <div className="mt-1">{o.outletName}</div>
          {o.outletAddress ? <div className="whitespace-pre-line">{o.outletAddress}</div> : null}
          {o.outletPhone ? <div>Tel: {o.outletPhone}</div> : null}
          <div className="mt-2 text-xs font-bold">DEPOSIT RECEIPT · {o.kind === "PREORDER" ? "PRE-ORDER" : "RESERVATION"}</div>
          {o.status === "CANCELLED" ? <div className="font-bold">*** CANCELLED ***</div> : null}
          {o.status === "COMPLETED" ? <div className="font-bold">*** COLLECTED {o.sale?.number ?? ""} ***</div> : null}
        </div>

        <div className="my-2 border-t border-dashed border-black" />
        <div>
          {o.kind === "PREORDER" ? "Pre-order" : "Reservation"}: {o.number}
        </div>
        <div>Date: {formatDateTime(o.createdAt)}</div>
        <div>Customer: {o.customer.name}</div>
        {o.customer.phone ? <div>Tel: {maskPhone(o.customer.phone)}</div> : null}

        <div className="my-2 border-t border-dashed border-black" />
        {o.items.map((i) => (
          <div key={i.id} className="mb-1">
            <div>{i.description}</div>
            <div className="flex justify-between">
              <span>
                {i.serialized ? (i.identifier ? `IMEI/SN: ${i.identifier}` : "Pre-order (IMEI when it arrives)") : `${i.quantity} x ${money(i.unitPriceCents)}${i.ready ? "" : " · pre-order"}`}
              </span>
              <span>{money(i.unitPriceCents * i.quantity)}</span>
            </div>
          </div>
        ))}
        <div className="flex justify-between font-bold">
          <span>Total</span>
          <span>{money(o.priceCents)}</span>
        </div>

        <div className="my-2 border-t border-dashed border-black" />
        {o.payments.map((p) => (
          <div key={p.id} className="flex justify-between">
            <span>
              {formatDate(p.createdAt)} {p.kind === "DEPOSIT" ? "Deposit" : "Refund"} · {p.methodName}
            </span>
            <span>
              {p.kind === "REFUND" ? "-" : ""}
              {money(p.amountCents)}
            </span>
          </div>
        ))}
        <div className="mt-1 flex justify-between font-bold">
          <span>Total deposit</span>
          <span>{money(o.depositCents)}</span>
        </div>
        {o.depositTaxCents > 0 ? (
          <div className="flex justify-between">
            <span>Incl. {profile.taxName}</span>
            <span>{money(o.depositTaxCents)}</span>
          </div>
        ) : null}
        {o.status === "OPEN" ? (
          <div className="flex justify-between font-bold">
            <span>Balance on collection</span>
            <span>{money(balance)}</span>
          </div>
        ) : null}
        {o.status === "OPEN" && o.holdUntil ? (
          <div className="mt-1">{o.kind === "PREORDER" ? `Expected by ${formatDate(o.holdUntil)}.` : `Kept for you until ${formatDate(o.holdUntil)}.`}</div>
        ) : null}

        <div className="my-2 border-t border-dashed border-black" />
        <div className="text-[10px]">
          This deposit is part payment for the items above and will be deducted when you collect them. Please bring this
          receipt. If the order is cancelled, refund of the deposit is at the shop&apos;s discretion.
        </div>
        <div className="mt-3 text-center">Thank you!</div>
      </div>
    </div>
  );
}

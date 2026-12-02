import type { Metadata } from "next";
import { SlipPrintControls } from "@/components/slip-print-controls";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { worksAt } from "@/lib/service-context";
import { formatDateTime } from "@/lib/time";
import { getOutletTax } from "@/modules/outlets";
import { getSupplierReturnDetail, SUPPLIER_RETURN_REASON_LABELS } from "@/modules/purchasing";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Return note" };

/** A4 return note that goes with the goods to the supplier (two copies: supplier signs ours). ?print=1 prints. */
export default async function SupplierReturnNotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "purchasing.view")) return <p className="p-6 text-sm text-slate-600">You do not have access to purchasing.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const [profile, r] = await Promise.all([getBusinessProfile(ctx.db), getSupplierReturnDetail(ctx.db, id)]);
  if (!worksAt(ctx, r.outletId)) return <p className="p-6 text-sm text-slate-600">This belongs to an outlet you do not work at.</p>;
  const legal = await getOutletTax(ctx.db, r.outletId, profile);
  const money = (c: number) => formatMoney(c, profile.currency);
  const quantity = r.items.reduce((s, i) => s + i.quantity, 0);

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <SlipPrintControls autoPrint={firstParam(sp.print) === "1"} hint="Print 2 copies: supplier + shop" wide />
      <div className="mx-auto w-[190mm] max-w-full bg-white px-8 py-8 text-[12px] leading-snug text-black shadow print:shadow-none">
        <div className="flex justify-between gap-6">
          <div>
            <div className="text-base font-bold">{profile.name}</div>
            {legal.legalName ? <div>{legal.legalName}</div> : null}
            {legal.registrationNo ? <div>UEN: {legal.registrationNo}</div> : null}
            <div>{r.outletName}</div>
            {r.outletAddress ? <div className="whitespace-pre-line">{r.outletAddress}</div> : null}
            {r.outletPhone ? <div>Tel: {r.outletPhone}</div> : null}
          </div>
          <div className="text-right">
            <div className="text-lg font-bold">RETURN NOTE</div>
            <div>No: {r.number}</div>
            <div>Date: {formatDateTime(r.createdAt)}</div>
            {r.reference ? <div>Your RMA / ref: {r.reference}</div> : null}
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 gap-6">
          <div>
            <div className="text-xs font-bold uppercase">Return to</div>
            <div>{r.supplierName}</div>
            {r.supplierAddress ? <div className="whitespace-pre-line">{r.supplierAddress}</div> : null}
            {r.supplierPhone ? <div>Tel: {r.supplierPhone}</div> : null}
            {r.supplierEmail ? <div>{r.supplierEmail}</div> : null}
          </div>
          <div>
            <div className="text-xs font-bold uppercase">Reason</div>
            <div>{SUPPLIER_RETURN_REASON_LABELS[r.reason]}</div>
            {r.notes ? <div className="mt-1 whitespace-pre-line">{r.notes}</div> : null}
          </div>
        </div>

        <table className="mt-6 w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-black">
              <th className="py-1 pr-2">#</th>
              <th className="py-1 pr-2">Item</th>
              <th className="py-1 pr-2">IMEI / Serial</th>
              <th className="py-1 pr-2">Fault / note</th>
              <th className="py-1 pr-2 text-right">Qty</th>
              <th className="py-1 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {r.items.map((i, index) => (
              <tr key={i.id} className="border-b border-slate-300 align-top">
                <td className="py-1 pr-2">{index + 1}</td>
                <td className="py-1 pr-2">
                  {i.description}
                  <div className="text-[10px] text-slate-600">{i.sku}</div>
                </td>
                <td className="py-1 pr-2 font-mono">{i.imei ?? ""}</td>
                <td className="py-1 pr-2">{i.note ?? ""}</td>
                <td className="py-1 pr-2 text-right">{i.quantity}</td>
                <td className="py-1 text-right">{money(i.quantity * i.creditCents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-bold">
              <td colSpan={4} className="py-1 pr-2 text-right">
                Total
              </td>
              <td className="py-1 pr-2 text-right">{quantity}</td>
              <td className="py-1 text-right">{money(r.expectedCreditCents)}</td>
            </tr>
          </tfoot>
        </table>

        <div className="mt-16 grid grid-cols-2 gap-12">
          <div>
            <div className="border-t border-black pt-1">Sent by: {r.createdBy}</div>
          </div>
          <div>
            <div className="border-t border-black pt-1">Received by (supplier) — name, signature, date</div>
          </div>
        </div>
      </div>
    </div>
  );
}

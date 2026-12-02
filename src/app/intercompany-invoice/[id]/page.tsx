import type { Metadata } from "next";
import { A4Page } from "@/components/a4-document";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { worksAt } from "@/lib/service-context";
import { formatDate } from "@/lib/time";
import { formatTaxRate } from "@/modules/sales";
import { getIntercompanyInvoice, type IntercompanyParty } from "@/modules/transfers";

export const metadata: Metadata = { title: "Inter-company invoice" };

function Party({ title, p }: { title: string; p: IntercompanyParty }) {
  return (
    <div>
      <div className="text-xs font-bold uppercase">{title}</div>
      <div className="font-semibold">{p.name}</div>
      {p.registrationNo ? <div>UEN: {p.registrationNo}</div> : null}
      {p.taxRegistrationNo ? <div>GST Reg. No.: {p.taxRegistrationNo}</div> : null}
      {p.address ? <div className="whitespace-pre-line">{p.address}</div> : null}
      <div className="text-[11px] text-slate-600">
        Outlet {p.outletCode} · {p.outletName}
      </div>
    </div>
  );
}

/** A4 invoice between two companies for a transfer (at cost, GST if chosen). ?print=1 prints. */
export default async function IntercompanyInvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "transfers.view")) return <p className="p-6 text-sm text-slate-600">No access.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const inv = await getIntercompanyInvoice(ctx.db, id);
  if (!worksAt(ctx, inv.fromOutletId) && !worksAt(ctx, inv.toOutletId)) return <p className="p-6 text-sm text-slate-600">No access to this transfer.</p>;
  const money = (c: number) => formatMoney(c, inv.currency);
  const title = inv.addGst ? "TAX INVOICE" : "INVOICE";
  return (
    <A4Page autoPrint={firstParam(sp.print) === "1"} hint="Print or save as PDF for the accountant">
      <div className="flex justify-between gap-6">
        <Party title="From" p={inv.seller} />
        <div className="text-right">
          <div className="text-lg font-bold">
            {title}
            {inv.voidedAt ? " (VOIDED)" : ""}
          </div>
          <div>Invoice No.: {inv.number}</div>
          <div>Date: {formatDate(inv.createdAt)}</div>
          <div>Stock transfer: {inv.transferNumber}</div>
        </div>
      </div>
      <div className="mt-6">
        <Party title="Bill to" p={inv.buyer} />
      </div>
      <table className="mt-6 w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-black">
            <th className="py-1 pr-2">#</th>
            <th className="py-1 pr-2">Description</th>
            <th className="py-1 pr-2 text-right">Qty</th>
            <th className="py-1 pr-2 text-right">Unit cost</th>
            <th className="py-1 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {inv.lines.map((l, index) => (
            <tr key={index} className="border-b border-slate-300 align-top">
              <td className="py-1 pr-2">{index + 1}</td>
              <td className="py-1 pr-2">
                {l.description}
                <div className="text-[10px] text-slate-600">{l.sku}</div>
                {l.imeis.length > 0 ? <div className="font-mono text-[10px] leading-tight text-slate-700">IMEI: {l.imeis.join(", ")}</div> : null}
              </td>
              <td className="py-1 pr-2 text-right">{l.quantity}</td>
              <td className="py-1 pr-2 text-right">{money(l.unitCostCents)}</td>
              <td className="py-1 text-right">{money(l.amountCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 ml-auto w-72 space-y-0.5">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{money(inv.subtotalCents)}</span>
        </div>
        {inv.addGst ? (
          <div className="flex justify-between">
            <span>
              {inv.taxName} {formatTaxRate(inv.taxRateBps)}
            </span>
            <span>{money(inv.taxCents)}</span>
          </div>
        ) : null}
        <div className="flex justify-between border-t border-black pt-0.5 text-[13px] font-bold">
          <span>Total</span>
          <span>{money(inv.totalCents)}</span>
        </div>
      </div>
      <p className="mt-4 text-[11px]">Goods transferred between outlets of the two companies, invoiced at cost.</p>
      {inv.voidedAt ? <p className="mt-1 text-[11px]">Voided: {inv.voidReason}</p> : null}
      <div className="mt-16 grid grid-cols-2 gap-12 text-[11px]">
        <div className="border-t border-black pt-1">Issued by {inv.createdBy}</div>
        <div className="border-t border-black pt-1">Received by</div>
      </div>
    </A4Page>
  );
}

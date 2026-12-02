import type { Metadata } from "next";
import { A4Heading, A4Page, BillToBlock } from "@/components/a4-document";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { worksAt } from "@/lib/service-context";
import { formatDate } from "@/lib/time";
import { getCreditNoteDocument } from "@/modules/sales";

export const metadata: Metadata = { title: "Credit note" };

/** A4 credit note: a refund of a company invoice (taken off what they owe, or paid back). ?print=1 prints. */
export default async function CreditNotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view") && !can(ctx.access, "sales.view")) return <p className="p-6 text-sm text-slate-600">No access.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const cn = await getCreditNoteDocument(ctx.db, id);
  if (!worksAt(ctx, cn.invoice.outletId)) return <p className="p-6 text-sm text-slate-600">This belongs to an outlet you do not work at.</p>;
  const money = (c: number) => formatMoney(c, cn.invoice.currency);
  const gst = cn.invoice.taxRateBps > 0;
  return (
    <A4Page autoPrint={firstParam(sp.print) === "1"} hint="Print or save as PDF">
      <A4Heading
        header={cn.invoice.header}
        title="CREDIT NOTE"
        rows={[
          ["Credit note No.", cn.number],
          ["Date", formatDate(cn.issuedAt)],
          ["For invoice", cn.invoice.number],
        ]}
      />
      <div className="mt-6">
        <BillToBlock title="Customer" billTo={cn.invoice.billTo} />
      </div>
      <table className="mt-6 w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-black">
            <th className="py-1 pr-2">#</th>
            <th className="py-1 pr-2">Description</th>
            <th className="py-1 pr-2 text-right">Qty</th>
            <th className="py-1 text-right">Amount{gst ? ` incl. ${cn.invoice.taxName}` : ""}</th>
          </tr>
        </thead>
        <tbody>
          {cn.lines.map((l, index) => (
            <tr key={index} className="border-b border-slate-300 align-top">
              <td className="py-1 pr-2">{index + 1}</td>
              <td className="py-1 pr-2">
                {l.description}
                <div className="text-[10px] text-slate-600">
                  {l.sku}
                  {l.imei ? <span className="font-mono"> · IMEI {l.imei}</span> : null}
                </div>
              </td>
              <td className="py-1 pr-2 text-right">{l.quantity}</td>
              <td className="py-1 text-right">{money(l.amountCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 ml-auto w-72 space-y-0.5">
        {gst ? (
          <>
            <div className="flex justify-between">
              <span>Excl. {cn.invoice.taxName}</span>
              <span>{money(cn.totalCents - cn.taxCents)}</span>
            </div>
            <div className="flex justify-between">
              <span>{cn.invoice.taxName}</span>
              <span>{money(cn.taxCents)}</span>
            </div>
          </>
        ) : null}
        <div className="flex justify-between border-t border-black pt-0.5 text-[13px] font-bold">
          <span>Total credit</span>
          <span>{money(cn.totalCents)}</span>
        </div>
      </div>
      <p className="mt-4">{cn.againstBalance ? "Taken off the balance of the invoice above." : `Refunded by ${cn.methodName}.`}</p>
      {cn.reason ? <p className="mt-1">Reason: {cn.reason}</p> : null}
      <div className="mt-16 ml-auto w-64 border-t border-black pt-1 text-[11px]">Authorised signature</div>
    </A4Page>
  );
}

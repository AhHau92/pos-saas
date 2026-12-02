import type { Metadata } from "next";
import { A4Heading, A4Page, BillToBlock } from "@/components/a4-document";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { worksAt } from "@/lib/service-context";
import { formatDate } from "@/lib/time";
import { formatTaxRate, getInvoiceDocument } from "@/modules/sales";

export const metadata: Metadata = { title: "Invoice" };

/**
 * A4 tax invoice (?doc=invoice) or delivery order (?doc=do) of a company invoice — printed from the invoice's own
 * snapshot (company details, prices, GST). ?print=1 opens the print dialog.
 */
export default async function InvoiceDocumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view") && !can(ctx.access, "sales.view")) return <p className="p-6 text-sm text-slate-600">No access.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const doc = await getInvoiceDocument(ctx.db, id);
  if (!worksAt(ctx, doc.outletId)) return <p className="p-6 text-sm text-slate-600">This invoice belongs to an outlet you do not work at.</p>;
  const deliveryOrder = firstParam(sp.doc) === "do";
  const money = (c: number) => formatMoney(c, doc.currency);
  const gst = doc.taxRateBps > 0 || doc.zeroRated;
  const title = deliveryOrder ? "DELIVERY ORDER" : gst ? "TAX INVOICE" : "INVOICE";
  const pieces = doc.lines.reduce((s, l) => s + l.quantity, 0);

  return (
    <A4Page autoPrint={firstParam(sp.print) === "1"} hint={deliveryOrder ? "Print 2 copies: customer signs one" : "Print or save as PDF"}>
      <A4Heading
        header={doc.header}
        title={title}
        rows={[
          [deliveryOrder ? "DO No." : "Invoice No.", doc.number],
          ["Date", formatDate(doc.issuedAt)],
          ["Due", !deliveryOrder && doc.dueDate ? formatDate(doc.dueDate) : null],
          ["Your ref.", doc.customerRef],
        ]}
      />
      <div className="mt-6 grid grid-cols-2 gap-6">
        <BillToBlock billTo={doc.billTo} />
        {doc.deliverTo ? (
          <div>
            <div className="text-xs font-bold uppercase">Deliver to</div>
            <div className="whitespace-pre-line">{doc.deliverTo}</div>
          </div>
        ) : null}
      </div>

      <table className="mt-6 w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-black">
            <th className="py-1 pr-2">#</th>
            <th className="py-1 pr-2">Description</th>
            <th className="py-1 pr-2 text-right">Qty</th>
            {!deliveryOrder ? <th className="py-1 pr-2 text-right">Unit price</th> : null}
            {!deliveryOrder ? <th className="py-1 text-right">Amount</th> : null}
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, index) => (
            <tr key={index} className="border-b border-slate-300 align-top">
              <td className="py-1 pr-2">{index + 1}</td>
              <td className="py-1 pr-2">
                {l.description}
                <div className="text-[10px] text-slate-600">{l.sku}</div>
                {l.imeis.length > 0 ? <div className="mt-0.5 font-mono text-[10px] leading-tight text-slate-700">IMEI: {l.imeis.join(", ")}</div> : null}
              </td>
              <td className="py-1 pr-2 text-right">{l.quantity}</td>
              {!deliveryOrder ? <td className="py-1 pr-2 text-right">{money(l.unitPriceCents)}</td> : null}
              {!deliveryOrder ? <td className="py-1 text-right">{money(l.amountCents)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>

      {deliveryOrder ? (
        <>
          <div className="mt-2 text-right font-semibold">Total quantity: {pieces}</div>
          <div className="mt-16 grid grid-cols-2 gap-12">
            <div className="border-t border-black pt-1">Delivered by</div>
            <div className="border-t border-black pt-1">Received in good order — name, signature, company stamp, date</div>
          </div>
        </>
      ) : (
        <>
          <div className="mt-3 ml-auto w-72 space-y-0.5">
            <div className="flex justify-between">
              <span>{doc.taxInclusive && gst ? `Total excl. ${doc.taxName}` : "Subtotal"}</span>
              <span>{money(doc.subtotalCents)}</span>
            </div>
            {gst ? (
              <div className="flex justify-between">
                <span>
                  {doc.taxName} {doc.zeroRated ? "0% (zero-rated)" : formatTaxRate(doc.taxRateBps)}
                  {doc.taxInclusive && !doc.zeroRated ? " (included)" : ""}
                </span>
                <span>{money(doc.taxCents)}</span>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-black pt-0.5 text-[13px] font-bold">
              <span>Total{gst ? ` incl. ${doc.taxName}` : ""}</span>
              <span>{money(doc.totalCents)}</span>
            </div>
            {doc.paidCents > 0 ? (
              <div className="flex justify-between">
                <span>Paid</span>
                <span>−{money(doc.paidCents)}</span>
              </div>
            ) : null}
            {doc.creditedCents > 0 ? (
              <div className="flex justify-between">
                <span>Credit notes</span>
                <span>−{money(doc.creditedCents)}</span>
              </div>
            ) : null}
            <div className="flex justify-between font-bold">
              <span>Balance due</span>
              <span>{money(doc.balanceCents)}</span>
            </div>
          </div>
          {doc.zeroRated ? <p className="mt-3 text-[11px]">Zero-rated supply: goods exported out of Singapore.</p> : null}
          {doc.notes ? <p className="mt-3 whitespace-pre-line">{doc.notes}</p> : null}
          {doc.header?.receiptFooter ? (
            <div className="mt-4">
              <div className="text-xs font-bold uppercase">Payment</div>
              <div className="whitespace-pre-line">{doc.header.receiptFooter}</div>
            </div>
          ) : null}
          <div className="mt-12 grid grid-cols-2 gap-12 text-[11px]">
            <div>Sold by: {doc.soldBy}</div>
            <div className="border-t border-black pt-1">Authorised signature</div>
          </div>
        </>
      )}
    </A4Page>
  );
}

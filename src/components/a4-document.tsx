import type { ReactNode } from "react";
import { SlipPrintControls } from "@/components/slip-print-controls";
import type { ReceiptHeader } from "@/modules/sales/client";

/** A4 printable page (invoices, credit notes, statements …) with the Close / Print bar. */
export function A4Page({ autoPrint, hint, children }: { autoPrint: boolean; hint: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <SlipPrintControls autoPrint={autoPrint} hint={hint} wide />
      <div className="mx-auto w-[190mm] max-w-full bg-white px-8 py-8 text-[12px] leading-snug text-black shadow print:shadow-none">{children}</div>
    </div>
  );
}

/** Our company block (from the document's snapshot) + the title / number block on the right. */
export function A4Heading({ header, title, rows }: { header: ReceiptHeader | null; title: string; rows: [string, string | null][] }) {
  return (
    <div className="flex justify-between gap-6">
      <div>
        <div className="text-base font-bold">{header?.legalName ?? header?.businessName ?? ""}</div>
        {header?.legalName ? <div>{header.businessName}</div> : null}
        {header?.registrationNo ? <div>UEN: {header.registrationNo}</div> : null}
        {header?.taxRegistrationNo ? <div>GST Reg. No.: {header.taxRegistrationNo}</div> : null}
        {header?.outletAddress || header?.businessAddress ? <div className="whitespace-pre-line">{header.outletAddress ?? header.businessAddress}</div> : null}
        {header?.outletPhone || header?.businessPhone ? <div>Tel: {header.outletPhone ?? header.businessPhone}</div> : null}
        {header?.businessEmail ? <div>{header.businessEmail}</div> : null}
      </div>
      <div className="text-right">
        <div className="text-lg font-bold">{title}</div>
        {rows
          .filter(([, v]) => v)
          .map(([label, value]) => (
            <div key={label}>
              {label}: {value}
            </div>
          ))}
      </div>
    </div>
  );
}

export function BillToBlock({
  title = "Bill to",
  billTo,
}: {
  title?: string;
  billTo: { name: string; contactName: string | null; uen: string | null; gstRegNo: string | null; address: string | null; country: string | null; phone: string | null; email: string | null } | null;
}) {
  if (!billTo) return null;
  return (
    <div>
      <div className="text-xs font-bold uppercase">{title}</div>
      <div className="font-semibold">{billTo.name}</div>
      {billTo.uen ? <div>UEN: {billTo.uen}</div> : null}
      {billTo.gstRegNo ? <div>GST Reg. No.: {billTo.gstRegNo}</div> : null}
      {billTo.address ? <div className="whitespace-pre-line">{billTo.address}</div> : null}
      {billTo.country ? <div>{billTo.country}</div> : null}
      {billTo.contactName ? <div>Attn: {billTo.contactName}</div> : null}
      {billTo.phone ? <div>Tel: {billTo.phone}</div> : null}
    </div>
  );
}

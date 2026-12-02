import type { Metadata } from "next";
import { A4Heading, A4Page } from "@/components/a4-document";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { worksAt } from "@/lib/service-context";
import { formatDate } from "@/lib/time";
import { buildReceiptHeader, getCustomerPaymentDetail } from "@/modules/sales";
import { getOutletTax } from "@/modules/outlets";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Official receipt" };

/** A4 official receipt for money received from a company customer. ?print=1 prints. */
export default async function PaymentReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view")) return <p className="p-6 text-sm text-slate-600">No access.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const [profile, p] = await Promise.all([getBusinessProfile(ctx.db), getCustomerPaymentDetail(ctx.db, id)]);
  if (!worksAt(ctx, p.outletId)) return <p className="p-6 text-sm text-slate-600">This belongs to an outlet you do not work at.</p>;
  const outlet = await ctx.db.outlet.findUniqueOrThrow({ where: { id: p.outletId } });
  const header = buildReceiptHeader({ profile, outlet, cashierName: p.createdBy, legal: await getOutletTax(ctx.db, p.outletId, profile) });
  const money = (c: number) => formatMoney(c, profile.currency);
  return (
    <A4Page autoPrint={firstParam(sp.print) === "1"} hint="Print or save as PDF">
      <A4Heading
        header={header}
        title={p.voidedAt ? "OFFICIAL RECEIPT (VOIDED)" : "OFFICIAL RECEIPT"}
        rows={[
          ["Receipt No.", p.number],
          ["Date", formatDate(p.receivedAt)],
        ]}
      />
      <p className="mt-8 text-[13px]">
        Received from <strong>{p.customerName}</strong> the sum of <strong>{money(p.amountCents)}</strong> by {p.methodName}
        {p.reference ? ` (ref. ${p.reference})` : ""}, in payment of:
      </p>
      <table className="mt-4 w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-black">
            <th className="py-1 pr-2">Invoice</th>
            <th className="py-1 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {p.allocations.map((a) => (
            <tr key={a.saleId} className="border-b border-slate-300">
              <td className="py-1 pr-2">{a.number}</td>
              <td className="py-1 text-right">{money(a.amountCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-16 ml-auto w-64 border-t border-black pt-1 text-[11px]">Received by: {p.createdBy}</div>
    </A4Page>
  );
}

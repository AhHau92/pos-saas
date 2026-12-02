import type { Metadata } from "next";
import { A4Heading, A4Page, BillToBlock } from "@/components/a4-document";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { rangeFromSearchParams } from "@/lib/date-range";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate } from "@/lib/time";
import { AGING_BUCKETS, buildReceiptHeader, getCustomerStatement } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Statement of account" };

/** A4 statement of account for a company customer (?from&to; default the last 90 days). ?print=1 prints. */
export default async function StatementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view")) return <p className="p-6 text-sm text-slate-600">No access.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const { from, to, fromValue, toValue, today } = rangeFromSearchParams(sp, 90);
  const [profile, st] = await Promise.all([getBusinessProfile(ctx.db), getCustomerStatement(ctx.db, id, { from, to })]);
  const money = (c: number) => formatMoney(c, profile.currency);
  // a statement is a report of today: the shop's current details
  const header = buildReceiptHeader({
    profile,
    outlet: { code: "", name: profile.name, address: profile.address, phone: profile.phone },
    cashierName: "",
  });
  return (
    <A4Page autoPrint={firstParam(sp.print) === "1"} hint="Print or save as PDF and send to the customer">
      <A4Heading
        header={header}
        title="STATEMENT OF ACCOUNT"
        rows={[
          ["Date", formatDate(new Date())],
          ["Period", `${fromValue || "start"} – ${toValue || today}`],
        ]}
      />
      <div className="mt-6">
        <BillToBlock title="Customer" billTo={st.customer} />
      </div>
      <table className="mt-6 w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-black">
            <th className="py-1 pr-2">Date</th>
            <th className="py-1 pr-2">Document</th>
            <th className="py-1 pr-2">Details</th>
            <th className="py-1 pr-2 text-right">Amount</th>
            <th className="py-1 text-right">Balance</th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-b border-slate-300">
            <td className="py-1 pr-2" colSpan={4}>
              Balance brought forward
            </td>
            <td className="py-1 text-right">{money(st.openingCents)}</td>
          </tr>
          {st.entries.map((e) => (
            <tr key={`${e.kind}-${e.number}`} className="border-b border-slate-300">
              <td className="py-1 pr-2 whitespace-nowrap">{formatDate(e.at)}</td>
              <td className="py-1 pr-2">
                {e.kind} {e.number}
              </td>
              <td className="py-1 pr-2 text-[11px]">{e.detail}</td>
              <td className="py-1 pr-2 text-right">{money(e.amountCents)}</td>
              <td className="py-1 text-right">{money(e.balanceCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 ml-auto w-72 flex justify-between text-[13px] font-bold">
        <span>Amount due</span>
        <span>{money(st.closingCents)}</span>
      </div>
      <table className="mt-6 w-full border-collapse text-center">
        <thead>
          <tr className="border-b border-black">
            {AGING_BUCKETS.map((b) => (
              <th key={b} className="py-1">
                {b}
              </th>
            ))}
            <th className="py-1">Total owed</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            {AGING_BUCKETS.map((b) => (
              <td key={b} className="py-1">
                {money(st.aging[b])}
              </td>
            ))}
            <td className="py-1 font-bold">{money(st.customer.owedCents)}</td>
          </tr>
        </tbody>
      </table>
      {profile.invoicePaymentInfo ? (
        <div className="mt-6">
          <div className="text-xs font-bold uppercase">Payment</div>
          <div className="whitespace-pre-line">{profile.invoicePaymentInfo}</div>
        </div>
      ) : null}
    </A4Page>
  );
}

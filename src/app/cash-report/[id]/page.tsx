import type { Metadata } from "next";
import { SlipPrintControls } from "@/components/slip-print-controls";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { worksAt } from "@/lib/service-context";
import { formatDateTime } from "@/lib/time";
import { getOutletTax } from "@/modules/outlets";
import { CASH_CATEGORY_LABELS, denominationLabel, differenceLabel, expectedCash, getCashSessionDetail } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";

export const metadata: Metadata = { title: "Settlement report" };

/** 80 mm end-of-day settlement (Z-report) of a closed drawer, signed by the cashier and the manager. ?print=1 prints. */
export default async function CashReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "cash.view")) return <p className="p-6 text-sm text-slate-600">You do not have access to the cash drawer.</p>;
  const { id } = await params;
  const sp = await searchParams;
  const [profile, s] = await Promise.all([getBusinessProfile(ctx.db), getCashSessionDetail(ctx.db, id)]);
  if (!worksAt(ctx, s.outlet.id)) return <p className="p-6 text-sm text-slate-600">This drawer belongs to an outlet you do not work at.</p>;
  if (s.status !== "CLOSED") return <p className="p-6 text-sm text-slate-600">The drawer is still open — the settlement is printed after closing.</p>;
  const legal = await getOutletTax(ctx.db, s.outlet.id, profile);
  const money = (c: number) => formatMoney(c, profile.currency);
  const t = s.totals;
  const salesTotal = s.takingsByMethod.reduce((sum, m) => sum + m.amountCents, 0);
  const cashRows: [string, number, string][] = [
    ["Opening", t.openingCents, ""],
    ["Cash sales", t.cashSalesCents, "+"],
    ["Cash refunds", t.cashRefundsCents, "−"],
    ["Buy-backs (cash)", t.cashPayoutsCents, "−"],
    ["Deposits (cash)", t.cashDepositsCents, "+"],
    ["Deposit refunds (cash)", t.cashDepositRefundsCents, "−"],
    ["Invoice payments (cash)", t.cashInvoicePaymentsCents, "+"],
    ["Cash in", t.cashInCents, "+"],
    ["Cash out / expenses", t.cashOutCents, "−"],
  ];
  const Row = ({ label, value, bold }: { label: string; value: string; bold?: boolean }) => (
    <div className={`flex justify-between gap-2 ${bold ? "font-bold" : ""}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <SlipPrintControls autoPrint={firstParam(sp.print) === "1"} hint="Print 1 copy: cashier and manager sign it" />
      <div className="mx-auto w-[80mm] bg-white px-3 py-4 font-mono text-[11px] leading-snug text-black shadow print:shadow-none">
        <div className="text-center">
          <div className="text-[13px] font-bold">{legal.legalName || profile.name}</div>
          <div>{s.outlet.name}</div>
          <div className="mt-1 font-bold">END-OF-DAY SETTLEMENT</div>
          <div>{s.number}</div>
        </div>
        <div className="my-2 border-t border-dashed border-black" />
        <Row label="Opened" value={formatDateTime(s.openedAt)} />
        <div className="text-right">{s.openedBy}</div>
        <Row label="Closed" value={s.closedAt ? formatDateTime(s.closedAt) : "—"} />
        <div className="text-right">{s.closedBy ?? ""}</div>

        <div className="my-2 border-t border-dashed border-black" />
        <div className="font-bold">SALES ({s.salesCount})</div>
        {s.takingsByMethod.map((m) => (
          <Row key={m.methodName} label={`${m.methodName} ×${m.count}`} value={money(m.amountCents)} />
        ))}
        <Row label="Total received" value={money(salesTotal)} bold />
        {s.refunds.length > 0 ? <Row label={`Refunds ×${s.refunds.length}`} value={`−${money(s.refunds.reduce((a, r) => a + r.totalCents, 0))}`} /> : null}
        {s.buyBacks.length > 0 ? <Row label={`Buy-backs ×${s.buyBacks.length}`} value={`−${money(s.buyBacks.reduce((a, b) => a + b.totalCents, 0))}`} /> : null}

        <div className="my-2 border-t border-dashed border-black" />
        <div className="font-bold">CASH</div>
        {cashRows
          .filter(([, cents, sign]) => cents !== 0 || !sign)
          .map(([label, cents, sign]) => (
            <Row key={label} label={label} value={`${sign}${money(cents)}`} />
          ))}
        <Row label="Expected" value={money(expectedCash(t))} bold />
        <Row label="Counted" value={money(s.countedCents ?? 0)} bold />
        <Row label="Difference" value={differenceLabel(s.differenceCents ?? 0, money)} bold />
        <Row label="Left in drawer" value={money(s.leftInDrawerCents ?? 0)} />
        <Row label="Taken out" value={money((s.countedCents ?? 0) - (s.leftInDrawerCents ?? 0))} />
        {s.denominations.length > 0 ? (
          <div className="mt-1">
            {s.denominations.map((d) => (
              <Row key={d.cents} label={`${denominationLabel(d.cents, profile.currency)} × ${d.pieces}`} value={money(d.cents * d.pieces)} />
            ))}
          </div>
        ) : null}

        {s.settlement.length > 0 ? (
          <>
            <div className="my-2 border-t border-dashed border-black" />
            <div className="font-bold">CARDS / E-WALLETS</div>
            {s.settlement.map((l) => (
              <div key={l.paymentMethodId} className="mb-1">
                <div>{l.methodName}</div>
                <Row label="  System" value={money(l.expectedCents)} />
                <Row label="  Terminal / bank" value={money(l.reportedCents ?? 0)} />
                {(l.differenceCents ?? 0) !== 0 ? <Row label="  Difference" value={differenceLabel(l.differenceCents ?? 0, money)} bold /> : null}
              </div>
            ))}
          </>
        ) : null}

        {s.movements.length > 0 ? (
          <>
            <div className="my-2 border-t border-dashed border-black" />
            <div className="font-bold">CASH IN / OUT</div>
            {s.movements.map((m) => (
              <div key={m.id}>
                <Row label={CASH_CATEGORY_LABELS[m.category] ?? m.category} value={`${m.type === "CASH_OUT" ? "−" : "+"}${money(m.amountCents)}`} />
                <div className="pl-2 text-[10px]">{m.reason}</div>
              </div>
            ))}
          </>
        ) : null}

        {s.closingNote ? (
          <>
            <div className="my-2 border-t border-dashed border-black" />
            <div>Note: {s.closingNote}</div>
          </>
        ) : null}

        <div className="mt-8 border-t border-black pt-1">Cashier: {s.closedBy ?? ""}</div>
        <div className="mt-8 border-t border-black pt-1">Checked by (manager)</div>
        <div className="mt-2 text-center text-[10px]">Printed {formatDateTime(new Date())}</div>
      </div>
    </div>
  );
}

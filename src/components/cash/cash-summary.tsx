import { Badge } from "@/components/ui/primitives";
import { formatMoney } from "@/lib/money";
import { differenceLabel, expectedCash, type CashTotals } from "@/modules/sales/client";

/** Over / short badge (green when balanced). */
export function DifferenceBadge({ differenceCents, currency }: { differenceCents: number | null; currency: string }) {
  if (differenceCents === null) return <span className="text-slate-400">—</span>;
  const label = differenceLabel(differenceCents, (c) => formatMoney(c, currency));
  return <Badge tone={differenceCents === 0 ? "green" : differenceCents > 0 ? "amber" : "red"}>{label}</Badge>;
}

/** Opening + cash sales − refunds − buy-backs + cash in − cash out = expected cash. */
export function CashSummary({ totals, currency }: { totals: CashTotals; currency: string }) {
  const money = (c: number) => formatMoney(c, currency);
  const rows: { label: string; cents: number; sign: "" | "+" | "−" }[] = [
    { label: "Opening balance", cents: totals.openingCents, sign: "" },
    { label: "Cash sales (after change)", cents: totals.cashSalesCents, sign: "+" },
    { label: "Cash refunds", cents: totals.cashRefundsCents, sign: "−" },
    { label: "Buy-backs paid in cash", cents: totals.cashPayoutsCents, sign: "−" },
    { label: "Deposits received in cash", cents: totals.cashDepositsCents, sign: "+" },
    { label: "Deposits refunded in cash", cents: totals.cashDepositRefundsCents, sign: "−" },
    { label: "Invoice payments in cash", cents: totals.cashInvoicePaymentsCents, sign: "+" },
    { label: "Cash in", cents: totals.cashInCents, sign: "+" },
    { label: "Cash out", cents: totals.cashOutCents, sign: "−" },
  ];
  return (
    <dl className="space-y-1.5 px-5 py-4 text-sm">
      {rows.map((r) => (
        <div key={r.label} className={`flex justify-between ${r.cents === 0 && r.sign ? "text-slate-400" : "text-slate-600"}`}>
          <dt>{r.label}</dt>
          <dd className="tabular-nums">
            {r.sign ? `${r.sign} ` : ""}
            {money(r.cents)}
          </dd>
        </div>
      ))}
      <div className="flex justify-between border-t border-slate-100 pt-2 text-base font-semibold text-slate-900">
        <dt>Expected in drawer</dt>
        <dd className="tabular-nums">{money(expectedCash(totals))}</dd>
      </div>
    </dl>
  );
}

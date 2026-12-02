import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { buttonClass } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { Alert, Badge, Card, CardHeader, DetailList, PageHeader, StatusBadge, Table, Td, Th } from "@/components/ui/primitives";
import { receiptLinkBase } from "@/lib/app-url";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { firstParam, type SearchParams } from "@/lib/page";
import { formatDate, formatDateTime } from "@/lib/time";
import {
  findCreditPaymentMethod,
  getInvoiceInfo,
  getReceiptShare,
  getSaleDetail,
  INVOICE_STATUS_LABELS,
  listPaymentMethods,
  warrantyState,
  warrantyText,
} from "@/modules/sales";
import { ReceiptPanel } from "./receipt-panel";
import { RefundPanel } from "./refund-panel";
import { worksAt } from "@/lib/service-context";

export const metadata: Metadata = { title: "Sale" };

const INVOICE_TONE = { PAID: "green", UNPAID: "amber", PARTLY_PAID: "blue", OVERDUE: "red" } as const;

export default async function SaleDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const ctx = await requireTenantContext();
  const { id } = await params;
  const sale = await getSaleDetail(ctx.db, id);
  // company invoices are also open to those who manage invoices
  if (!can(ctx.access, "sales.view") && !(sale.kind === "INVOICE" && can(ctx.access, "invoices.view"))) return <NoAccess />;
  const invoice = sale.kind === "INVOICE" ? await getInvoiceInfo(ctx.db, sale.id) : null;
  const justIssued = firstParam((await searchParams).invoice) === "new";
  // staff see the sales of the outlets they work at
  if (!worksAt(ctx, sale.outlet.id)) return <NoAccess />;
  const [tenders, share, creditMethod] = await Promise.all([
    listPaymentMethods(ctx.db),
    getReceiptShare(ctx, id, await receiptLinkBase(ctx.tenant.slug)),
    invoice && invoice.balanceCents > 0 ? findCreditPaymentMethod(ctx.db) : null,
  ]);
  // a company invoice can be credited against what they still owe (credit note)
  const methods = creditMethod ? [{ id: creditMethod.id, name: "Take off what they owe (credit note)" }, ...tenders] : tenders;
  // currency and tax name come from the sale's snapshot, not from today's settings
  const money = (c: number) => formatMoney(c, sale.currency);
  const canRefund = can(ctx.access, "sales.refund") && sale.status !== "REFUNDED";
  const showCost = can(ctx.access, "reports.view");
  // "Sold by" differs from the cashier on some line: show it on every line
  const soldByOthers = sale.items.some((i) => i.salesperson !== sale.cashier);
  const sellers = [...new Set(sale.items.map((i) => i.salesperson))];

  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href="/sales" className="text-indigo-600 hover:underline">
            ← Sales
          </Link>
        }
        title={
          <span className="flex items-center gap-3">
            {sale.number} <StatusBadge status={sale.status} />
          </span>
        }
        description={`${formatDateTime(sale.createdAt)} · ${sale.outlet.code} · cashier ${sale.cashier}${soldByOthers ? ` · sold by ${sellers.join(", ")}` : ""}`}
        actions={
          invoice ? (
            <div className="flex flex-wrap gap-2">
              <a href={`/invoice/${sale.id}?print=1`} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
                <Icon name="printer" className="h-4 w-4" /> Print invoice
              </a>
              <a href={`/invoice/${sale.id}?doc=do&print=1`} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
                <Icon name="printer" className="h-4 w-4" /> Delivery order
              </a>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {canRefund && can(ctx.access, "pos.sell") && worksAt(ctx, sale.outlet.id) ? (
                <Link href={`/pos?exchange=${encodeURIComponent(sale.number)}`} className={buttonClass("secondary")}>
                  <Icon name="transfer" className="h-4 w-4" /> Exchange at the POS
                </Link>
              ) : null}
              <a href={`/receipt/${sale.id}?print=1`} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
                <Icon name="printer" className="h-4 w-4" /> {sale.printCount > 0 ? "Reprint receipt" : "Print receipt"}
              </a>
            </div>
          )
        }
      />

      {justIssued ? <Alert tone="green">Invoice issued. Print the invoice and the delivery order for the customer to sign.</Alert> : null}
      {invoice ? (
        <Card>
          <CardHeader
            title={
              <span className="flex items-center gap-2">
                Company invoice <Badge tone={INVOICE_TONE[invoice.status]}>{INVOICE_STATUS_LABELS[invoice.status]}</Badge>
              </span>
            }
            actions={
              sale.customer ? (
                <Link href={`/invoices/customers/${sale.customer.id}`} className={buttonClass("secondary")}>
                  {invoice.balanceCents > 0 && can(ctx.access, "invoices.manage") ? "Receive payment" : "Company account"}
                </Link>
              ) : null
            }
          />
          <DetailList
            items={[
              { label: "Bill to", value: invoice.billTo ? [invoice.billTo.name, invoice.billTo.uen ? `UEN ${invoice.billTo.uen}` : null].filter(Boolean).join(" · ") : "—" },
              { label: "Their ref.", value: invoice.customerRef ?? "—" },
              { label: "Due", value: invoice.dueDate ? `${formatDate(invoice.dueDate)}${invoice.daysOverdue > 0 ? ` · ${invoice.daysOverdue} days late` : ""}` : "—" },
              { label: "On account", value: money(invoice.creditCents) },
              { label: "Still owed", value: <strong>{money(invoice.balanceCents)}</strong> },
              { label: "GST", value: invoice.zeroRated ? "0% — export (zero-rated)" : sale.taxCents > 0 ? money(sale.taxCents) : "None" },
              ...(invoice.deliverTo ? [{ label: "Deliver to", value: invoice.deliverTo }] : []),
            ]}
          />
          {invoice.received.length > 0 ? (
            <ul className="divide-y divide-slate-100 border-t border-slate-100 text-sm">
              {invoice.received.map((r) => (
                <li key={`${r.paymentId}`} className={`flex justify-between px-5 py-2 ${r.voided ? "text-slate-400 line-through" : ""}`}>
                  <Link href={`/invoices/payments/${r.paymentId}`} className="text-indigo-600 hover:underline">
                    {r.number} · {formatDate(r.receivedAt)} · {r.methodName}
                    {r.reference ? ` ${r.reference}` : ""}
                  </Link>
                  <span className="tabular-nums">{money(r.amountCents)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      <Card>
        <DetailList
          items={[
            {
              label: "Customer",
              value: sale.customer ? (
                <Link href={`/customers/${sale.customer.id}`} className="text-indigo-600 hover:underline">
                  {sale.customer.name}
                  {sale.customer.phone ? ` · ${sale.customer.phone}` : ""}
                </Link>
              ) : (
                "Walk-in"
              ),
            },
            { label: "Total", value: money(sale.totalCents) },
            { label: "Refunded", value: sale.refundedCents > 0 ? money(sale.refundedCents) : "—" },
            { label: "Paid", value: money(sale.paidCents) },
            { label: "Change", value: money(sale.changeCents) },
            { label: "Notes", value: sale.notes ?? "—" },
          ]}
        />
      </Card>

      <Card>
        <CardHeader title="Items" />
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th>IMEI / Serial</Th>
              <Th className="text-right">Qty</Th>
              <Th className="text-right">Price</Th>
              <Th className="text-right">Discount</Th>
              <Th className="text-right">Total</Th>
              {showCost ? <Th className="text-right">Cost</Th> : null}
              <Th className="text-right">Refunded</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sale.items.map((i) => (
              <tr key={i.id}>
                <Td>
                  <div className="font-medium text-slate-900">{i.description}</div>
                  <div className="text-xs text-slate-500">
                    {i.sku}
                    {soldByOthers ? ` · sold by ${i.salesperson}` : ""}
                  </div>
                  {i.warrantyUntil ? (
                    <div className={`text-xs ${warrantyState(i.warrantyUntil).state === "ACTIVE" ? "text-emerald-700" : "text-slate-500"}`}>
                      Warranty until {formatDate(i.warrantyUntil)} · {warrantyText(warrantyState(i.warrantyUntil))}
                    </div>
                  ) : null}
                </Td>
                <Td>
                  {i.stockUnitId ? (
                    <Link href={`/inventory/units/${i.stockUnitId}`} className="font-mono text-xs text-indigo-600 hover:underline">
                      {i.imei}
                    </Link>
                  ) : (
                    "—"
                  )}
                </Td>
                <Td className="text-right tabular-nums">{i.quantity}</Td>
                <Td className="text-right tabular-nums">{money(i.unitPriceCents)}</Td>
                <Td className="text-right tabular-nums">{i.discountCents > 0 ? money(i.discountCents) : "—"}</Td>
                <Td className="text-right tabular-nums">{money(i.totalCents)}</Td>
                {showCost ? <Td className="text-right tabular-nums text-slate-500">{money(i.unitCostCents * i.quantity)}</Td> : null}
                <Td className="text-right tabular-nums">{i.refundedQuantity > 0 ? `${i.refundedQuantity} · ${money(i.refundedCents)}` : "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <div className="flex justify-end border-t border-slate-100 px-5 py-3 text-sm">
          <dl className="w-64 space-y-1">
            <div className="flex justify-between text-slate-600">
              <dt>Subtotal</dt>
              <dd className="tabular-nums">{money(sale.subtotalCents)}</dd>
            </div>
            {sale.taxRateBps > 0 ? (
              <div className="flex justify-between text-slate-600">
                <dt>
                  {sale.taxInclusive ? "Incl. " : ""}
                  {sale.taxName} {sale.taxRateBps / 100}%
                </dt>
                <dd className="tabular-nums">{money(sale.taxCents)}</dd>
              </div>
            ) : (
              <div className="flex justify-between text-slate-500">
                <dt>No {sale.taxName} (not registered)</dt>
                <dd />
              </div>
            )}
            <div className="flex justify-between font-semibold text-slate-900">
              <dt>Total</dt>
              <dd className="tabular-nums">{money(sale.totalCents)}</dd>
            </div>
          </dl>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Payments" />
          <ul className="divide-y divide-slate-100 text-sm">
            {sale.payments.map((p) => (
              <li key={p.id} className="flex justify-between px-5 py-2.5">
                <span>
                  {p.methodName}
                  {p.reference ? <span className="text-slate-500"> · {p.reference}</span> : null}
                  {p.tenderedCents !== null && p.tenderedCents !== p.amountCents ? (
                    <span className="text-slate-500"> · tendered {money(p.tenderedCents)}</span>
                  ) : null}
                </span>
                <span className="tabular-nums">{money(p.amountCents)}</span>
              </li>
            ))}
          </ul>
          {sale.exchangeFrom ? (
            <div className="border-t border-slate-100 px-5 py-2.5 text-sm">
              Exchange: brought back from{" "}
              <Link href={`/sales/${sale.exchangeFrom.saleId}`} className="font-medium text-indigo-600 hover:underline">
                {sale.exchangeFrom.saleNumber}
              </Link>{" "}
              ({sale.exchangeFrom.refundNumber}, {money(sale.exchangeFrom.creditCents)})
              {sale.exchangeFrom.paidBackCents > 0
                ? ` · ${money(sale.exchangeFrom.paidBackCents)} paid back${sale.exchangeFrom.paidBackMethod ? ` (${sale.exchangeFrom.paidBackMethod})` : ""}`
                : ""}
            </div>
          ) : null}
          {sale.tradeIn ? (
            <div className="border-t border-slate-100 px-5 py-2.5 text-sm">
              <Link href={`/trade-ins/${sale.tradeIn.id}`} className="font-medium text-indigo-600 hover:underline">
                View trade-in {sale.tradeIn.number} →
              </Link>
            </div>
          ) : null}
        </Card>
        <Card>
          <CardHeader title="Refunds" />
          {sale.refunds.length === 0 ? (
            <p className="px-5 py-4 text-sm text-slate-500">No refunds.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {sale.refunds.map((r) => (
                <li key={r.id} className="px-5 py-3">
                  <div className="flex justify-between">
                    <span className="font-medium">
                      {r.number}
                      {invoice ? (
                        <a href={`/credit-note/${r.id}?print=1`} target="_blank" rel="noreferrer" className="ml-2 text-xs font-normal text-indigo-600 hover:underline">
                          Print credit note
                        </a>
                      ) : null}
                    </span>
                    <span className="tabular-nums text-rose-600">−{money(r.totalCents)}</span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDateTime(r.createdAt)} · {r.exchangeCents > 0 && r.exchangeCents === r.totalCents ? "Exchange" : r.methodName} · by {r.createdBy}
                    {r.reason ? ` · ${r.reason}` : ""}
                  </div>
                  {r.exchangeSale ? (
                    <div className="text-xs text-slate-600">
                      Exchanged:{" "}
                      <Link href={`/sales/${r.exchangeSale.id}`} className="text-indigo-600 hover:underline">
                        {r.exchangeSale.number}
                      </Link>{" "}
                      used {money(r.exchangeCents)}
                      {r.totalCents > r.exchangeCents ? ` · ${money(r.totalCents - r.exchangeCents)} paid back (${r.methodName})` : ""}
                    </div>
                  ) : null}
                  <ul className="mt-1 text-xs text-slate-600">
                    {r.items.map((ri, index) => (
                      <li key={index}>
                        {ri.quantity} × {ri.description} ({ri.disposition === "RESTOCK" ? "back to stock" : "defective"})
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {invoice ? null : (
      <ReceiptPanel
        saleId={sale.id}
        printCount={sale.printCount}
        defaultEmail={sale.receiptEmail ?? sale.customer?.email ?? ""}
        emailConfigured={share.emailConfigured}
        whatsappUrl={share.whatsappUrl}
        whatsappTo={share.whatsappTo}
        link={share.link}
        history={sale.receiptEmails}
      />
      )}

      {canRefund ? (
        <RefundPanel
          saleId={sale.id}
          currency={sale.currency}
          items={sale.items.map((i) => ({
            id: i.id,
            description: i.description,
            imei: i.imei,
            serialized: i.stockUnitId !== null,
            quantity: i.quantity,
            refundedQuantity: i.refundedQuantity,
            totalCents: i.totalCents,
            refundedCents: i.refundedCents,
          }))}
          paymentMethods={methods.map((m) => ({ id: m.id, name: m.name }))}
          tradeIn={sale.tradeIn}
        />
      ) : null}
    </div>
  );
}

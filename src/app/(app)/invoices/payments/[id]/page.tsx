import type { Metadata } from "next";
import Link from "next/link";
import { NoAccess } from "@/components/no-access";
import { buttonClass } from "@/components/ui/button";
import { Alert, Badge, Card, CardHeader, DetailList, PageHeader, Table, Td, Th } from "@/components/ui/primitives";
import { requireTenantContext } from "@/lib/auth/context";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/money";
import { worksAt } from "@/lib/service-context";
import { formatDateTime } from "@/lib/time";
import { getCustomerPaymentDetail } from "@/modules/sales";
import { getBusinessProfile } from "@/modules/settings";
import { VoidPaymentButton } from "./void-payment";

export const metadata: Metadata = { title: "Payment received" };

export default async function CustomerPaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenantContext();
  if (!can(ctx.access, "invoices.view")) return <NoAccess />;
  const { id } = await params;
  const [profile, p] = await Promise.all([getBusinessProfile(ctx.db), getCustomerPaymentDetail(ctx.db, id)]);
  if (!worksAt(ctx, p.outletId)) return <NoAccess />;
  const money = (c: number) => formatMoney(c, profile.currency);
  const blocked = p.isCash && p.drawer && !p.drawer.open ? `The cash went into drawer ${p.drawer.number}, which is closed now.` : null;
  return (
    <div className="space-y-6">
      <PageHeader
        back={
          <Link href={`/invoices/customers/${p.customerId}`} className="text-indigo-600 hover:underline">
            ← {p.customerName}
          </Link>
        }
        title={
          <span className="flex items-center gap-3">
            {p.number} {p.voidedAt ? <Badge tone="red">Voided</Badge> : null}
          </span>
        }
        description={`${money(p.amountCents)} · ${p.methodName}`}
        actions={
          <div className="flex gap-2">
            <a href={`/payment-receipt/${p.id}?print=1`} target="_blank" rel="noreferrer" className={buttonClass("secondary")}>
              Print receipt
            </a>
            {can(ctx.access, "invoices.manage") && !p.voidedAt ? <VoidPaymentButton paymentId={p.id} blockedReason={blocked} /> : null}
          </div>
        }
      />
      {p.voidedAt ? (
        <Alert tone="amber">
          Voided {formatDateTime(p.voidedAt)} by {p.voidedBy ?? "—"}: {p.voidReason}
        </Alert>
      ) : null}
      <Card>
        <DetailList
          items={[
            { label: "Company", value: p.customerName },
            { label: "Amount", value: money(p.amountCents) },
            { label: "Paid by", value: `${p.methodName}${p.reference ? ` · ${p.reference}` : ""}` },
            { label: "Received", value: formatDateTime(p.receivedAt) },
            { label: "Recorded by", value: `${p.createdBy} · ${p.outletCode}` },
            {
              label: "Cash drawer",
              value: p.drawer ? (
                <Link href={`/cash/${p.drawer.id}`} className="text-indigo-600 hover:underline">
                  {p.drawer.number}
                </Link>
              ) : (
                "—"
              ),
            },
          ]}
        />
      </Card>
      <Card>
        <CardHeader title="Invoices paid" />
        <Table>
          <thead>
            <tr>
              <Th>Invoice</Th>
              <Th className="text-right">Amount</Th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {p.allocations.map((a) => (
              <tr key={a.saleId}>
                <Td>
                  <Link href={`/sales/${a.saleId}`} className="text-indigo-600 hover:underline">
                    {a.number}
                  </Link>
                </Td>
                <Td className="text-right tabular-nums">{money(a.amountCents)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}

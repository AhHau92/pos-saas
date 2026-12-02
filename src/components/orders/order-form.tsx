"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CustomerFields, type CustomerValue } from "@/components/customers/customer-fields";
import { OrderItemsEditor, orderLinesMissingPrice, orderLinesPayload, orderLinesTotal, type OrderLineDraft } from "@/components/orders/order-items-editor";
import { Button } from "@/components/ui/button";
import { Field, inputClass, selectClass } from "@/components/ui/form";
import { Icon } from "@/components/ui/icons";
import { MoneyInput } from "@/components/ui/money-input";
import { Alert, Card, CardHeader } from "@/components/ui/primitives";
import { apiRequest, errorMessage } from "@/lib/client-api";
import { formatMoney } from "@/lib/money";
import { orderHref, type OrderKindValue } from "@/modules/sales/client";

/** New reservation (items in stock, set aside now) or new pre-order (models not in stock yet) — with a deposit. */
export function OrderForm({
  kind,
  currency,
  paymentMethods,
  defaultHoldUntil,
}: {
  kind: OrderKindValue;
  currency: string;
  paymentMethods: { id: string; name: string }[];
  /** e.g. 7 days from today ("YYYY-MM-DD"); "" = no date */
  defaultHoldUntil: string;
}) {
  const router = useRouter();
  const money = (c: number) => formatMoney(c, currency);
  const reserve = kind === "RESERVE";
  const [customer, setCustomer] = useState<CustomerValue>({ id: null, name: "", phone: "" });
  const [lines, setLines] = useState<OrderLineDraft[]>([]);
  const [depositCents, setDepositCents] = useState(0);
  const [paymentMethodId, setPaymentMethodId] = useState(paymentMethods[0]?.id ?? "");
  const [reference, setReference] = useState("");
  const [holdUntil, setHoldUntil] = useState(defaultHoldUntil);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const totalCents = orderLinesTotal(lines);

  async function save() {
    setError(null);
    if (!customer.phone.trim() || !customer.name.trim()) return setError("Enter the customer's phone number and name");
    if (lines.length === 0) return setError(reserve ? "Add the items to reserve" : "Add the models to pre-order");
    if (orderLinesMissingPrice(lines)) return setError("Type the price of every item marked “Enter price”");
    if (depositCents <= 0) return setError("Enter the deposit amount");
    if (depositCents > totalCents) return setError("The deposit is more than the total");
    if (!paymentMethodId) return setError("Choose how the deposit is paid");
    setBusy(true);
    try {
      const result = await apiRequest<{ id: string }>("/api/orders", {
        body: {
          kind,
          customer: customer.id ? { id: customer.id } : { name: customer.name.trim(), phone: customer.phone.trim() },
          items: orderLinesPayload(lines),
          holdUntil: holdUntil || null,
          notes: notes.trim() || null,
          deposit: { paymentMethodId, amountCents: depositCents, reference: reference.trim() || null },
        },
      });
      router.push(`${orderHref(kind, result.id)}?created=1`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <Alert>{error}</Alert> : null}

      <Card>
        <CardHeader title="Customer" description={reserve ? "Needed to contact them if they do not come" : "Needed to tell them when it arrives"} />
        <div className="px-5 py-4">
          <CustomerFields value={customer} onChange={setCustomer} />
        </div>
      </Card>

      <Card>
        <CardHeader
          title={reserve ? "Items to reserve" : "Models to pre-order"}
          description={
            reserve
              ? "Only what is in stock at this outlet: phones by IMEI (nobody else can buy them), accessories are taken off sale."
              : "Models that are not in stock yet. When one arrives, scan its IMEI (or set it aside) on the pre-order."
          }
        />
        <div className="px-5 py-4">
          <OrderItemsEditor kind={kind} currency={currency} lines={lines} onChange={setLines} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Deposit" description="The deposit is a part payment: it is taken off the total when the customer collects" />
        <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
          <Field label="Deposit" hint={totalCents > 0 ? `Total ${money(totalCents)} · balance on collection ${money(Math.max(0, totalCents - depositCents))}` : undefined}>
            <MoneyInput value={depositCents} onChange={setDepositCents} ariaLabel="Deposit" />
          </Field>
          <Field label="Paid by">
            <select className={selectClass} value={paymentMethodId} onChange={(e) => setPaymentMethodId(e.target.value)}>
              {paymentMethods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Reference (optional)" hint="Card approval code, PayNow reference …">
            <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} />
          </Field>
          <Field label={reserve ? "Keep until (optional)" : "Expected / keep until (optional)"} hint="Shown as overdue after this date — can be changed later">
            <input type="date" className={inputClass} value={holdUntil} onChange={(e) => setHoldUntil(e.target.value)} />
          </Field>
          <Field label="Notes (optional)" className="sm:col-span-2">
            <input className={inputClass} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} placeholder="e.g. will collect after payday" />
          </Field>
        </div>
      </Card>

      <div className="flex justify-end">
        <Button onClick={save} loading={busy}>
          <Icon name="check" className="h-4 w-4" /> Save {reserve ? "reservation" : "pre-order"} · deposit {money(depositCents)}
        </Button>
      </div>
    </div>
  );
}
